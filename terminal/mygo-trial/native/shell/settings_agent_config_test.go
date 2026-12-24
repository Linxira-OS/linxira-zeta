// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
)

func stubHome(dir string) func() (string, error) {
	return func() (string, error) { return dir, nil }
}

func stubEnv(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestResolveAgentConfigPaths(t *testing.T) {
	home := t.TempDir()

	paths, err := resolveAgentConfigPaths(stubEnv(nil), stubHome(home))
	if err != nil {
		t.Fatalf("resolve default: %v", err)
	}
	wantDir := filepath.Join(home, ".zeta", "agent")
	if paths.Dir != wantDir {
		t.Fatalf("default dir = %q, want %q", paths.Dir, wantDir)
	}
	if paths.Models != filepath.Join(wantDir, "models.yml") || paths.Env != filepath.Join(wantDir, ".env") {
		t.Fatalf("default files = %q %q", paths.Models, paths.Env)
	}

	custom := filepath.Join(home, "custom-agent")
	paths, err = resolveAgentConfigPaths(stubEnv(map[string]string{agentDirEnvKey: custom}), stubHome(home))
	if err != nil {
		t.Fatalf("resolve override: %v", err)
	}
	if paths.Dir != custom || paths.Env != filepath.Join(custom, ".env") {
		t.Fatalf("override paths = %+v", paths)
	}

	paths, err = resolveAgentConfigPaths(stubEnv(map[string]string{agentDirEnvKey: "~/dev/agent"}), stubHome(home))
	if err != nil {
		t.Fatalf("resolve tilde: %v", err)
	}
	if want := filepath.Join(home, "dev", "agent"); paths.Dir != want {
		t.Fatalf("tilde dir = %q, want %q", paths.Dir, want)
	}

	if _, err := resolveAgentConfigPaths(stubEnv(nil), nil); err == nil {
		t.Fatal("missing home directory must be an error")
	}
}

// testEnvValue is the probe value stored in .env fixtures. It is unique so a
// test can assert it never reaches rendered text.
const testEnvValue = "probe-value-7f2a"

func TestParseEnvFileMasksValuesAndPreservesBytes(t *testing.T) {
	data := "# comment\nexport OPENAI_API_KEY='probe-one'\nPLAIN=beta # trailing\nEMPTY=\r\nSPACED=\"two words\"\n"
	env := parseEnvFile(data)
	if len(env.Entries) != 4 {
		t.Fatalf("entries = %d, want 4", len(env.Entries))
	}
	byKey := make(map[string]*envEntry, len(env.Entries))
	for _, entry := range env.Entries {
		byKey[entry.Key] = entry
	}
	if got := byKey["OPENAI_API_KEY"]; got == nil || got.Value != "probe-one" || !got.Set {
		t.Fatalf("quoted entry = %+v", got)
	}
	if got := byKey["PLAIN"]; got == nil || got.Value != "beta" {
		t.Fatalf("inline comment entry = %+v", got)
	}
	if got := byKey["EMPTY"]; got == nil || got.Set || got.Value != "" {
		t.Fatalf("empty entry = %+v", got)
	}
	if got := byKey["SPACED"]; got == nil || got.Value != "two words" {
		t.Fatalf("spaced entry = %+v", got)
	}

	// No edits: the file comes back byte-for-byte, CRLF line ending included.
	if out := env.Render(nil); out != data {
		t.Fatalf("render without edits changed the file:\n%q\n%q", out, data)
	}
}

func TestEnvRowsNeverExposeValues(t *testing.T) {
	env := parseEnvFile("OPENAI_API_KEY=" + testEnvValue + "\nEMPTY=\n")
	st := newSettingsState()
	st.agentLoaded = true
	st.agentTab.Set(agentConfigTabEnv)
	st.env = env
	st.agentRows = agentEnvRows(env)
	st.envExists = true

	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() { app.renderAgentConfigFiles(st) }, 1000, 700)
	defer tt.Close()
	for _, text := range tt.Texts() {
		if strings.Contains(text, testEnvValue) {
			t.Fatalf("rendered row leaked the value: %q", text)
		}
	}
	if !tt.HasText("OPENAI_API_KEY=" + envValueMask) {
		t.Fatalf("masked row missing; texts=%v", tt.Texts())
	}
	if !tt.HasText("EMPTY=") {
		t.Fatalf("empty key should show as EMPTY=; texts=%v", tt.Texts())
	}
	if got := st.envEdits(); len(got) != 0 {
		t.Fatalf("untouched rows produced edits: %+v", got)
	}
}

