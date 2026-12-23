// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"bytes"
	"encoding/csv"
	"errors"
	"io"
	"strings"
	"unicode/utf8"
)

const (
	// databaseMaxRows bounds the rows kept in memory and shown in the table.
	databaseMaxRows = 500
	// databaseMaxColumns bounds a result's columns.
	databaseMaxColumns = 64
	// databaseMaxSchemaRows bounds the tables/views list.
	databaseMaxSchemaRows = 1000
	// databaseMaxSQLBytes bounds a query typed into the view.
	databaseMaxSQLBytes = 64 << 10
)

// ErrDatabaseQueryRejected identifies a statement the Database view refuses
// to run. The concrete *databaseQueryError carries the reason the UI
// localizes.
var ErrDatabaseQueryRejected = errors.New("database query is not read-only")

type databaseQueryReason int

const (
	databaseQueryEmpty databaseQueryReason = iota
	databaseQueryTooLarge
	databaseQueryMultiple
	databaseQueryUnsupported
	databaseQueryPragmaWrite
	databaseQueryUnsafeFunction
	databaseQueryExplainTarget
	databaseQueryDotCommand
)

type databaseQueryError struct {
	Reason databaseQueryReason
	Detail string
}

func (e *databaseQueryError) Error() string {
	switch e.Reason {
	case databaseQueryEmpty:
		return "enter a SQL query"
	case databaseQueryTooLarge:
		return "the query exceeds the 64 KB limit"
	case databaseQueryMultiple:
		return "only one SQL statement is allowed"
	case databaseQueryPragmaWrite:
		return "that PRAGMA is not read-only"
	case databaseQueryUnsafeFunction:
		return e.Detail + "() is not allowed"
	case databaseQueryExplainTarget:
		return "EXPLAIN must wrap a SELECT or PRAGMA statement"
	case databaseQueryDotCommand:
		return "sqlite3 dot commands are not allowed"
	default:
		return "only read-only SELECT, PRAGMA and EXPLAIN statements are allowed"
	}
}

func (e *databaseQueryError) Unwrap() error { return ErrDatabaseQueryRejected }

// ValidateDatabaseQuery accepts exactly one read-only SELECT, PRAGMA or
// EXPLAIN statement. It rejects DDL/DML, writable PRAGMAs, sqlite3 dot
// commands, multiple statements and file I/O functions before the CLI is
// started. The sqlite3 connection is opened read-only as a second layer.
func ValidateDatabaseQuery(sql string) error {
	if strings.TrimSpace(sql) == "" {
		return &databaseQueryError{Reason: databaseQueryEmpty}
	}
	if len(sql) > databaseMaxSQLBytes {
		return &databaseQueryError{Reason: databaseQueryTooLarge}
	}
	if strings.IndexByte(sql, 0) >= 0 {
		return &databaseQueryError{Reason: databaseQueryUnsupported}
	}
	tokens, err := databaseSQLTokens(sql)
	if err != nil {
		return err
	}
	if len(tokens) == 0 {
		return &databaseQueryError{Reason: databaseQueryEmpty}
	}
	// Only trailing empty statements (extra semicolons) may follow the one
	// statement terminator.
	for i, token := range tokens {
		if token.text != ";" {
			continue
		}
		for _, after := range tokens[i+1:] {
			if after.text != ";" {
				return &databaseQueryError{Reason: databaseQueryMultiple}
			}
		}
		break
	}
	end := len(tokens)
	for end > 0 && tokens[end-1].text == ";" {
		end--
	}
	if end == 0 {
		return &databaseQueryError{Reason: databaseQueryEmpty}
	}
	tokens = tokens[:end]
	if tokens[0].kind != databaseSQLWord {
		return &databaseQueryError{Reason: databaseQueryUnsupported}
	}
	first := strings.ToLower(tokens[0].text)
	switch first {
	case "select":
		return databaseRejectUnsafeFunctions(tokens)
	case "pragma":
		return databaseValidatePragma(tokens, 1)
	case "with":
		return databaseValidateWith(tokens)
	case "explain":
		start := 1
		if start < len(tokens) && strings.EqualFold(tokens[start].text, "query") {
			start++
			if start >= len(tokens) || !strings.EqualFold(tokens[start].text, "plan") {
				return &databaseQueryError{Reason: databaseQueryExplainTarget}
			}
			start++
		}
		if start >= len(tokens) || tokens[start].kind != databaseSQLWord {
			return &databaseQueryError{Reason: databaseQueryExplainTarget}
		}
		target := strings.ToLower(tokens[start].text)
		switch target {
		case "select":
			return databaseRejectUnsafeFunctions(tokens[start:])
		case "pragma":
			return databaseValidatePragma(tokens, start+1)
		case "with":
			return databaseValidateWith(tokens[start:])
		default:
			return &databaseQueryError{Reason: databaseQueryExplainTarget}
		}
	default:
		return &databaseQueryError{Reason: databaseQueryUnsupported}
	}
}

