//! Jupyter notebook (`.ipynb`) codec: projects cells onto an editable text
//! form (`# %% [type] cell:N` markers) and serializes edits back to JSON
//! with `JSON.stringify(nb, null, 1)`-identical bytes.
//!
//! Port of `packages/coding-agent/src/edit/notebook.ts`.

use std::{
	collections::HashSet,
	fmt::{NumBuffer, Write as _},
	path::Path,
	sync::atomic::{AtomicU64, Ordering},
	time::{SystemTime, UNIX_EPOCH},
};

use serde_json::{Map, Value};
use xutf::{GeneralCategory, Ucd};

/// Notebook decode/encode failure. `Display` is the exact model-facing text.
#[derive(Debug, thiserror::Error)]
pub enum NotebookError {
	#[error("Invalid JSON in notebook: {display}")]
	InvalidJson { display: String },
	#[error("Invalid notebook structure (expected object): {display}")]
	NotObject { display: String },
	#[error("Invalid notebook structure (missing cells array): {display}")]
	MissingCells { display: String },
	#[error("Invalid notebook cell {index} in {display}")]
	InvalidCell { index: usize, display: String },
	#[error(
		"Invalid notebook editable representation for {display}: expected first line to be \"# %% \
		 [code] cell:0\", \"# %% [markdown] cell:0\", or \"# %% [raw] cell:0\"."
	)]
	InvalidEditableText { display: String },
}

/// A JSON value that keeps each number's exact source lexeme. Notebook
/// serialization must not round untouched metadata through `f64`.
#[derive(Clone, Debug, PartialEq)]
enum RawJson {
	Null,
	Bool(bool),
	Number(String),
	String(String),
	Array(Vec<RawJson>),
	Object(Vec<(String, RawJson)>),
}

impl RawJson {
	fn as_object(&self) -> Option<&[(String, RawJson)]> {
		match self {
			Self::Object(entries) => Some(entries),
			_ => None,
		}
	}

	fn as_array(&self) -> Option<&[RawJson]> {
		match self {
			Self::Array(values) => Some(values),
			_ => None,
		}
	}

	fn as_str(&self) -> Option<&str> {
		match self {
			Self::String(value) => Some(value),
			_ => None,
		}
	}

	fn as_u64(&self) -> Option<u64> {
		match self {
			Self::Number(lexeme) => lexeme.parse().ok(),
			_ => None,
		}
	}
}

fn object_get<'a>(entries: &'a [(String, RawJson)], key: &str) -> Option<&'a RawJson> {
	entries
		.iter()
		.find(|(name, _)| name == key)
		.map(|(_, value)| value)
}

fn object_insert(entries: &mut Vec<(String, RawJson)>, key: &str, value: RawJson) {
	if let Some((_, slot)) = entries.iter_mut().find(|(name, _)| name == key) {
		*slot = value;
	} else {
		entries.push((key.to_owned(), value));
	}
}

fn object_remove(entries: &mut Vec<(String, RawJson)>, key: &str) {
	entries.retain(|(name, _)| name != key);
}

/// Maximum JSON nesting accepted while parsing, guarding against stack
/// exhaustion on hostile input.
const MAX_JSON_DEPTH: usize = 128;

/// Minimal JSON parser that records number lexemes instead of converting
/// them to `f64`.
struct JsonParser<'a> {
	input: &'a str,
	bytes: &'a [u8],
	pos:   usize,
	depth: usize,
}

impl<'a> JsonParser<'a> {
	fn parse(input: &'a str) -> Result<RawJson, ()> {
		let mut parser = Self { input, bytes: input.as_bytes(), pos: 0, depth: 0 };
		let value = parser.value()?;
		parser.skip_whitespace();
		if parser.pos != parser.bytes.len() {
			return Err(());
		}
		Ok(value)
	}

	fn peek(&self) -> Option<u8> {
		self.bytes.get(self.pos).copied()
	}

