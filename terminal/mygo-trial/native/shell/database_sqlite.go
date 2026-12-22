// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	// databaseQueryTimeout is the ADR-0188 hard limit for one sqlite3
	// invocation (schema listing or user query).
	databaseQueryTimeout = 5 * time.Second
	// databaseMaxStdoutBytes bounds a captured result before CSV parsing.
	databaseMaxStdoutBytes = 1 << 20
	// databaseMaxStderrBytes bounds an error message shown inline.
	databaseMaxStderrBytes = 64 << 10
	// databasePreviewRows is the LIMIT used when clicking a table.
	databasePreviewRows = 200
)

const databaseSchemaSQL = `SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;`

// databaseExecFallback is the localized generic sqlite3 failure shown only
// when the process exits without a stderr message.
const databaseExecFallback = "sqlite3 exited with an error"

var (
	// ErrDatabasePath means the chosen path is not an existing regular local
	// file. The Database view never opens URLs, directories or devices.
	ErrDatabasePath = errors.New("database path must be an existing regular local file")
	// ErrDatabaseSQLiteMissing means no sqlite3 executable is on PATH.
	ErrDatabaseSQLiteMissing = errors.New("sqlite3 executable not found")
	// ErrDatabaseTimeout means a sqlite3 invocation exceeded its hard limit.
	ErrDatabaseTimeout = errors.New("database query timed out")
)

type databaseRequest struct {
	Path string
	SQL  string
}

type databaseExecResult struct {
	Stdout   []byte
	Stderr   []byte
	Err      error
	Missing  bool
	TimedOut bool
	// Truncated reports that stdout hit databaseMaxStdoutBytes; the partial
	// capture is still parsed and shown with a visible warning.
	Truncated bool
}

// databaseRunner is the process seam: production uses the sqlite3 CLI, tests
// use a fake command runner.
type databaseRunner interface {
	Run(ctx context.Context, req databaseRequest) databaseExecResult
}

type databaseSQLiteRunner struct {
	lookPath func(string) (string, error)
}

func defaultDatabaseRunner() databaseRunner {
	return databaseSQLiteRunner{lookPath: exec.LookPath}
}

func databaseSQLiteArgs(path string) []string {
	// Fixed argv, no shell. The database path is absolute and the SQL goes
	// over stdin, so neither can add options or shell syntax.
	return []string{"-readonly", "-batch", "-noinit", "-header", "-csv", path}
}

func (r databaseSQLiteRunner) Run(ctx context.Context, req databaseRequest) databaseExecResult {
	look := r.lookPath
	if look == nil {
		look = exec.LookPath
	}
	binary, err := look("sqlite3")
	if err != nil {
		return databaseExecResult{Missing: true}
	}
	if strings.TrimSpace(req.Path) == "" || strings.TrimSpace(req.SQL) == "" {
		return databaseExecResult{Err: errors.New("empty database request")}
	}
	childCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	stdout := newDatabaseLimitBuffer(databaseMaxStdoutBytes, cancel)
	stderr := newDatabaseLimitBuffer(databaseMaxStderrBytes, nil)
	cmd := exec.CommandContext(childCtx, binary, databaseSQLiteArgs(req.Path)...)
	cmd.Stdin = strings.NewReader(req.SQL + "\n")
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	hideDatabaseWindow(cmd)
	// WaitDelay keeps a killed sqlite3 from blocking on inherited pipes.
	cmd.WaitDelay = 2 * time.Second
	runErr := cmd.Run()

	result := databaseExecResult{
		Stdout:    stdout.Bytes(),
		Stderr:    stderr.Bytes(),
		Truncated: stdout.Truncated(),
	}
	if result.Truncated {
		if len(result.Stdout) == 0 {
			result.Err = databaseCommandError(result)
		}
		return result
	}
	if ctx.Err() == context.DeadlineExceeded {
		result.TimedOut = true
		result.Err = ctx.Err()
		return result
	}
	if ctx.Err() == context.Canceled {
		result.Err = ctx.Err()
		return result
	}
	if runErr != nil {
		result.Err = runErr
	}
	return result
}

// databaseLimitBuffer counts and caps a pipe without blocking the child. When
// a stdout cap is hit, cancel stops the process instead of reading more.
type databaseLimitBuffer struct {
	mu        sync.Mutex
	buf       bytes.Buffer
	limit     int
	written   int
	truncated bool
	cancel    func()
}

func newDatabaseLimitBuffer(limit int, cancel func()) *databaseLimitBuffer {
	return &databaseLimitBuffer{limit: limit, cancel: cancel}
}

func (b *databaseLimitBuffer) Write(p []byte) (int, error) {
	original := len(p)
	b.mu.Lock()
	remaining := b.limit - b.buf.Len()
	if remaining > 0 {
		if len(p) < remaining {
			_, _ = b.buf.Write(p)
		} else {
			_, _ = b.buf.Write(p[:remaining])
		}
	}
	b.written += original
	truncated := b.written > b.limit
	cancel := b.cancel
	if truncated && !b.truncated {
		b.truncated = true
	}
	b.mu.Unlock()
	if truncated && cancel != nil {
		cancel()
	}
	return original, nil
}

func (b *databaseLimitBuffer) Bytes() []byte {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]byte(nil), b.buf.Bytes()...)
}

func (b *databaseLimitBuffer) Truncated() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.truncated
}

func databaseCommandError(result databaseExecResult) error {
	detail := databaseBoundedText(string(result.Stderr), 2000)
	if detail == "" && result.Err != nil {
		detail = databaseBoundedText(result.Err.Error(), 2000)
	}
	if detail == "" {
		detail = databaseExecFallback
	}
	return errors.New(detail)
}

