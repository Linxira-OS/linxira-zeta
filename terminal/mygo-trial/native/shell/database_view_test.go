// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestValidateDatabaseQueryAllowsOnlyReadOnlyStatements(t *testing.T) {
	allowed := []string{
		"SELECT * FROM users",
		"select 1;",
		"/* leading comment */ SELECT 1",
		"-- leading comment\nSELECT 1",
		"SELECT 'a;b' AS value",
		"SELECT 1; -- trailing comment",
		"SELECT 1;;",
		"PRAGMA table_info(users)",
		"PRAGMA main.table_info(users);",
		"PRAGMA user_version",
		"PRAGMA journal_mode",
		"PRAGMA foreign_key_list(orders)",
		"PRAGMA integrity_check",
		"EXPLAIN SELECT * FROM users",
		"EXPLAIN QUERY PLAN SELECT * FROM users",
		"WITH x AS (SELECT 1) SELECT * FROM x",
		"WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM n WHERE x < 3) SELECT x FROM n",
		"EXPLAIN WITH x AS (SELECT 1) SELECT * FROM x",
	}
	for _, query := range allowed {
		if err := ValidateDatabaseQuery(query); err != nil {
			t.Errorf("ValidateDatabaseQuery(%q) = %v, want allowed", query, err)
		}
	}

	rejected := []string{
		"",
		"   ",
		"INSERT INTO users VALUES (1)",
		"UPDATE users SET name = 'x'",
		"DELETE FROM users",
		"CREATE TABLE t (a)",
		"DROP TABLE users",
		"ALTER TABLE users ADD COLUMN b",
		"ATTACH DATABASE 'other.db' AS other",
		"SELECT 1; SELECT 2",
		"SELECT 1; DROP TABLE users",
		"PRAGMA journal_mode=WAL",
		"PRAGMA user_version = 3",
		"PRAGMA journal_mode(WAL)",
		"PRAGMA table_info(users); SELECT 1",
		"PRAGMA writable_schema=ON",
		"PRAGMA optimize",
		"PRAGMA temp_store_directory='/tmp'",
		"PRAGMA nonexistent_readonly",
		"EXPLAIN INSERT INTO users VALUES (1)",
		"EXPLAIN QUERY PLAN DELETE FROM users",
		"SELECT readfile('/etc/passwd')",
		"SELECT writefile('/tmp/x', 'y')",
		"SELECT load_extension('evil')",
		"SELECT \"readfile\"('/etc/passwd')",
		"SELECT [writefile]('/tmp/x', 'y')",
		"SELECT `load_extension`('evil')",
		"SELECT 1\n.shell calc",
		"WITH x AS (SELECT 1) DELETE FROM users",
		"WITH x AS (SELECT 1) INSERT INTO users VALUES (1)",
		"SELECT 1\x00",
	}
	for _, query := range rejected {
		err := ValidateDatabaseQuery(query)
		if err == nil {
			t.Errorf("ValidateDatabaseQuery(%q) allowed a writable/unsupported statement", query)
			continue
		}
		if !errors.Is(err, ErrDatabaseQueryRejected) {
			t.Errorf("ValidateDatabaseQuery(%q) error = %v, want ErrDatabaseQueryRejected", query, err)
		}
	}
}