	fn skip_whitespace(&mut self) {
		while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
			self.pos += 1;
		}
	}

	fn value(&mut self) -> Result<RawJson, ()> {
		self.skip_whitespace();
		match self.peek().ok_or(())? {
			b'n' => self.literal(b"null", RawJson::Null),
			b't' => self.literal(b"true", RawJson::Bool(true)),
			b'f' => self.literal(b"false", RawJson::Bool(false)),
			b'"' => self.string().map(RawJson::String),
			b'[' => self.array(),
			b'{' => self.object(),
			b'-' | b'0'..=b'9' => self.number(),
			_ => Err(()),
		}
	}

	fn literal(&mut self, literal: &[u8], value: RawJson) -> Result<RawJson, ()> {
		if self.bytes[self.pos..].starts_with(literal) {
			self.pos += literal.len();
			Ok(value)
		} else {
			Err(())
		}
	}

	fn array(&mut self) -> Result<RawJson, ()> {
		self.pos += 1;
		self.depth += 1;
		if self.depth > MAX_JSON_DEPTH {
			return Err(());
		}
		let mut values = Vec::new();
		self.skip_whitespace();
		if self.peek() == Some(b']') {
			self.pos += 1;
			self.depth -= 1;
			return Ok(RawJson::Array(values));
		}
		loop {
			values.push(self.value()?);
			self.skip_whitespace();
			match self.peek() {
				Some(b',') => self.pos += 1,
				Some(b']') => {
					self.pos += 1;
					break;
				},
				_ => return Err(()),
			}
		}
		self.depth -= 1;
		Ok(RawJson::Array(values))
	}

	fn object(&mut self) -> Result<RawJson, ()> {
		self.pos += 1;
		self.depth += 1;
		if self.depth > MAX_JSON_DEPTH {
			return Err(());
		}
		let mut entries: Vec<(String, RawJson)> = Vec::new();
		self.skip_whitespace();
		if self.peek() == Some(b'}') {
			self.pos += 1;
			self.depth -= 1;
			return Ok(RawJson::Object(entries));
		}
		loop {
			self.skip_whitespace();
			if self.peek() != Some(b'"') {
				return Err(());
			}
			let key = self.string()?;
			self.skip_whitespace();
			if self.peek() != Some(b':') {
				return Err(());
			}
			self.pos += 1;
			let value = self.value()?;
			object_insert(&mut entries, &key, value);
			self.skip_whitespace();
			match self.peek() {
				Some(b',') => self.pos += 1,
				Some(b'}') => {
					self.pos += 1;
					break;
				},
				_ => return Err(()),
			}
		}
		self.depth -= 1;
		Ok(RawJson::Object(entries))
	}

	fn string(&mut self) -> Result<String, ()> {
		self.pos += 1;
		let mut output = String::new();
		loop {
			let byte = self.peek().ok_or(())?;
			match byte {
				b'"' => {
					self.pos += 1;
					return Ok(output);
				},
				b'\\' => {
					self.pos += 1;
					let escape = self.peek().ok_or(())?;
					self.pos += 1;
					match escape {
						b'"' => output.push('"'),
						b'\\' => output.push('\\'),
						b'/' => output.push('/'),
						b'b' => output.push('\u{0008}'),
						b'f' => output.push('\u{000c}'),
						b'n' => output.push('\n'),
						b'r' => output.push('\r'),
						b't' => output.push('\t'),
						b'u' => {
							let code = self.hex4()?;
							let scalar = if (0xd800..=0xdbff).contains(&code) {
								if self.bytes.get(self.pos) != Some(&b'\\')
									|| self.bytes.get(self.pos + 1) != Some(&b'u')
								{
									return Err(());
								}
								self.pos += 2;
								let low = self.hex4()?;
								if !(0xdc00..=0xdfff).contains(&low) {
									return Err(());
								}
								0x1_0000 + ((u32::from(code) - 0xd800) << 10) + (u32::from(low) - 0xdc00)
							} else if (0xdc00..=0xdfff).contains(&code) {
								return Err(());
							} else {
								u32::from(code)
							};
							output.push(char::from_u32(scalar).ok_or(())?);
						},
						_ => return Err(()),
					}
				},
				0x00..=0x1f => return Err(()),
				0x20..=0x7f => {
					output.push(char::from(byte));
					self.pos += 1;
				},
				_ => {
					let character = self.input[self.pos..].chars().next().ok_or(())?;
					output.push(character);
					self.pos += character.len_utf8();
				},
			}
		}
	}

	fn hex4(&mut self) -> Result<u16, ()> {
		let mut value = 0u16;
		for _ in 0..4 {
			let digit = char::from(self.peek().ok_or(())?).to_digit(16).ok_or(())?;
			value = value * 16 + u16::try_from(digit).expect("hex digit");
			self.pos += 1;
		}
		Ok(value)
	}

	fn number(&mut self) -> Result<RawJson, ()> {
		let start = self.pos;
		if self.peek() == Some(b'-') {
			self.pos += 1;
		}
		match self.peek() {
			Some(b'0') => self.pos += 1,
			Some(b'1'..=b'9') => {
				self.pos += 1;
				while matches!(self.peek(), Some(b'0'..=b'9')) {
					self.pos += 1;
				}
			},
			_ => return Err(()),
		}
		if self.peek() == Some(b'.') {
			self.pos += 1;
			if !matches!(self.peek(), Some(b'0'..=b'9')) {
				return Err(());
			}
			while matches!(self.peek(), Some(b'0'..=b'9')) {
				self.pos += 1;
			}
		}
		if matches!(self.peek(), Some(b'e' | b'E')) {
			self.pos += 1;
			if matches!(self.peek(), Some(b'+' | b'-')) {
				self.pos += 1;
			}
			if !matches!(self.peek(), Some(b'0'..=b'9')) {
				return Err(());
			}
			while matches!(self.peek(), Some(b'0'..=b'9')) {
				self.pos += 1;
			}
		}
		Ok(RawJson::Number(self.input[start..self.pos].to_owned()))
	}
}