func TestEnvExplicitReplaceKeepsOtherValues(t *testing.T) {
	original := "OPENAI_API_KEY=" + testEnvValue + "\nKEEP=untouched\n"
	env := parseEnvFile(original)
	out := env.Render([]agentEnvEdit{{Key: "OPENAI_API_KEY", Value: "probe-two"}})
	want := "OPENAI_API_KEY=probe-two\nKEEP=untouched\n"
	if out != want {
		t.Fatalf("render = %q, want %q", out, want)
	}

	// A new key is appended, and a value with spaces is quoted so the file
	// still parses back to it.
	out = env.Render([]agentEnvEdit{{Key: "GATEWAY", Value: "two words", New: true}})
	if !strings.HasSuffix(out, "GATEWAY=\"two words\"\n") {
		t.Fatalf("appended key = %q", out)
	}
	if !strings.HasPrefix(out, original) {
		t.Fatalf("untouched lines changed: %q", out)
	}
	reparsed := parseEnvFile(out)
	last := reparsed.Entries[len(reparsed.Entries)-1]
	if last.Key != "GATEWAY" || last.Value != "two words" {
		t.Fatalf("reparsed entry = %+v", last)
	}

	// A value with quotes, backslashes and a newline survives Render/parse.
	tricky := "line \"one\"\ttab\\slash\ntwo"
	roundTrip := parseEnvFile(parseEnvFile("X=v\n").Render([]agentEnvEdit{{Key: "X", Value: tricky}}))
	if len(roundTrip.Entries) != 1 || roundTrip.Entries[0].Value != tricky {
		t.Fatalf("tricky value round-trip = %+v, want %q", roundTrip.Entries, tricky)
	}

	// Replacing one line of a multi-line quoted value drops the whole block.
	multi := parseEnvFile("CERT=\"line one\nline two\"\nOTHER=x\n")
	replaced := multi.Render([]agentEnvEdit{{Key: "CERT", Value: "short"}})
	if replaced != "CERT=short\nOTHER=x\n" {
		t.Fatalf("multi-line replace = %q", replaced)
	}
}

func TestAgentConfigSaveRoundTripAndAtomicWrite(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "nested", "agent")
	t.Setenv(agentDirEnvKey, dir)

	st := newSettingsState()
	models := "models:\n  - id: custom\n    provider: local\n"
	envText := "OPENAI_API_KEY=" + testEnvValue + "\nEMPTY=\n"
	st.modelsText.Set(models)
	st.env = parseEnvFile(envText)
	st.agentRows = agentEnvRows(st.env)

	app := NewApp(nil)
	defer app.Close()
	app.saveAgentConfigFiles(st)
	if st.agentErr != "" {
		t.Fatalf("save failed: %s", st.agentErr)
	}

	got, err := os.ReadFile(filepath.Join(dir, "models.yml"))
	if err != nil {
		t.Fatalf("read models.yml: %v", err)
	}
	if string(got) != models {
		t.Fatalf("models.yml = %q, want %q", got, models)
	}
	envBytes, err := os.ReadFile(filepath.Join(dir, ".env"))
	if err != nil {
		t.Fatalf("read .env: %v", err)
	}
	if string(envBytes) != envText {
		t.Fatalf(".env = %q, want %q", envBytes, envText)
	}
	// The temporary file is renamed into place, not left behind.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	if len(names) != 2 || names[0] != ".env" || names[1] != "models.yml" {
		t.Fatalf("directory after atomic save = %v, want [.env models.yml]", names)
	}
	if st.modelsDirty.Peek() || st.envDirty.Peek() {
		t.Fatal("state stayed dirty after a successful save")
	}
	if st.agentNotice == "" {
		t.Fatal("successful save did not report a notice")
	}

	// Reload reads the same two files back through the load path.
	reloaded := newSettingsState()
	app.loadAgentConfigFiles(reloaded)
	if reloaded.agentErr != "" {
		t.Fatalf("reload error: %s", reloaded.agentErr)
	}
	if reloaded.modelsText.Peek() != models {
		t.Fatalf("reloaded models.yml = %q, want %q", reloaded.modelsText.Peek(), models)
	}
	if len(reloaded.agentRows) != 2 || !reloaded.agentRows[0].entry.Set {
		t.Fatalf("reloaded .env rows = %d", len(reloaded.agentRows))
	}
	if reloaded.agentRows[0].entry.Value != testEnvValue {
		t.Fatal("reloaded .env lost the stored value")
	}
	if reloaded.agentRows[1].entry.Set {
		t.Fatal("reloaded EMPTY key should stay empty")
	}
}