func TestParseDatabaseCSVQuotedFieldsAndBounds(t *testing.T) {
	data := []byte("name,note\r\n\"a, b\",\"line1\nline2\"\r\nc,\"say \"\"hi\"\"\"\r\n")
	result := ParseDatabaseCSV(data, 10)
	if !reflect.DeepEqual(result.Columns, []string{"name", "note"}) {
		t.Fatalf("columns = %#v", result.Columns)
	}
	wantRows := [][]string{
		{"a, b", "line1\nline2"},
		{"c", `say "hi"`},
	}
	if !reflect.DeepEqual(result.Rows, wantRows) {
		t.Fatalf("rows = %#v, want %#v", result.Rows, wantRows)
	}
	if result.Truncated {
		t.Fatal("complete CSV marked truncated")
	}

	limited := ParseDatabaseCSV(data, 1)
	if len(limited.Rows) != 1 || !limited.Truncated {
		t.Fatalf("row limit = %d rows, truncated=%v", len(limited.Rows), limited.Truncated)
	}

	windowsData := []byte("name,note\r\r\n\"a, b\",\"line1\r\nline2\"\r\r\n")
	if got := ParseDatabaseCSV(windowsData, 10); len(got.Rows) != 1 || got.Rows[0][1] != "line1\nline2" {
		t.Fatalf("Windows text-mode CSV = %#v", got.Rows)
	}

	malformed := ParseDatabaseCSV([]byte("a,b\n1,2\n3,\"unfinished"), 10)
	if !reflect.DeepEqual(malformed.Columns, []string{"a", "b"}) {
		t.Fatalf("malformed columns = %#v", malformed.Columns)
	}
	if len(malformed.Rows) != 1 || !malformed.Truncated {
		t.Fatalf("malformed tail = %#v truncated=%v", malformed.Rows, malformed.Truncated)
	}

	var header, row strings.Builder
	for i := range databaseMaxColumns + 5 {
		if i > 0 {
			header.WriteByte(',')
			row.WriteByte(',')
		}
		fmt.Fprintf(&header, "c%d", i)
		fmt.Fprintf(&row, "v%d", i)
	}
	header.WriteByte('\n')
	row.WriteByte('\n')
	wide := ParseDatabaseCSV([]byte(header.String()+row.String()), 10)
	if len(wide.Columns) != databaseMaxColumns || len(wide.Rows) != 1 || len(wide.Rows[0]) != databaseMaxColumns {
		t.Fatalf("column bound = %d columns, row %d", len(wide.Columns), len(wide.Rows[0]))
	}
	if !wide.Truncated {
		t.Fatal("wide CSV not marked truncated")
	}
}

func TestResolveDatabasePathRejectsNonRegularFiles(t *testing.T) {
	dir := t.TempDir()
	if _, err := ResolveDatabasePath(dir, "."); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("directory error = %v, want ErrDatabasePath", err)
	}
	if _, err := ResolveDatabasePath(dir, "missing.db"); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("missing error = %v, want ErrDatabasePath", err)
	}
	if _, err := ResolveDatabasePath(dir, "https://example.com/app.db"); !errors.Is(err, ErrDatabasePath) {
		t.Fatalf("URL error = %v, want ErrDatabasePath", err)
	}
	if runtime.GOOS == "windows" {
		if _, err := ResolveDatabasePath(dir, `\\server\share\app.db`); !errors.Is(err, ErrDatabasePath) {
			t.Fatalf("UNC error = %v, want ErrDatabasePath", err)
		}
	}
	file := filepath.Join(dir, "app.db")
	if err := os.WriteFile(file, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveDatabasePath(dir, "app.db")
	if err != nil {
		t.Fatalf("relative regular file: %v", err)
	}
	absolute, _ := filepath.Abs(file)
	if resolved != absolute {
		t.Fatalf("resolved = %q, want %q", resolved, absolute)
	}
}

type fakeDatabaseRunner struct {
	mu   sync.Mutex
	runs func(databaseRequest) databaseExecResult
	log  []databaseRequest
}

func (f *fakeDatabaseRunner) Run(_ context.Context, req databaseRequest) databaseExecResult {
	f.mu.Lock()
	f.log = append(f.log, req)
	f.mu.Unlock()
	if f.runs != nil {
		return f.runs(req)
	}
	return databaseExecResult{}
}

func (f *fakeDatabaseRunner) calls() []databaseRequest {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]databaseRequest(nil), f.log...)
}