fn raw_json_from_value(value: &Value) -> RawJson {
	match value {
		Value::Null => RawJson::Null,
		Value::Bool(value) => RawJson::Bool(*value),
		Value::Number(number) => RawJson::Number(js_number_to_string(number)),
		Value::String(value) => RawJson::String(value.clone()),
		Value::Array(values) => RawJson::Array(values.iter().map(raw_json_from_value).collect()),
		Value::Object(entries) => RawJson::Object(
			entries
				.iter()
				.map(|(key, value)| (key.clone(), raw_json_from_value(value)))
				.collect(),
		),
	}
}

fn raw_json_to_value(value: &RawJson) -> Value {
	match value {
		RawJson::Null => Value::Null,
		RawJson::Bool(value) => Value::Bool(*value),
		RawJson::Number(lexeme) => serde_json::from_str(lexeme).expect("JSON number lexeme"),
		RawJson::String(value) => Value::String(value.clone()),
		RawJson::Array(values) => Value::Array(values.iter().map(raw_json_to_value).collect()),
		RawJson::Object(entries) => Value::Object(
			entries
				.iter()
				.map(|(key, value)| (key.clone(), raw_json_to_value(value)))
				.collect(),
		),
	}
}

/// A cell type supported by the editable notebook projection.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum NotebookCellType {
	/// An executable code cell.
	Code,
	/// A Markdown cell.
	Markdown,
	/// A raw-text cell.
	Raw,
}

impl NotebookCellType {
	fn parse(value: &str) -> Option<Self> {
		match value {
			"code" => Some(Self::Code),
			"markdown" => Some(Self::Markdown),
			"raw" => Some(Self::Raw),
			_ => None,
		}
	}

	const fn as_str(self) -> &'static str {
		match self {
			Self::Code => "code",
			Self::Markdown => "markdown",
			Self::Raw => "raw",
		}
	}
}

/// One cell parsed from the editable notebook projection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParsedVirtualCell {
	/// Parsed cell kind.
	pub cell_type:  NotebookCellType,
	/// Original cell index, when the marker named one.
	pub cell_index: Option<usize>,
	/// Unescaped cell source.
	pub source:     String,
}

/// Parses a cell-marker body, including its optional decimal index.
fn cell_marker_body(body: &str) -> Option<(NotebookCellType, Option<&str>)> {
	let (kind, rest) = body.strip_prefix(" [")?.split_once(']')?;
	let cell_type = NotebookCellType::parse(kind)?;
	if rest.is_empty() {
		return Some((cell_type, None));
	}
	let index = rest.strip_prefix(" cell:")?;
	(!index.is_empty() && index.chars().all(is_cell_index_digit)).then_some((cell_type, Some(index)))
}

/// Whether a cell index accepts this decimal digit.
fn is_cell_index_digit(c: char) -> bool {
	c.is_ascii_digit() || !c.is_ascii() && c.general_category() == GeneralCategory::DecimalNumber
}

/// Parses exactly two percent signs, followed by a cell-marker body.
fn parse_cell_marker(line: &str) -> Option<(NotebookCellType, Option<usize>)> {
	let (cell_type, index) = cell_marker_body(line.strip_prefix("# %%")?)?;
	Some((cell_type, index.and_then(|value| value.parse().ok())))
}

/// Recognizes a marker whose percent prefix may contain extra signs.
fn is_marker_like(line: &str, prefix: &str) -> bool {
	line
		.strip_prefix(prefix)
		.is_some_and(|body| cell_marker_body(body.trim_start_matches('%')).is_some())
}

fn escape_marker_like_source_lines(source: &str) -> String {
	if !source.contains("# %%") {
		return source.to_owned();
	}
	source
		.split('\n')
		.map(|line| {
			if is_marker_like(line, "# %%") {
				line.replacen("# %", "# %%", 1)
			} else {
				line.to_owned()
			}
		})
		.collect::<Vec<_>>()
		.join("\n")
}

fn unescape_marker_like_line(line: &str) -> String {
	if is_marker_like(line, "# %%%") {
		line.replacen("# %%", "# %", 1)
	} else {
		line.to_owned()
	}
}

/// True when the extension is `.ipynb` (case-insensitive).
pub fn is_notebook_path(path: &Path) -> bool {
	path
		.extension()
		.is_some_and(|extension| extension.eq_ignore_ascii_case("ipynb"))
}

/// Split notebook source text into nbformat `source` lines (each keeps its
/// trailing `\n`; a final unterminated line is kept as-is).
pub fn split_notebook_source(content: &str) -> Vec<String> {
	if content.is_empty() {
		Vec::new()
	} else {
		content.split_inclusive('\n').map(str::to_owned).collect()
	}
}

fn source_to_text(source: Option<&Value>) -> String {
	match source {
		None => String::new(),
		Some(Value::String(source)) => source.clone(),
		Some(Value::Array(lines)) => lines.iter().filter_map(Value::as_str).collect(),
		Some(_) => String::new(),
	}
}

fn validate_notebook<'a>(
	value: &'a Value,
	display: &str,
) -> Result<&'a Map<String, Value>, NotebookError> {
	let object = value
		.as_object()
		.ok_or_else(|| NotebookError::NotObject { display: display.to_owned() })?;
	let cells = object
		.get("cells")
		.and_then(Value::as_array)
		.ok_or_else(|| NotebookError::MissingCells { display: display.to_owned() })?;
	for (index, cell) in cells.iter().enumerate() {
		let valid = cell
			.as_object()
			.and_then(|cell| cell.get("cell_type"))
			.and_then(Value::as_str)
			.and_then(NotebookCellType::parse)
			.is_some();
		if !valid {
			return Err(NotebookError::InvalidCell { index, display: display.to_owned() });
		}
	}
	Ok(object)
}