// databaseValidateWith parses a read-only CTE statement. SQLite allows WITH
// before INSERT/UPDATE/DELETE too, so the main statement after the CTE list
// must itself be SELECT.
func databaseValidateWith(tokens []databaseSQLToken) error {
	i := 1
	if i < len(tokens) && strings.EqualFold(tokens[i].text, "recursive") {
		i++
	}
	for {
		if i >= len(tokens) || tokens[i].kind != databaseSQLWord {
			return &databaseQueryError{Reason: databaseQueryUnsupported}
		}
		i++ // CTE name
		if i < len(tokens) && tokens[i].text == "(" {
			i = databaseSkipParens(tokens, i)
		}
		if i >= len(tokens) || !strings.EqualFold(tokens[i].text, "as") {
			return &databaseQueryError{Reason: databaseQueryUnsupported}
		}
		i++
		if i < len(tokens) && strings.EqualFold(tokens[i].text, "not") {
			i++
		}
		if i < len(tokens) && strings.EqualFold(tokens[i].text, "materialized") {
			i++
		}
		if i >= len(tokens) || tokens[i].text != "(" {
			return &databaseQueryError{Reason: databaseQueryUnsupported}
		}
		i = databaseSkipParens(tokens, i)
		if i < len(tokens) && tokens[i].text == "," {
			i++
			continue
		}
		break
	}
	if i >= len(tokens) || tokens[i].kind != databaseSQLWord || !strings.EqualFold(tokens[i].text, "select") {
		return &databaseQueryError{Reason: databaseQueryUnsupported}
	}
	if err := databaseRejectUnsafeFunctions(tokens); err != nil {
		return err
	}
	return nil
}

func databaseSkipParens(tokens []databaseSQLToken, start int) int {
	depth := 0
	for i := start; i < len(tokens); i++ {
		switch tokens[i].text {
		case "(":
			depth++
		case ")":
			depth--
			if depth == 0 {
				return i + 1
			}
		case ";":
			return i
		}
	}
	return len(tokens)
}

// databaseValidatePragma checks a PRAGMA against the read-only allowlist.
// Assignment syntax (=) is always rejected; the parenthesized form is only
// accepted for pragmas whose argument form only reads.
func databaseValidatePragma(tokens []databaseSQLToken, start int) error {
	if start >= len(tokens) || tokens[start].kind != databaseSQLWord {
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	}
	nameIndex := start
	schema := ""
	if nameIndex+2 < len(tokens) && tokens[nameIndex+1].text == "." && tokens[nameIndex+2].kind == databaseSQLWord {
		schema = strings.ToLower(tokens[nameIndex].text)
		nameIndex += 2
	}
	if schema != "" && schema != "main" && schema != "temp" {
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	}
	name := strings.ToLower(tokens[nameIndex].text)
	if !databaseReadOnlyPragmas[name] {
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	}
	rest := tokens[nameIndex+1:]
	if len(rest) == 0 {
		return nil
	}
	switch rest[0].text {
	case "=":
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	case "(":
		if !databaseReadOnlyPragmaArgs[name] {
			return &databaseQueryError{Reason: databaseQueryPragmaWrite}
		}
		depth := 0
		for i, token := range rest {
			switch token.text {
			case "(":
				depth++
			case ")":
				depth--
				if depth == 0 {
					for _, after := range rest[i+1:] {
						if after.text != ";" {
							return &databaseQueryError{Reason: databaseQueryPragmaWrite}
						}
					}
					return nil
				}
				if depth < 0 {
					return &databaseQueryError{Reason: databaseQueryPragmaWrite}
				}
			case ";":
				return &databaseQueryError{Reason: databaseQueryPragmaWrite}
			}
		}
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	default:
		return &databaseQueryError{Reason: databaseQueryPragmaWrite}
	}
}

var databaseUnsafeFunctions = map[string]bool{
	"edit":           true,
	"eval":           true,
	"load_extension": true,
	"readfile":       true,
	"writefile":      true,
	"zipfile":        true,
}

func databaseRejectUnsafeFunctions(tokens []databaseSQLToken) error {
	for i := 0; i+1 < len(tokens); i++ {
		if tokens[i].kind != databaseSQLWord || tokens[i+1].text != "(" {
			continue
		}
		name := strings.ToLower(tokens[i].text)
		if databaseUnsafeFunctions[name] {
			return &databaseQueryError{Reason: databaseQueryUnsafeFunction, Detail: name}
		}
	}
	return nil
}

