//! Redaction of secret-shaped expanded values in the persisted trace.
//!
//! The live model keeps the exact argv/assignment values so presentation can
//! show what ran. `snapshot` serialization is the persisted representation
//! (session JSONL, support bundles, exports), so it replaces values whose
//! argument/flag/header/assignment shape marks them as secrets while keeping
//! the command shape and ordinary arguments intact.

use bstr::BString;
use serde::{Serialize, Serializer};

use super::text;

/// Replacement for a redacted value.
const MASK: &[u8] = b"***";

/// A byte value serialized like [`text::Text`].
pub(super) enum Bytes<'a> {
	Borrowed(&'a [u8]),
	Owned(Vec<u8>),
}

impl Serialize for Bytes<'_> {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		match self {
			Self::Borrowed(value) => text::Text(value).serialize(serializer),
			Self::Owned(value) => text::Text(value).serialize(serializer),
		}
	}
}

/// An argv list serialized with secret-shaped values redacted.
pub(super) struct Argv<'a>(pub &'a [BString]);

impl Serialize for Argv<'_> {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		serializer.collect_seq(RedactedArgv { args: self.0, index: 0, mask_next: false })
	}
}

/// `serialize_with` for a `Vec<BString>` argv list.
pub(super) fn argv<S: Serializer>(items: &Vec<BString>, serializer: S) -> Result<S::Ok, S::Error> {
	Argv(items).serialize(serializer)
}

/// `(name, value)` assignments serialized with secret-named values redacted.
pub(super) struct Assigns<'a>(pub &'a [(BString, BString)]);

impl Serialize for Assigns<'_> {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		serializer.collect_seq(self.0.iter().map(|(name, value)| {
			let value = Bytes::Borrowed(if secret_name(name) { MASK } else { value });
			(text::Text(name.as_ref()), value)
		}))
	}
}

/// `serialize_with` for a `Vec<(BString, BString)>` assignment list.
pub(super) fn env<S: Serializer>(
	items: &Vec<(BString, BString)>,
	serializer: S,
) -> Result<S::Ok, S::Error> {
	Assigns(items).serialize(serializer)
}

/// A named value (`Assign`, `IterStart`) serialized as `***` when the name is
/// secret-shaped.
pub(super) struct NamedValue<'a> {
	pub name:  &'a [u8],
	pub value: &'a [u8],
}

impl Serialize for NamedValue<'_> {
	fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
		let value: &[u8] = if secret_name(self.name) {
			MASK
		} else {
			self.value
		};
		text::Text(value).serialize(serializer)
	}
}

/// Redact secret-shaped arguments while preserving the command and normal
/// arguments. A flag that takes its value in the next argument also masks
/// that argument.
struct RedactedArgv<'a> {
	args:      &'a [BString],
	index:     usize,
	mask_next: bool,
}

impl<'a> Iterator for RedactedArgv<'a> {
	type Item = Bytes<'a>;

	fn next(&mut self) -> Option<Self::Item> {
		let bytes: &'a [u8] = self.args.get(self.index)?.as_ref();
		self.index += 1;
		if self.mask_next {
			self.mask_next = false;
			// A following flag means the sensitive flag had no value.
			if !bytes.starts_with(b"-") {
				return Some(Bytes::Borrowed(MASK));
			}
		}
		if let Some(redacted) = redact_header_item(bytes)
			.or_else(|| redact_assignment(bytes))
			.or_else(|| redact_flag(bytes))
		{
			match redacted {
				FlagRedaction::Inline(value) => return Some(Bytes::Owned(value)),
				FlagRedaction::Next => {
					self.mask_next = true;
					return Some(Bytes::Borrowed(bytes));
				},
			}
		}
		Some(Bytes::Borrowed(bytes))
	}
}

enum FlagRedaction {
	Inline(Vec<u8>),
	Next,
}

/// `Authorization: Bearer …`, `X-Api-Key: …`, and the same value carried
/// after `-H`/`--header`/`--header=`.
fn redact_header_item(bytes: &[u8]) -> Option<FlagRedaction> {
	let text = std::str::from_utf8(bytes).ok()?;
	let (prefix, candidate) = text
		.strip_prefix("--header=")
		.map_or(("", text), |rest| ("--header=", rest));
	let (prefix, candidate) = candidate
		.strip_prefix("-H")
		.map_or((prefix, candidate), |rest| ("-H", rest));
	let (name, _value) = candidate.split_once(':')?;
	if !header_name(name) {
		return None;
	}
	Some(FlagRedaction::Inline(format!("{prefix}{}: ***", name.trim_end()).into_bytes()))
}

/// `NAME=value` inside argv (for example under `env`) with a secret name.
fn redact_assignment(bytes: &[u8]) -> Option<FlagRedaction> {
	let text = std::str::from_utf8(bytes).ok()?;
	let (name, _value) = text.split_once('=')?;
	if name.is_empty()
		|| !name
			.bytes()
			.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'.')
		|| !secret_name(name.as_bytes())
	{
		return None;
	}
	Some(FlagRedaction::Inline(format!("{name}=***").into_bytes()))
}