/// Decode notebook JSON into the editable text form.
pub fn notebook_to_editable_text(json: &str, display: &str) -> Result<String, NotebookError> {
	let json = json.strip_prefix('\u{feff}').unwrap_or(json);
	let notebook: Value = serde_json::from_str(json)
		.map_err(|_| NotebookError::InvalidJson { display: display.to_owned() })?;
	let object = validate_notebook(&notebook, display)?;
	let cells = object
		.get("cells")
		.and_then(Value::as_array)
		.expect("validated cells");
	Ok(cells
		.iter()
		.enumerate()
		.map(|(index, cell)| {
			let cell = cell.as_object().expect("validated cell");
			let cell_type = cell
				.get("cell_type")
				.and_then(Value::as_str)
				.expect("validated cell type");
			let source = escape_marker_like_source_lines(&source_to_text(cell.get("source")));
			if source.is_empty() {
				format!("# %% [{cell_type}] cell:{index}")
			} else {
				format!("# %% [{cell_type}] cell:{index}\n{source}")
			}
		})
		.collect::<Vec<_>>()
		.join("\n"))
}

/// Parse an editable notebook projection into virtual cells.
pub fn parse_notebook_editable_text(
	text: &str,
	display: &str,
) -> Result<Vec<ParsedVirtualCell>, NotebookError> {
	let mut cells = Vec::new();
	let mut current: Option<(NotebookCellType, Option<usize>, Vec<String>)> = None;
	let lines: Vec<&str> = if text.is_empty() {
		Vec::new()
	} else {
		text.split('\n').collect()
	};

	for line in lines {
		if let Some((cell_type, cell_index)) = parse_cell_marker(line) {
			if let Some((cell_type, cell_index, source_lines)) = current.take() {
				cells.push(ParsedVirtualCell {
					cell_type,
					cell_index,
					source: source_lines.join("\n"),
				});
			}
			current = Some((cell_type, cell_index, Vec::new()));
		} else if let Some((_, _, source_lines)) = current.as_mut() {
			source_lines.push(unescape_marker_like_line(line));
		} else {
			return Err(NotebookError::InvalidEditableText { display: display.to_owned() });
		}
	}
	if let Some((cell_type, cell_index, source_lines)) = current {
		cells.push(ParsedVirtualCell { cell_type, cell_index, source: source_lines.join("\n") });
	}
	Ok(cells)
}

/// Create a new raw nbformat cell with default metadata and code-cell state.
/// `id` is present only when the notebook's format requires cell ids.
fn create_raw_cell(cell_type: NotebookCellType, source: &str, id: Option<&str>) -> RawJson {
	let mut cell = Vec::new();
	object_insert(&mut cell, "cell_type", RawJson::String(cell_type.as_str().into()));
	if let Some(id) = id {
		object_insert(&mut cell, "id", RawJson::String(id.into()));
	}
	object_insert(&mut cell, "metadata", RawJson::Object(Vec::new()));
	object_insert(&mut cell, "source", source_to_raw(source));
	if cell_type == NotebookCellType::Code {
		object_insert(&mut cell, "execution_count", RawJson::Null);
		object_insert(&mut cell, "outputs", RawJson::Array(Vec::new()));
	}
	RawJson::Object(cell)
}

fn source_to_raw(source: &str) -> RawJson {
	RawJson::Array(
		split_notebook_source(source)
			.into_iter()
			.map(RawJson::String)
			.collect(),
	)
}

fn create_empty_raw_notebook() -> RawJson {
	RawJson::Object(vec![
		("cells".into(), RawJson::Array(Vec::new())),
		("metadata".into(), RawJson::Object(Vec::new())),
		("nbformat".into(), RawJson::Number("4".into())),
		("nbformat_minor".into(), RawJson::Number("5".into())),
	])
}

/// nbformat 4.5 and later require every cell to carry an `id`.
fn notebook_requires_cell_ids(entries: &[(String, RawJson)]) -> bool {
	match (
		object_get(entries, "nbformat").and_then(RawJson::as_u64),
		object_get(entries, "nbformat_minor").and_then(RawJson::as_u64),
	) {
		(Some(major), Some(minor)) => major > 4 || (major == 4 && minor >= 5),
		_ => false,
	}
}