func TestLoadDatabaseUsesFixedRunnerAndParsesSchemaAndQuery(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "app.db")
	if err := os.WriteFile(file, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}
	runner := &fakeDatabaseRunner{runs: func(req databaseRequest) databaseExecResult {
		switch {
		case strings.Contains(req.SQL, "sqlite_master"):
			return databaseExecResult{Stdout: []byte("name,type\nusers,table\nactive_users,view\n")}
		default:
			return databaseExecResult{Stdout: []byte("id,name\n1,Ada\n2,\"Grace, Hopper\"\n")}
		}
	}}
	result := loadDatabase(context.Background(), runner, dir, "app.db", "SELECT id, name FROM users;")
	if result.Missing || !result.Opened || result.Err != nil {
		t.Fatalf("load result = %+v", result)
	}
	wantTables := []databaseTable{{Name: "users", Kind: "table"}, {Name: "active_users", Kind: "view"}}
	if !reflect.DeepEqual(result.Tables, wantTables) {
		t.Fatalf("tables = %#v", result.Tables)
	}
	if result.Query == nil || result.Query.Err != nil {
		t.Fatalf("query = %+v", result.Query)
	}
	if !reflect.DeepEqual(result.Query.Columns, []string{"id", "name"}) {
		t.Fatalf("query columns = %#v", result.Query.Columns)
	}
	if len(result.Query.Rows) != 2 || result.Query.Rows[1][1] != "Grace, Hopper" {
		t.Fatalf("query rows = %#v", result.Query.Rows)
	}
	calls := runner.calls()
	if len(calls) != 2 {
		t.Fatalf("runner calls = %d, want 2", len(calls))
	}
	if calls[0].SQL != databaseSchemaSQL || calls[1].SQL != "SELECT id, name FROM users;" {
		t.Fatalf("runner SQL = %#v", []string{calls[0].SQL, calls[1].SQL})
	}
	if calls[0].Path != result.Path || calls[1].Path != result.Path {
		t.Fatalf("runner paths = %#v, want %q", calls, result.Path)
	}
}

func TestLoadDatabaseMissingRuntimeAndFailures(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "app.db")
	if err := os.WriteFile(file, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}

	missing := loadDatabase(context.Background(), &fakeDatabaseRunner{runs: func(databaseRequest) databaseExecResult {
		return databaseExecResult{Missing: true}
	}}, dir, "app.db", "SELECT 1")
	if !missing.Missing || missing.Opened || !errors.Is(missing.Err, ErrDatabaseSQLiteMissing) {
		t.Fatalf("missing result = %+v", missing)
	}

	broken := &fakeDatabaseRunner{runs: func(databaseRequest) databaseExecResult {
		return databaseExecResult{Stderr: []byte("file is not a database"), Err: errors.New("exit status 1")}
	}}
	failed := loadDatabase(context.Background(), broken, dir, "app.db", "SELECT 1")
	if failed.Err == nil || !strings.Contains(failed.Err.Error(), "file is not a database") {
		t.Fatalf("schema failure = %+v", failed)
	}
	if failed.Opened {
		t.Fatal("failed open marked opened")
	}

	// A rejected query must stop after the schema call.
	queryOnly := &fakeDatabaseRunner{runs: func(req databaseRequest) databaseExecResult {
		return databaseExecResult{Stdout: []byte("name,type\nusers,table\n")}
	}}
	rejected := loadDatabase(context.Background(), queryOnly, dir, "app.db", "DELETE FROM users")
	if rejected.Query == nil || !errors.Is(rejected.Query.Err, ErrDatabaseQueryRejected) {
		t.Fatalf("rejected query = %+v", rejected.Query)
	}
	if calls := queryOnly.calls(); len(calls) != 1 {
		t.Fatalf("rejected query ran %d commands, want 1 schema call", len(calls))
	}

	timeout := loadDatabase(context.Background(), &fakeDatabaseRunner{runs: func(req databaseRequest) databaseExecResult {
		if strings.Contains(req.SQL, "sqlite_master") {
			return databaseExecResult{Stdout: []byte("name,type\nusers,table\n")}
		}
		return databaseExecResult{TimedOut: true}
	}}, dir, "app.db", "SELECT * FROM users")
	if timeout.Query == nil || !timeout.Query.TimedOut || !errors.Is(timeout.Query.Err, ErrDatabaseTimeout) {
		t.Fatalf("timeout query = %+v", timeout.Query)
	}

	if result := loadDatabase(context.Background(), queryOnly, dir, ".", "SELECT 1"); !errors.Is(result.Err, ErrDatabasePath) {
		t.Fatalf("directory path error = %v", result.Err)
	}
	if calls := queryOnly.calls(); len(calls) != 1 {
		t.Fatalf("path rejection ran the runner: %d calls", len(calls))
	}
}