// databaseReadOnlyPragmas lists pragmas that only read. Assignment syntax is
// still refused, so a read that also accepts a setting stays a read.
var databaseReadOnlyPragmas = map[string]bool{
	"analysis_limit":            true,
	"application_id":            true,
	"auto_vacuum":               true,
	"automatic_index":           true,
	"busy_timeout":              true,
	"cache_size":                true,
	"cache_spill":               true,
	"case_sensitive_like":       true,
	"cell_size_check":           true,
	"checkpoint_fullfsync":      true,
	"collation_list":            true,
	"compile_options":           true,
	"count_changes":             true,
	"data_version":              true,
	"database_list":             true,
	"defer_foreign_keys":        true,
	"encoding":                  true,
	"empty_result_callbacks":    true,
	"foreign_key_check":         true,
	"foreign_key_list":          true,
	"foreign_keys":              true,
	"freelist_count":            true,
	"full_column_names":         true,
	"fullfsync":                 true,
	"function_list":             true,
	"hard_heap_limit":           true,
	"ignore_check_constraints":  true,
	"index_info":                true,
	"index_list":                true,
	"index_xinfo":               true,
	"integrity_check":           true,
	"journal_mode":              true,
	"journal_size_limit":        true,
	"legacy_alter_table":        true,
	"locking_mode":              true,
	"max_page_count":            true,
	"mmap_size":                 true,
	"module_list":               true,
	"page_count":                true,
	"page_size":                 true,
	"pragma_list":               true,
	"query_only":                true,
	"quick_check":               true,
	"read_uncommitted":          true,
	"recursive_triggers":        true,
	"reverse_unordered_selects": true,
	"schema_version":            true,
	"secure_delete":             true,
	"short_column_names":        true,
	"soft_heap_limit":           true,
	"stats":                     true,
	"synchronous":               true,
	"table_info":                true,
	"table_list":                true,
	"table_xinfo":               true,
	"temp_store":                true,
	"threads":                   true,
	"trusted_schema":            true,
	"user_version":              true,
	"wal_autocheckpoint":        true,
}

var databaseReadOnlyPragmaArgs = map[string]bool{
	"foreign_key_check": true,
	"foreign_key_list":  true,
	"index_info":        true,
	"index_list":        true,
	"index_xinfo":       true,
	"integrity_check":   true,
	"quick_check":       true,
	"table_info":        true,
	"table_list":        true,
	"table_xinfo":       true,
}

type databaseSQLTokenKind int

const (
	databaseSQLWord databaseSQLTokenKind = iota
	databaseSQLPunct
)

type databaseSQLToken struct {
	kind databaseSQLTokenKind
	text string
}

// databaseSQLTokens scans SQL outside strings, quoted identifiers and
// comments. Dot commands are rejected as soon as a line starts with one, so
// nothing that the sqlite3 shell would treat as a command reaches stdin.
func databaseSQLTokens(sql string) ([]databaseSQLToken, error) {
	var tokens []databaseSQLToken
	lineStart := true
	wordStart := func(c byte) bool {
		return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
	}
	wordPart := func(c byte) bool {
		return wordStart(c) || (c >= '0' && c <= '9') || c == '$'
	}
	for i := 0; i < len(sql); {
		c := sql[i]
		if c == 0 {
			return nil, &databaseQueryError{Reason: databaseQueryUnsupported}
		}
		if c == '\n' || c == '\r' {
			lineStart = true
			i++
			continue
		}
		if c == ' ' || c == '\t' || c == '\f' || c == '\v' {
			i++
			continue
		}
		if lineStart && c == '.' {
			return nil, &databaseQueryError{Reason: databaseQueryDotCommand}
		}
		lineStart = false
		if c == '-' && i+1 < len(sql) && sql[i+1] == '-' {
			i += 2
			for i < len(sql) && sql[i] != '\n' && sql[i] != '\r' {
				i++
			}
			continue
		}
		if c == '/' && i+1 < len(sql) && sql[i+1] == '*' {
			i += 2
			for i+1 < len(sql) && !(sql[i] == '*' && sql[i+1] == '/') {
				if sql[i] == '\n' || sql[i] == '\r' {
					lineStart = true
				}
				i++
			}
			if i+1 < len(sql) {
				i += 2
			} else {
				i = len(sql)
			}
			continue
		}
		if c == '\'' || c == '"' || c == '`' || c == '[' {
			quote := c
			var content strings.Builder
			i++
			for i < len(sql) {
				if sql[i] == quote || (quote == '[' && sql[i] == ']') {
					if quote != '[' && i+1 < len(sql) && sql[i+1] == quote {
						content.WriteByte(quote)
						i += 2
						continue
					}
					i++
					break
				}
				content.WriteByte(sql[i])
				i++
			}
			// sqlite3 also resolves quoted identifiers as function names.
			// Keep a quoted unsafe name in the token stream so the
			// function-call check below cannot be bypassed by quoting.
			quoted := strings.TrimSpace(content.String())
			if databaseUnsafeFunctions[strings.ToLower(quoted)] {
				tokens = append(tokens, databaseSQLToken{kind: databaseSQLWord, text: quoted})
			}
			continue
		}
		if wordStart(c) {
			start := i
			i++
			for i < len(sql) && wordPart(sql[i]) {
				i++
			}
			tokens = append(tokens, databaseSQLToken{kind: databaseSQLWord, text: sql[start:i]})
			continue
		}
		switch c {
		case ';', '(', ')', '.', '=', ',':
			tokens = append(tokens, databaseSQLToken{kind: databaseSQLPunct, text: string(c)})
		}
		i++
	}
	return tokens, nil
}