func TestAgentConfigSaveFailureNamesTheFile(t *testing.T) {
	dir := t.TempDir()
	modelsPath := filepath.Join(dir, "models.yml")
	if err := os.WriteFile(modelsPath, []byte("old: true\n"), 0o600); err != nil {
		t.Fatalf("seed models.yml: %v", err)
	}
	// A directory where .env belongs makes the second write fail.
	if err := os.Mkdir(filepath.Join(dir, ".env"), 0o700); err != nil {
		t.Fatalf("seed .env directory: %v", err)
	}
	t.Setenv(agentDirEnvKey, dir)

	st := newSettingsState()
	envText := "PROBE=" + testEnvValue + "\n"
	st.modelsText.Set("new: true\n")
	st.env = parseEnvFile(envText)
	st.agentRows = agentEnvRows(st.env)

	app := NewApp(nil)
	defer app.Close()
	app.saveAgentConfigFiles(st)
	if st.agentErr == "" {
		t.Fatal("saving over a directory must report an error")
	}
	if !strings.Contains(st.agentErr, filepath.Join(dir, ".env")) {
		t.Fatalf("error does not name the file: %q", st.agentErr)
	}
	if strings.Contains(st.agentErr, testEnvValue) {
		t.Fatalf("error leaked a value: %q", st.agentErr)
	}
	// No temporary files survive a failed write.
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir: %v", err)
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		names = append(names, entry.Name())
	}
	if len(names) != 2 {
		t.Fatalf("failed save left files behind: %v", names)
	}
}

// TestAgentConfigSaveReplacesOneValueOnly proves the masked-untouched rule:
// only the explicitly replaced key's line changes, byte for byte.
func TestAgentConfigSaveReplacesOneValueOnly(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(agentDirEnvKey, dir)
	original := "# provider keys\nexport KEEP_KEY='" + testEnvValue + "'\nCHANGE_KEY=" + testEnvValue + "\nEMPTY_KEY=\n"
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(original), 0o600); err != nil {
		t.Fatalf("seed .env: %v", err)
	}

	app := NewApp(nil)
	defer app.Close()
	st := newSettingsState()
	st.modelsText.Set("")
	app.loadAgentConfigFiles(st)
	if st.agentErr != "" {
		t.Fatalf("load error: %s", st.agentErr)
	}

	var target *agentEnvRow
	for _, row := range st.agentRows {
		if row.entry != nil && row.entry.Key == "CHANGE_KEY" {
			target = row
		}
	}
	if target == nil {
		t.Fatal("CHANGE_KEY row missing")
	}
	target.replacing = true
	target.value.Set("probe-replaced")
	app.saveAgentConfigFiles(st)
	if st.agentErr != "" {
		t.Fatalf("save failed: %s", st.agentErr)
	}

	got, err := os.ReadFile(filepath.Join(dir, ".env"))
	if err != nil {
		t.Fatalf("read .env: %v", err)
	}
	want := "# provider keys\nexport KEEP_KEY='" + testEnvValue + "'\nCHANGE_KEY=probe-replaced\nEMPTY_KEY=\n"
	if string(got) != want {
		t.Fatalf(".env after replace = %q, want %q", got, want)
	}
	if st.envExists == false || !st.agentRows[0].entry.Set {
		t.Fatal("reloaded state lost stored values")
	}
}