func TestDatabaseLimitBufferBoundsOutput(t *testing.T) {
	canceled := false
	buffer := newDatabaseLimitBuffer(4, func() { canceled = true })
	n, err := buffer.Write([]byte("abcdef"))
	if err != nil || n != 6 {
		t.Fatalf("Write = %d, %v", n, err)
	}
	if got := string(buffer.Bytes()); got != "abcd" {
		t.Fatalf("buffer = %q, want %q", got, "abcd")
	}
	if !buffer.Truncated() || !canceled {
		t.Fatalf("truncated=%v canceled=%v", buffer.Truncated(), canceled)
	}

	quietCanceled := false
	quiet := newDatabaseLimitBuffer(4, func() { quietCanceled = true })
	_, _ = quiet.Write([]byte("abcdef"))
	if !quiet.Truncated() || !quietCanceled {
		t.Fatalf("quiet buffer truncated=%v canceled=%v", quiet.Truncated(), quietCanceled)
	}
}

func TestDatabaseSQLiteArgsAreFixedAndDoNotContainSQL(t *testing.T) {
	path := filepath.Join(t.TempDir(), "app.db")
	args := databaseSQLiteArgs(path)
	want := []string{"-readonly", "-batch", "-noinit", "-header", "-csv", path}
	if !reflect.DeepEqual(args, want) {
		t.Fatalf("args = %#v, want %#v", args, want)
	}
	runner := databaseSQLiteRunner{lookPath: func(string) (string, error) {
		return "", errors.New("not installed")
	}}
	result := runner.Run(context.Background(), databaseRequest{Path: path, SQL: "SELECT 1"})
	if !result.Missing {
		t.Fatalf("missing sqlite3 result = %+v", result)
	}
}

func TestDatabaseSQLiteRunnerReadsRealCSV(t *testing.T) {
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("sqlite3 is not installed")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "real.db")
	setup := exec.Command("sqlite3", "-noinit", path, "CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO users(name) VALUES ('Ada'), ('Grace, Hopper');")
	hideDatabaseWindow(setup)
	if err := setup.Run(); err != nil {
		t.Skipf("sqlite3 could not create the test database: %v", err)
	}
	result := loadDatabase(context.Background(), defaultDatabaseRunner(), dir, "real.db", "SELECT id, name FROM users ORDER BY id;")
	if result.Missing || result.Err != nil || result.Query == nil || result.Query.Err != nil {
		t.Fatalf("real sqlite3 load = %+v", result)
	}
	if len(result.Query.Rows) != 2 || result.Query.Rows[0][1] != "Ada" || result.Query.Rows[1][1] != "Grace, Hopper" {
		t.Fatalf("real sqlite3 rows = %#v", result.Query.Rows)
	}
	if len(result.Tables) != 1 || result.Tables[0].Name != "users" {
		t.Fatalf("real sqlite3 tables = %#v", result.Tables)
	}
	write := runDatabaseCommand(context.Background(), defaultDatabaseRunner(), path, "DELETE FROM users;")
	if write.Err == nil {
		t.Fatal("read-only sqlite3 connection accepted a DELETE")
	}
}