/// Jupyter cell ids are 1-64 characters of `[A-Za-z0-9_-]`; eight lowercase
/// hex digits match the shape the reference implementation generates.
fn generate_cell_id(used: &mut HashSet<String>) -> String {
	loop {
		let counter = NEXT_CELL_ID.fetch_add(1, Ordering::Relaxed);
		let seed = SystemTime::now()
			.duration_since(UNIX_EPOCH)
			.map_or(0, |elapsed| elapsed.as_nanos() as u64);
		let mut value = seed ^ counter.wrapping_mul(0x9e37_79b9_7f4a_7c15);
		value = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
		value = (value ^ (value >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
		value ^= value >> 31;
		let id = format!("{:08x}", value as u32);
		if used.insert(id.clone()) {
			return id;
		}
	}
}

static NEXT_CELL_ID: AtomicU64 = AtomicU64::new(0);

fn validate_raw_notebook<'a>(
	value: &'a RawJson,
	display: &str,
) -> Result<&'a [(String, RawJson)], NotebookError> {
	let entries = value
		.as_object()
		.ok_or_else(|| NotebookError::NotObject { display: display.to_owned() })?;
	let cells = object_get(entries, "cells")
		.and_then(RawJson::as_array)
		.ok_or_else(|| NotebookError::MissingCells { display: display.to_owned() })?;
	for (index, cell) in cells.iter().enumerate() {
		let valid = cell
			.as_object()
			.and_then(|cell| object_get(cell, "cell_type"))
			.and_then(RawJson::as_str)
			.and_then(NotebookCellType::parse)
			.is_some();
		if !valid {
			return Err(NotebookError::InvalidCell { index, display: display.to_owned() });
		}
	}
	Ok(entries)
}

fn apply_notebook_editable_text_raw(
	notebook: &RawJson,
	text: &str,
	display: &str,
) -> Result<RawJson, NotebookError> {
	let entries = validate_raw_notebook(notebook, display)?;
	let original_cells = object_get(entries, "cells")
		.and_then(RawJson::as_array)
		.expect("validated cells");
	let parsed_cells = parse_notebook_editable_text(text, display)?;
	let requires_ids = notebook_requires_cell_ids(entries);
	let mut used_ids: HashSet<String> = original_cells
		.iter()
		.filter_map(|cell| {
			cell
				.as_object()
				.and_then(|cell| object_get(cell, "id"))
				.and_then(RawJson::as_str)
				.map(str::to_owned)
		})
		.collect();
	let mut used_original_cells = HashSet::new();
	let mut next_cells = Vec::with_capacity(parsed_cells.len());

	for parsed in parsed_cells {
		let original = parsed
			.cell_index
			.filter(|index| *index < original_cells.len() && used_original_cells.insert(*index))
			.map(|index| &original_cells[index]);
		if let Some(original) = original {
			let mut cell = original.as_object().expect("validated cell").to_vec();
			object_insert(&mut cell, "cell_type", RawJson::String(parsed.cell_type.as_str().into()));
			object_insert(&mut cell, "source", source_to_raw(&parsed.source));
			if parsed.cell_type == NotebookCellType::Code {
				if object_get(&cell, "execution_count")
					.is_none_or(|value| matches!(value, RawJson::Null))
				{
					object_insert(&mut cell, "execution_count", RawJson::Null);
				}
				if object_get(&cell, "outputs").is_none_or(|value| matches!(value, RawJson::Null)) {
					object_insert(&mut cell, "outputs", RawJson::Array(Vec::new()));
				}
			} else {
				object_remove(&mut cell, "execution_count");
				object_remove(&mut cell, "outputs");
			}
			next_cells.push(RawJson::Object(cell));
		} else {
			let id = requires_ids.then(|| generate_cell_id(&mut used_ids));
			next_cells.push(create_raw_cell(parsed.cell_type, &parsed.source, id.as_deref()));
		}
	}

	let mut next_notebook = entries.to_vec();
	object_insert(&mut next_notebook, "cells", RawJson::Array(next_cells));
	Ok(RawJson::Object(next_notebook))
}

/// Apply editable text to a validated notebook while preserving document and
/// reused-cell fields and their insertion order.
pub fn apply_notebook_editable_text(
	notebook: &Value,
	text: &str,
	display: &str,
) -> Result<Value, NotebookError> {
	let notebook = raw_json_from_value(notebook);
	let next = apply_notebook_editable_text_raw(&notebook, text, display)?;
	Ok(raw_json_to_value(&next))
}

/// Apply edited text back onto the original notebook JSON (`None` = the
/// notebook did not exist; an empty nbformat 4.5 document is used) and
/// serialize with 1-space indentation.
pub fn serialize_edited_notebook_text(
	original_json: Option<&str>,
	text: &str,
	display: &str,
) -> Result<String, NotebookError> {
	let notebook = match original_json {
		Some(json) => {
			let json = json.strip_prefix('\u{feff}').unwrap_or(json);
			JsonParser::parse(json)
				.map_err(|()| NotebookError::InvalidJson { display: display.to_owned() })?
		},
		None => create_empty_raw_notebook(),
	};
	let next_notebook = apply_notebook_editable_text_raw(&notebook, text, display)?;
	Ok(stringify_indent1_raw(&next_notebook))
}