// ResolveDatabasePath accepts only an existing regular local file. Relative
// paths resolve against baseDir; URLs and Windows UNC paths are refused so a
// database block never reaches a network or device path.
func ResolveDatabasePath(baseDir, raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", fmt.Errorf("%w: empty path", ErrDatabasePath)
	}
	if strings.Contains(raw, "://") {
		return "", fmt.Errorf("%w: URLs are not supported", ErrDatabasePath)
	}
	if runtime.GOOS == "windows" && strings.HasPrefix(raw, `\\`) {
		return "", fmt.Errorf("%w: network paths are not supported", ErrDatabasePath)
	}
	if !filepath.IsAbs(raw) {
		if strings.TrimSpace(baseDir) == "" {
			baseDir, _ = os.Getwd()
		}
		raw = filepath.Join(baseDir, raw)
	}
	path, err := filepath.Abs(raw)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", fmt.Errorf("%w: file does not exist", ErrDatabasePath)
		}
		return "", fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%w: not a regular file", ErrDatabasePath)
	}
	return path, nil
}

func validateDatabaseFile(path string) error {
	if strings.TrimSpace(path) == "" {
		return fmt.Errorf("%w: empty path", ErrDatabasePath)
	}
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return fmt.Errorf("%w: file does not exist", ErrDatabasePath)
		}
		return fmt.Errorf("%w: %v", ErrDatabasePath, err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%w: not a regular file", ErrDatabasePath)
	}
	return nil
}

type databaseTable struct {
	Name string
	Kind string // "table" or "view"
}

func databaseTablesFromCSV(parsed DatabaseCSVResult) []databaseTable {
	tables := make([]databaseTable, 0, len(parsed.Rows))
	for _, row := range parsed.Rows {
		if len(row) < 2 {
			continue
		}
		name := strings.TrimSpace(row[0])
		kind := strings.ToLower(strings.TrimSpace(row[1]))
		if name == "" || (kind != "table" && kind != "view") {
			continue
		}
		tables = append(tables, databaseTable{Name: name, Kind: kind})
	}
	return tables
}

type databaseQueryResult struct {
	Columns   []string
	Rows      [][]string
	Bytes     int
	Duration  time.Duration
	Truncated bool
	Missing   bool
	TimedOut  bool
	Err       error
}

type databaseLoadResult struct {
	Path            string
	Tables          []databaseTable
	Opened          bool
	SchemaTruncated bool
	Query           *databaseQueryResult
	Missing         bool
	TimedOut        bool
	Err             error
}

func runDatabaseCommand(ctx context.Context, runner databaseRunner, path, sql string) databaseExecResult {
	if runner == nil {
		runner = defaultDatabaseRunner()
	}
	child, cancel := context.WithTimeout(ctx, databaseQueryTimeout)
	defer cancel()
	result := runner.Run(child, databaseRequest{Path: path, SQL: sql})
	if child.Err() == context.DeadlineExceeded {
		result.TimedOut = true
	}
	return result
}

// loadDatabase lists tables/views and optionally runs the last read-only
// query. It is synchronous so tests can drive it with a fake runner; the UI
// calls it off the render thread.
func loadDatabase(ctx context.Context, runner databaseRunner, baseDir, rawPath, query string) databaseLoadResult {
	path, err := ResolveDatabasePath(baseDir, rawPath)
	if err != nil {
		return databaseLoadResult{Err: err}
	}
	result := databaseLoadResult{Path: path}
	schema := runDatabaseCommand(ctx, runner, path, databaseSchemaSQL)
	if schema.Missing {
		result.Missing = true
		result.Err = ErrDatabaseSQLiteMissing
		return result
	}
	if schema.TimedOut {
		result.TimedOut = true
		result.Err = ErrDatabaseTimeout
		return result
	}
	if schema.Err != nil {
		result.Err = databaseCommandError(schema)
		return result
	}
	parsed := ParseDatabaseCSV(schema.Stdout, databaseMaxSchemaRows)
	result.SchemaTruncated = parsed.Truncated || schema.Truncated
	result.Tables = databaseTablesFromCSV(parsed)
	result.Opened = true
	if strings.TrimSpace(query) != "" {
		outcome := runDatabaseQuery(ctx, runner, path, query)
		result.Query = &outcome
	}
	return result
}

func runDatabaseQuery(ctx context.Context, runner databaseRunner, path, query string) databaseQueryResult {
	if err := ValidateDatabaseQuery(query); err != nil {
		return databaseQueryResult{Err: err}
	}
	if err := validateDatabaseFile(path); err != nil {
		return databaseQueryResult{Err: err}
	}
	start := time.Now()
	exec := runDatabaseCommand(ctx, runner, path, query)
	outcome := databaseQueryResult{
		Bytes:    len(exec.Stdout),
		Duration: time.Since(start),
		Missing:  exec.Missing,
		TimedOut: exec.TimedOut,
	}
	if exec.Missing {
		outcome.Missing = true
		outcome.Err = ErrDatabaseSQLiteMissing
		return outcome
	}
	if exec.TimedOut {
		outcome.Err = ErrDatabaseTimeout
		return outcome
	}
	if exec.Err != nil {
		outcome.Err = databaseCommandError(exec)
		return outcome
	}
	parsed := ParseDatabaseCSV(exec.Stdout, databaseMaxRows)
	outcome.Columns = parsed.Columns
	outcome.Rows = parsed.Rows
	outcome.Truncated = parsed.Truncated || exec.Truncated
	return outcome
}

func databaseTableQuery(name string) string {
	return fmt.Sprintf("SELECT * FROM %s LIMIT %d;", databaseQuoteIdentifier(name), databasePreviewRows)
}

func databaseQuoteIdentifier(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