func TestDatabaseMetaHelpers(t *testing.T) {
	meta := DatabaseMeta("/tmp/app.db", "SELECT 1;")
	if meta["view"] != DatabaseViewName || meta[DatabaseMetaFileKey] != "/tmp/app.db" || meta[DatabaseMetaQueryKey] != "SELECT 1;" {
		t.Fatalf("meta = %#v", meta)
	}
	empty := DatabaseMeta("", "")
	if _, ok := empty[DatabaseMetaFileKey]; ok {
		t.Fatalf("empty meta stored a file: %#v", empty)
	}
	if _, ok := empty[DatabaseMetaQueryKey]; ok {
		t.Fatalf("empty meta stored a query: %#v", empty)
	}
	block := &wavesrv.Block{Meta: meta}
	file, query := DatabaseMetaFromBlock(block)
	if file != "/tmp/app.db" || query != "SELECT 1;" {
		t.Fatalf("block meta = %q, %q", file, query)
	}
	if file, query := DatabaseMetaFromBlock(nil); file != "" || query != "" {
		t.Fatalf("nil block meta = %q, %q", file, query)
	}
}

func TestDatabaseViewRendersReadOnlyResultsAndLocalizes(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	dir := t.TempDir()
	file := filepath.Join(dir, "app.db")
	if err := os.WriteFile(file, []byte("sqlite"), 0o644); err != nil {
		t.Fatal(err)
	}
	app.Snapshot.Set(testSnapshot(DatabaseViewName, map[string]any{
		DatabaseMetaFileKey:  file,
		DatabaseMetaQueryKey: "SELECT id, name FROM users;",
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	state := app.databaseState("block-1")
	state.mu.Lock()
	state.started = true
	state.mu.Unlock()
	state.openedSig.Set(true)
	state.tablesSig.Set([]databaseTable{{Name: "users", Kind: "table"}, {Name: "active_users", Kind: "view"}})
	state.columnsSig.Set([]string{"id", "name"})
	state.rowsSig.Set([]databaseRow{{Index: 1, Cells: []string{"1", "Ada"}}})
	state.statusSig.Set(databaseResultMeta{
		HasResult: true, Rows: 1, Bytes: 24, Duration: 12 * time.Millisecond,
		TableCount: 1, ViewCount: 1,
	})

	view := func() {
		snap := app.Snapshot.Peek()
		app.RenderDatabaseBlock(snap, snap.Blocks["block-1"])
	}
	tester := ui.NewTester(view, 1200, 800)
	tester.Frame()
	for _, want := range []string{"Database", "Read-only", "Tables & views", "users", "active_users", "Ada"} {
		if !tester.HasText(want) {
			t.Errorf("English database view missing %q; texts=%v", want, tester.Texts())
		}
	}
	if i18n.T("en", i18n.DatabaseNoFileHint) == "" {
		t.Fatal("English database hint missing")
	}

	tester.Close()

	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	zhTester := ui.NewTester(view, 1200, 800)
	defer zhTester.Close()
	zhTester.Frame()
	for _, want := range []string{"数据库", "只读", "表与视图", "users", "Ada"} {
		if !zhTester.HasText(want) {
			t.Errorf("Chinese database view missing %q; texts=%v", want, zhTester.Texts())
		}
	}
}

func TestDatabaseViewShowsMissingSQLiteHint(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.Snapshot.Set(testSnapshot(DatabaseViewName, map[string]any{
		DatabaseMetaFileKey: "/tmp/app.db",
	}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	state := app.databaseState("block-1")
	state.mu.Lock()
	state.started = true
	state.mu.Unlock()
	state.errSig.Set(databaseErrorState{Kind: databaseErrorMissing})

	view := func() {
		snap := app.Snapshot.Peek()
		app.RenderDatabaseBlock(snap, snap.Blocks["block-1"])
	}
	tester := ui.NewTester(view, 1000, 700)
	defer tester.Close()
	tester.Frame()
	for _, want := range []string{"sqlite3 is not available", "Install SQLite 3"} {
		if !tester.HasText(want) {
			t.Errorf("missing sqlite3 state missing %q; texts=%v", want, tester.Texts())
		}
	}
}