fn js_number_to_string(number: &serde_json::Number) -> String {
	if let Some(value) = number.as_i64() {
		return value.to_string();
	}
	if let Some(value) = number.as_u64() {
		return value.to_string();
	}
	let value = number.as_f64().expect("JSON numbers are finite");
	if value == 0.0 {
		return "0".into();
	}
	let rendered = value.abs().to_string();
	let (mantissa, explicit_exponent) = rendered
		.split_once(['e', 'E'])
		.map_or((rendered.as_str(), 0), |(mantissa, exponent)| {
			(mantissa, exponent.parse::<i32>().expect("valid float exponent"))
		});
	let decimal = mantissa.find('.').unwrap_or(mantissa.len());
	let mut digits = mantissa
		.chars()
		.filter(|character| *character != '.')
		.collect::<String>();
	let leading_zeros = digits.len() - digits.trim_start_matches('0').len();
	let mut decimal_position = i32::try_from(decimal).expect("short float mantissa")
		- i32::try_from(leading_zeros).expect("short float mantissa")
		+ explicit_exponent;
	digits.drain(..leading_zeros);
	while digits.len() > 1 && digits.ends_with('0') {
		digits.pop();
	}
	if digits.is_empty() {
		digits.push('0');
		decimal_position = 1;
	}
	let scientific_exponent = decimal_position - 1;
	let mut output = String::new();
	if value.is_sign_negative() {
		output.push('-');
	}
	if decimal_position > 0 && decimal_position <= 21 {
		let position = usize::try_from(decimal_position).expect("positive decimal position");
		if position >= digits.len() {
			output.push_str(&digits);
			output.extend(std::iter::repeat_n('0', position - digits.len()));
		} else {
			output.push_str(&digits[..position]);
			output.push('.');
			output.push_str(&digits[position..]);
		}
	} else if decimal_position <= 0 && decimal_position > -6 {
		output.push_str("0.");
		output.extend(std::iter::repeat_n(
			'0',
			usize::try_from(-decimal_position).expect("nonnegative zero count"),
		));
		output.push_str(&digits);
	} else {
		output.push(digits.as_bytes()[0] as char);
		if digits.len() > 1 {
			output.push('.');
			output.push_str(&digits[1..]);
		}
		output.push('e');
		if scientific_exponent >= 0 {
			output.push('+');
		}
		output.push_str(scientific_exponent.format_into(&mut NumBuffer::new()));
	}
	output
}

fn write_json_string(output: &mut String, value: &str) {
	output.push('"');
	for character in value.chars() {
		match character {
			'"' => output.push_str("\\\""),
			'\\' => output.push_str("\\\\"),
			'\u{0008}' => output.push_str("\\b"),
			'\u{000c}' => output.push_str("\\f"),
			'\n' => output.push_str("\\n"),
			'\r' => output.push_str("\\r"),
			'\t' => output.push_str("\\t"),
			'\u{0000}'..='\u{001f}' => write!(output, "\\u{:04x}", u32::from(character))
				.expect("writing to String cannot fail"),
			_ => output.push(character),
		}
	}
	output.push('"');
}

fn write_indent(output: &mut String, depth: usize) {
	output.extend(std::iter::repeat_n(' ', depth));
}

fn write_raw_json_value(output: &mut String, value: &RawJson, depth: usize) {
	match value {
		RawJson::Null => output.push_str("null"),
		RawJson::Bool(value) => output.push_str(if *value { "true" } else { "false" }),
		RawJson::Number(lexeme) => output.push_str(lexeme),
		RawJson::String(value) => write_json_string(output, value),
		RawJson::Array(values) => {
			if values.is_empty() {
				output.push_str("[]");
				return;
			}
			output.push_str("[\n");
			for (index, value) in values.iter().enumerate() {
				write_indent(output, depth + 1);
				write_raw_json_value(output, value, depth + 1);
				if index + 1 != values.len() {
					output.push(',');
				}
				output.push('\n');
			}
			write_indent(output, depth);
			output.push(']');
		},
		RawJson::Object(entries) => {
			if entries.is_empty() {
				output.push_str("{}");
				return;
			}
			output.push_str("{\n");
			for (index, (key, value)) in entries.iter().enumerate() {
				write_indent(output, depth + 1);
				write_json_string(output, key);
				output.push_str(": ");
				write_raw_json_value(output, value, depth + 1);
				if index + 1 != entries.len() {
					output.push(',');
				}
				output.push('\n');
			}
			write_indent(output, depth);
			output.push('}');
		},
	}
}

fn stringify_indent1_raw(value: &RawJson) -> String {
	let mut output = String::new();
	write_raw_json_value(&mut output, value, 0);
	output
}

/// `JSON.stringify(value, null, 1)`-identical serialization.
pub fn stringify_indent1(value: &Value) -> String {
	stringify_indent1_raw(&raw_json_from_value(value))
}

#[cfg(test)]
mod tests {
	use super::*;

	const MIXED_FIXTURE: &str = include_str!("../tests/fixtures/notebooks/mixed.ipynb");
	const MIXED_GOLDEN: &str = include_str!("../tests/fixtures/notebooks/mixed.ipynb.golden.json");
	const EMPTY_FIXTURE: &str = include_str!("../tests/fixtures/notebooks/empty.ipynb");
	const EMPTY_GOLDEN: &str = include_str!("../tests/fixtures/notebooks/empty.ipynb.golden.json");