func TestAgentConfigMissingFilesShowEmptyState(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "agent")
	t.Setenv(agentDirEnvKey, dir)

	app := NewApp(nil)
	defer app.Close()
	st := newSettingsState()
	app.loadAgentConfigFiles(st)
	if st.agentErr != "" {
		t.Fatalf("load error: %s", st.agentErr)
	}
	if st.modelsText.Peek() != "" || st.modelsExists || st.envExists {
		t.Fatalf("missing files loaded as present: %q %v %v", st.modelsText.Peek(), st.modelsExists, st.envExists)
	}
	if len(st.agentRows) != 0 {
		t.Fatalf("missing .env produced rows: %d", len(st.agentRows))
	}

	tt := ui.NewTester(func() { app.renderAgentConfigFiles(st) }, 1000, 700)
	defer tt.Close()
	if !tt.HasText("This file does not exist yet; saving creates it.") {
		t.Fatalf("missing-file notice absent; texts=%v", tt.Texts())
	}
}

func TestAgentConfigReadFailureReportsError(t *testing.T) {
	dir := t.TempDir()
	// A directory where models.yml belongs makes the read fail for a reason
	// other than absence.
	if err := os.Mkdir(filepath.Join(dir, "models.yml"), 0o700); err != nil {
		t.Fatalf("seed blocker: %v", err)
	}
	t.Setenv(agentDirEnvKey, dir)

	app := NewApp(nil)
	defer app.Close()
	st := newSettingsState()
	app.loadAgentConfigFiles(st)
	if st.agentErr == "" {
		t.Fatal("reading through a regular file must report an error")
	}
	if !strings.Contains(st.agentErr, "Could not read the model configuration") {
		t.Fatalf("error = %q", st.agentErr)
	}
	if st.env != nil {
		t.Fatal("a failed load must not look like a loaded file")
	}
	app.saveAgentConfigFiles(st)
	if data, err := os.ReadFile(filepath.Join(dir, "models.yml")); err == nil {
		t.Fatalf("saving after a failed load overwrote files: %q", data)
	}
}

func TestAgentEnvEditCollectionIsExplicit(t *testing.T) {
	env := parseEnvFile("A=one\nB=\n")
	st := newSettingsState()
	st.agentLoaded = true
	st.env = env
	st.agentRows = agentEnvRows(env)

	if edits := st.envEdits(); len(edits) != 0 {
		t.Fatalf("untouched file produced edits: %+v", edits)
	}

	// Typing into the empty B writes the new value for that key.
	st.agentRows[1].value.Set("two")
	edits := st.envEdits()
	if len(edits) != 1 || edits[0].Key != "B" || edits[0].Value != "two" || edits[0].New {
		t.Fatalf("edits = %+v", edits)
	}

	// Replacing A requires the explicit replace action.
	st.agentRows[0].value.Set("overwritten")
	if edits := st.envEdits(); len(edits) != 1 {
		t.Fatalf("hidden value was edited without Replace: %+v", edits)
	}
	st.agentRows[0].replacing = true
	st.agentRows[0].value.Set("")
	if edits := st.envEdits(); len(edits) != 1 {
		t.Fatalf("opening Replace alone must not count as an edit: %+v", edits)
	}
	st.agentRows[0].value.Set("overwritten")
	if edits := st.envEdits(); len(edits) != 2 {
		t.Fatalf("edits after replace = %+v", edits)
	}
	if rendered := env.Render(st.envEdits()); rendered != "A=overwritten\nB=two\n" {
		t.Fatalf("rendered = %q", rendered)
	}

	// A key typed into the add form is part of the draft.
	st.newEnvKey.Set("NEW_KEY")
	st.newEnvValue.Set("fresh")
	rendered := env.Render(st.envEdits())
	if !strings.Contains(rendered, "NEW_KEY=fresh\n") {
		t.Fatalf("pending add form missing from save: %q", rendered)
	}
}