// normalizeDatabaseCSVLineEndings repairs sqlite3's Windows text-mode CSV
// output (CR-CR-LF) without touching CR/LF inside quoted fields. Go's CSV
// reader strips only one CR, which otherwise leaves a stray CR in the last
// column and breaks quoted multiline values.
func normalizeDatabaseCSVLineEndings(data []byte) []byte {
	if !bytes.ContainsRune(data, '\r') {
		return data
	}
	out := make([]byte, 0, len(data))
	inQuotes := false
	for i := 0; i < len(data); {
		switch data[i] {
		case '"':
			out = append(out, '"')
			if inQuotes && i+1 < len(data) && data[i+1] == '"' {
				out = append(out, '"')
				i += 2
				continue
			}
			inQuotes = !inQuotes
			i++
		case '\r':
			if inQuotes {
				out = append(out, '\r')
				i++
				continue
			}
			j := i
			for j < len(data) && data[j] == '\r' {
				j++
			}
			if j < len(data) && data[j] == '\n' {
				j++
			}
			out = append(out, '\n')
			i = j
		default:
			out = append(out, data[i])
			i++
		}
	}
	return out
}

// DatabaseCSVResult is a bounded CSV result from the sqlite3 CLI.
type DatabaseCSVResult struct {
	Columns   []string
	Rows      [][]string
	Truncated bool
	Bytes     int
}

// ParseDatabaseCSV parses sqlite3's -csv -header output. It keeps at most
// maxRows data rows and databaseMaxColumns columns, and treats a malformed
// tail (a byte-limited capture) as truncation while keeping complete rows.
func ParseDatabaseCSV(data []byte, maxRows int) DatabaseCSVResult {
	out := DatabaseCSVResult{Bytes: len(data)}
	if maxRows <= 0 {
		maxRows = databaseMaxRows
	}
	if maxRows > databaseMaxSchemaRows {
		maxRows = databaseMaxSchemaRows
	}
	reader := csv.NewReader(bytes.NewReader(normalizeDatabaseCSVLineEndings(data)))
	reader.FieldsPerRecord = -1
	reader.ReuseRecord = true
	header, err := reader.Read()
	if err != nil {
		if len(data) > 0 {
			out.Truncated = true
		}
		return out
	}
	if len(header) > databaseMaxColumns {
		header = header[:databaseMaxColumns]
		out.Truncated = true
	}
	out.Columns = append([]string(nil), header...)
	for len(out.Rows) < maxRows {
		record, err := reader.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			out.Truncated = true
			break
		}
		if len(record) > databaseMaxColumns {
			record = record[:databaseMaxColumns]
			out.Truncated = true
		}
		out.Rows = append(out.Rows, append([]string(nil), record...))
	}
	if len(out.Rows) == maxRows {
		if _, err := reader.Read(); err == nil || !errors.Is(err, io.EOF) {
			out.Truncated = true
		}
	}
	return out
}

// databaseBoundedText caps text shown from sqlite3 and keeps invalid UTF-8
// from breaking the UI rune walk. It never logs the content.
func databaseBoundedText(text string, limit int) string {
	text = strings.TrimSpace(strings.ReplaceAll(text, "\x00", ""))
	if limit <= 0 {
		return text
	}
	if len(text) <= limit {
		return text
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + "…"
}

// databaseCellText flattens a cell for one table row and bounds it so a
// single value cannot dominate layout.
func databaseCellText(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.ReplaceAll(text, "\n", " ⏎ ")
	text = strings.ReplaceAll(text, "\t", " ")
	return databaseBoundedText(text, 320)
}