/// A secret-bearing flag, inline (`--token=…`) or taking the next argument
/// (`--token …`, `-u …`).
fn redact_flag(bytes: &[u8]) -> Option<FlagRedaction> {
	let text = std::str::from_utf8(bytes).ok()?;
	if let Some(long) = text.strip_prefix("--") {
		let (name, inline) = long
			.split_once('=')
			.map_or((long, false), |(name, _)| (name, true));
		if !secret_name(name.as_bytes()) && !matches!(name, "user" | "proxy-user") {
			return None;
		}
		return Some(if inline {
			let at = bytes
				.iter()
				.position(|byte| *byte == b'=')
				.expect("long flag value");
			let mut value = bytes[..=at].to_vec();
			value.extend_from_slice(MASK);
			FlagRedaction::Inline(value)
		} else {
			FlagRedaction::Next
		});
	}
	if text == "-u" {
		return Some(FlagRedaction::Next);
	}
	None
}

fn header_name(name: &str) -> bool {
	let normalized = name.trim().to_ascii_lowercase();
	matches!(
		normalized.as_str(),
		"authorization"
			| "proxy-authorization"
			| "cookie"
			| "set-cookie"
			| "www-authenticate"
			| "proxy-authenticate"
	) || secret_name(normalized.as_bytes())
}

fn secret_name(name: &[u8]) -> bool {
	String::from_utf8_lossy(name)
		.split(|character: char| !character.is_ascii_alphanumeric())
		.filter(|segment| !segment.is_empty())
		.any(|segment| {
			let segment = segment.to_ascii_lowercase();
			matches!(
				segment.as_str(),
				"token"
					| "tokens"
					| "secret"
					| "secrets"
					| "password"
					| "passwords"
					| "passwd"
					| "passphrase"
					| "credential"
					| "credentials"
					| "apikey"
					| "accesskey"
					| "privatekey"
					| "secretkey"
					| "signingkey"
					| "clientsecret"
					| "authorization"
					| "auth"
					| "jwt"
					| "cookie"
					| "bearer"
					| "key"
					| "pwd"
			) || segment.ends_with("token")
				|| segment.ends_with("secret")
				|| segment.ends_with("password")
				|| segment.ends_with("passwd")
				|| segment.ends_with("apikey")
				|| segment.ends_with("accesskey")
				|| segment.ends_with("privatekey")
		})
}

#[cfg(test)]
mod tests {
	use serde_json::{Value, json};

	use super::*;

	fn argv_json(args: &[&str]) -> Value {
		let args = args
			.iter()
			.map(|arg| BString::from(*arg))
			.collect::<Vec<_>>();
		serde_json::to_value(Argv(&args)).unwrap()
	}

	#[test]
	fn argv_redacts_secret_flags_headers_and_assignments() {
		let secret = "sk-live-9f8e7d6c";
		let shown = argv_json(&[
			"curl",
			"-H",
			"Authorization: Bearer sk-live-9f8e7d6c",
			"--header=X-Api-Key: sk-live-9f8e7d6c",
			"--token=sk-live-9f8e7d6c",
			"--password",
			"hunter2",
			"API_TOKEN=sk-live-9f8e7d6c",
			"PATH=/usr/bin",
			"https://example.test",
			"--verbose",
		]);
		let shown = shown.to_string();
		assert!(!shown.contains(secret), "{shown}");
		assert!(!shown.contains("hunter2"), "{shown}");
		assert!(shown.contains("Authorization"), "{shown}");
		assert!(shown.contains("X-Api-Key"), "{shown}");
		assert!(shown.contains("--password"), "{shown}");
		assert!(shown.contains("API_TOKEN"), "{shown}");
		assert!(shown.contains("https://example.test"), "{shown}");
		assert!(shown.contains("--verbose"), "{shown}");
		assert!(shown.contains("/usr/bin"), "{shown}");
	}

	#[test]
	fn assignments_redact_only_secret_names() {
		let pairs = vec![
			(BString::from("API_TOKEN"), BString::from("sk-live")),
			(BString::from("PATH"), BString::from("/usr/bin")),
			(BString::from("CLIENT_SECRET"), BString::from("shh")),
		];
		assert_eq!(
			serde_json::to_value(Assigns(&pairs)).unwrap(),
			json!([["API_TOKEN", "***"], ["PATH", "/usr/bin"], ["CLIENT_SECRET", "***"]])
		);
	}

	#[test]
	fn named_values_redact_only_secret_names() {
		let masked = NamedValue { name: b"DB_PASSWORD", value: b"hunter2" };
		assert_eq!(serde_json::to_value(masked).unwrap(), json!("***"));
		let kept = NamedValue { name: b"PATH", value: b"/usr/bin" };
		assert_eq!(serde_json::to_value(kept).unwrap(), json!("/usr/bin"));
	}
}