	#[test]
	fn detects_notebook_paths_case_insensitively() {
		assert!(is_notebook_path(Path::new("work/Book.IPYNB")));
		assert!(!is_notebook_path(Path::new("work/Book.json")));
	}

	#[test]
	fn splits_source_preserving_line_endings() {
		assert_eq!(split_notebook_source(""), Vec::<String>::new());
		assert_eq!(split_notebook_source("a\nb\n"), ["a\n", "b\n"]);
		assert_eq!(split_notebook_source("a\nb"), ["a\n", "b"]);
	}

	#[test]
	fn serializes_floats_like_javascript() {
		let values = serde_json::json!([0.1, 1e21, 1.5e-7, 123_456_789_012_345_680_000_f64, -0.0]);
		assert_eq!(
			stringify_indent1(&values),
			"[\n 0.1,\n 1e+21,\n 1.5e-7,\n 123456789012345680000,\n 0\n]"
		);
	}

	#[test]
	fn golden_json_serialization_matches_bun() {
		for (fixture, golden) in [(MIXED_FIXTURE, MIXED_GOLDEN), (EMPTY_FIXTURE, EMPTY_GOLDEN)] {
			let value: Value = serde_json::from_str(fixture).unwrap();
			assert_eq!(stringify_indent1(&value), golden);
		}
	}

	#[test]
	fn unchanged_editable_round_trip_matches_golden() {
		for (fixture, golden) in [(MIXED_FIXTURE, MIXED_GOLDEN), (EMPTY_FIXTURE, EMPTY_GOLDEN)] {
			let editable = notebook_to_editable_text(fixture, "fixture.ipynb").unwrap();
			let serialized =
				serialize_edited_notebook_text(Some(fixture), &editable, "fixture.ipynb").unwrap();
			assert_eq!(serialized, golden);
		}
	}

	#[test]
	fn marker_like_source_lines_are_escaped_and_restored() {
		let editable = notebook_to_editable_text(MIXED_FIXTURE, "mixed.ipynb").unwrap();
		assert!(editable.contains("# %%% [markdown] cell:3"));
		let serialized =
			serialize_edited_notebook_text(Some(MIXED_FIXTURE), &editable, "mixed.ipynb").unwrap();
		let restored: Value = serde_json::from_str(&serialized).unwrap();
		assert_eq!(restored["cells"][0]["source"][1], "# %% [markdown] cell:3\n");
	}

	#[test]
	fn reuses_cells_and_preserves_outputs_metadata_and_key_order() {
		let text = "# %% [markdown] cell:0\nUpdated\n# %% [code] cell:1\nprint('new')\n";
		let serialized =
			serialize_edited_notebook_text(Some(MIXED_FIXTURE), text, "mixed.ipynb").unwrap();
		let notebook: Value = serde_json::from_str(&serialized).unwrap();
		assert_eq!(notebook["cells"][0]["metadata"]["nested"]["label"], "λ");
		assert!(notebook["cells"][0].get("execution_count").is_none());
		assert!(notebook["cells"][0].get("outputs").is_none());
		assert_eq!(notebook["cells"][1]["execution_count"], Value::Null);
		assert_eq!(notebook["cells"][1]["outputs"], serde_json::json!([]));
		assert_eq!(notebook["cells"][1]["source"], serde_json::json!(["print('new')\n"]));
		// Reused cells keep exactly the id state the original notebook had.
		assert!(notebook["cells"][0].get("id").is_none());
		assert!(notebook["cells"][1].get("id").is_none());
	}

	fn assert_cell_id(cell: &Value) -> String {
		let id = cell["id"].as_str().expect("new cell has an id");
		assert!((1..=64).contains(&id.len()), "id length: {id}");
		assert!(
			id.bytes()
				.all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'),
			"id shape: {id}"
		);
		id.to_owned()
	}

	#[test]
	fn new_cells_in_nbformat_45_get_unique_ids() {
		let text = "# %% [markdown]\nFirst\n# %% [code]\nprint('x')\n# %% [raw] cell:99\nThird";
		let serialized =
			serialize_edited_notebook_text(Some(MIXED_FIXTURE), text, "mixed.ipynb").unwrap();
		let notebook: Value = serde_json::from_str(&serialized).unwrap();
		let cells = notebook["cells"].as_array().unwrap();
		assert_eq!(cells.len(), 3);
		let ids = cells.iter().map(assert_cell_id).collect::<Vec<_>>();
		let unique = ids.iter().collect::<HashSet<_>>();
		assert_eq!(unique.len(), ids.len(), "cell ids must be unique: {ids:?}");
	}

	#[test]
	fn existing_cell_ids_and_older_formats_are_preserved() {
		let original = r#"{"cells":[{"cell_type":"code","execution_count":3,"id":"keep-me-1234","metadata":{},"outputs":[],"source":["a\n"]}],"metadata":{},"nbformat":4,"nbformat_minor":4}"#;
		let text = "# %% [code] cell:0\na\n# %% [markdown]\nb";
		let serialized = serialize_edited_notebook_text(Some(original), text, "old.ipynb").unwrap();
		let notebook: Value = serde_json::from_str(&serialized).unwrap();
		assert_eq!(notebook["nbformat_minor"], 4);
		assert_eq!(notebook["cells"][0]["id"], "keep-me-1234");
		assert_eq!(notebook["cells"][0]["execution_count"], 3);
		assert!(notebook["cells"][1].get("id").is_none(), "nbformat 4.4 cells must not gain ids");

		let original_45 = r#"{"cells":[{"cell_type":"markdown","id":"existing-45","metadata":{},"source":["kept\n"]}],"metadata":{},"nbformat":4,"nbformat_minor":5}"#;
		let text = "# %% [markdown] cell:0\nkept\n# %% [code]\nnew";
		let serialized =
			serialize_edited_notebook_text(Some(original_45), text, "new.ipynb").unwrap();
		let notebook: Value = serde_json::from_str(&serialized).unwrap();
		assert_eq!(notebook["cells"][0]["id"], "existing-45");
		let new_id = assert_cell_id(&notebook["cells"][1]);
		assert_ne!(new_id, "existing-45");
	}

	#[test]
	fn high_precision_numeric_metadata_round_trips_lexemes() {
		let original = r#"{"cells":[{"cell_type":"markdown","id":"precise-1","metadata":{"big":12345678901234567890123456789012345678901234567890,"exp":1.2345678901234567890123456789e+300,"precise":0.123456789012345678901234567890123456789},"source":["keep\n"]}],"metadata":{"ratio":9.87654321098765432109876543210987654321},"nbformat":4,"nbformat_minor":5}"#;
		let editable = notebook_to_editable_text(original, "precise.ipynb").unwrap();
		let text = editable.replace("keep", "kept");
		let serialized =
			serialize_edited_notebook_text(Some(original), &text, "precise.ipynb").unwrap();
		for lexeme in [
			"12345678901234567890123456789012345678901234567890",
			"1.2345678901234567890123456789e+300",
			"0.123456789012345678901234567890123456789",
			"9.87654321098765432109876543210987654321",
		] {
			assert!(serialized.contains(lexeme), "lost numeric lexeme {lexeme}: {serialized}");
		}
		assert!(serialized.contains("\"kept\\n\""));
	}

	#[test]
	fn duplicate_or_missing_indices_create_fresh_cells() {
		let original: Value = serde_json::from_str(MIXED_FIXTURE).unwrap();
		let text = "# %% [code] cell:0\na\n# %% [raw] cell:0\nb\n# %% [markdown]\nc";
		let next = apply_notebook_editable_text(&original, text, "mixed.ipynb").unwrap();
		assert_eq!(next["cells"][0]["execution_count"], 7);
		assert_eq!(next["cells"][1]["cell_type"], "raw");
		assert_eq!(next["cells"][1]["metadata"], serde_json::json!({}));
		assert_eq!(next["cells"][1]["source"], serde_json::json!(["b"]));
		assert_eq!(next["cells"][2]["cell_type"], "markdown");
		assert_eq!(next["cells"][2]["metadata"], serde_json::json!({}));
		assert_eq!(next["cells"][2]["source"], serde_json::json!(["c"]));
		let first = assert_cell_id(&next["cells"][1]);
		let second = assert_cell_id(&next["cells"][2]);
		assert_ne!(first, second);
	}

	#[test]
	fn absent_notebook_uses_empty_nbformat_45_document() {
		let serialized =
			serialize_edited_notebook_text(None, "# %% [code] cell:0\nanswer = 42", "new.ipynb")
				.unwrap();
		let notebook: Value = serde_json::from_str(&serialized).unwrap();
		assert_eq!(notebook["nbformat"], 4);
		assert_eq!(notebook["nbformat_minor"], 5);
		assert_eq!(notebook["cells"][0]["execution_count"], Value::Null);
		assert_eq!(notebook["cells"][0]["outputs"], serde_json::json!([]));
		assert_cell_id(&notebook["cells"][0]);
	}

	#[test]
	fn reports_validation_errors_verbatim() {
		assert_eq!(
			notebook_to_editable_text("not json", "bad.ipynb")
				.unwrap_err()
				.to_string(),
			"Invalid JSON in notebook: bad.ipynb"
		);
		assert_eq!(
			notebook_to_editable_text("[]", "bad.ipynb")
				.unwrap_err()
				.to_string(),
			"Invalid notebook structure (expected object): bad.ipynb"
		);
		assert_eq!(
			notebook_to_editable_text("{}", "bad.ipynb")
				.unwrap_err()
				.to_string(),
			"Invalid notebook structure (missing cells array): bad.ipynb"
		);
		assert_eq!(
			notebook_to_editable_text(r#"{"cells":[{"cell_type":"other"}]}"#, "bad.ipynb")
				.unwrap_err()
				.to_string(),
			"Invalid notebook cell 0 in bad.ipynb"
		);
		assert_eq!(
			parse_notebook_editable_text("preamble", "bad.ipynb")
				.unwrap_err()
				.to_string(),
			"Invalid notebook editable representation for bad.ipynb: expected first line to be \"# \
			 %% [code] cell:0\", \"# %% [markdown] cell:0\", or \"# %% [raw] cell:0\"."
		);
	}
}
