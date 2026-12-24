// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// The settings sheet edits the two user-level model configuration files that
// Zeta Code itself reads: models.yml (plain YAML, kept as typed) and .env
// (provider keys, shown by name only).
const (
	agentDirEnvKey  = "ZETA_CODING_AGENT_DIR"
	agentModelsName = "models.yml"
	agentEnvName    = ".env"

	agentConfigTabModels = "models"
	agentConfigTabEnv    = "env"
)

// envValueMask stands in for a stored .env value. It is a fixed width so the
// mask never hints at the value's length.
const envValueMask = "••••"

// agentConfigPaths are the two configuration files and the directory holding
// them. Every write goes to a path built from Dir.
type agentConfigPaths struct {
	Dir    string
	Models string
	Env    string
}

// resolveAgentConfigPaths resolves ZETA_CODING_AGENT_DIR when it is set, else
// <home>/.zeta/agent, at call time. home() supplies $HOME/%USERPROFILE%.
func resolveAgentConfigPaths(getenv func(string) string, home func() (string, error)) (agentConfigPaths, error) {
	homeDir := ""
	if home != nil {
		if h, err := home(); err == nil {
			homeDir = strings.TrimSpace(h)
		}
	}
	dir := ""
	if getenv != nil {
		dir = strings.TrimSpace(getenv(agentDirEnvKey))
	}
	if dir == "" {
		if homeDir == "" {
			return agentConfigPaths{}, errors.New("home directory is unavailable")
		}
		dir = filepath.Join(homeDir, ".zeta", "agent")
	} else if homeDir != "" {
		dir = expandHomePath(dir, homeDir)
	}
	if abs, err := filepath.Abs(dir); err == nil {
		dir = abs
	}
	return agentConfigPaths{
		Dir:    dir,
		Models: filepath.Join(dir, agentModelsName),
		Env:    filepath.Join(dir, agentEnvName),
	}, nil
}

// expandHomePath resolves a leading "~" against home.
func expandHomePath(path, home string) string {
	switch {
	case path == "~":
		return home
	case strings.HasPrefix(path, "~/"), strings.HasPrefix(path, `~\`):
		return filepath.Join(home, path[2:])
	default:
		return path
	}
}

// readConfigFile reads a configuration file, reporting a missing file as an
// empty present-less value rather than an error.
func readConfigFile(path string) (string, bool, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", false, nil
		}
		return "", false, err
	}
	return string(data), true, nil
}

// writeConfigFileAtomic replaces path with data through a temporary file in
// the same directory, creating the directory (and any parents) when missing.
func writeConfigFileAtomic(path, data string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	discard := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if _, err := tmp.WriteString(data); err != nil {
		discard()
		return err
	}
	if err := tmp.Sync(); err != nil {
		discard()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

// envEntry is one assignment in a .env file. Value is the parsed value and is
// only ever compared, never rendered.
type envEntry struct {
	Key    string
	Value  string
	Set    bool // the value is non-empty
	Export bool // the line was written as `export KEY=...`
	Span   []*envLine
}

// envLine keeps one line of a .env file byte-for-byte, with the assignment it
// belongs to (nil for blank lines, comments and other text).
type envLine struct {
	Raw        string
	EOL        string
	Entry      *envEntry
	EntryStart bool
}

// envFile is a parsed .env file. Rendering it with no edits reproduces the
// file's bytes exactly, so untouched secrets never pass through the UI.
type envFile struct {
	EOL     string
	Lines   []envLine
	Entries []*envEntry
}

// agentEnvEdit is one explicit .env change: replace the value of Key, or
// append a new KEY=value line when New is set.
type agentEnvEdit struct {
	Key   string
	Value string
	New   bool
}

// parseEnvFile scans data into lines and assignments. Values are parsed only
// far enough to know whether a key holds something and where its line block
// ends; the lines themselves stay untouched.
func parseEnvFile(data string) *envFile {
	f := &envFile{EOL: detectEnvEOL(data)}
	f.Lines = splitEnvLines(data)
	for i := 0; i < len(f.Lines); i++ {
		key, value, openQuote, exported, ok := parseEnvLine(f.Lines[i].Raw)
		if !ok {
			continue
		}
		entry := &envEntry{Key: key, Value: value, Set: value != "", Export: exported}
		entry.Span = append(entry.Span, &f.Lines[i])
		f.Lines[i].Entry = entry
		f.Lines[i].EntryStart = true
		if openQuote != 0 {
			// A quoted value left open on this line continues on the next
			// ones; replacing the key must drop the whole block.
			entry.Set = true
			for j := i + 1; j < len(f.Lines); j++ {
				entry.Span = append(entry.Span, &f.Lines[j])
				f.Lines[j].Entry = entry
				i = j
				if envClosingQuote(f.Lines[j].Raw, openQuote) >= 0 {
					break
				}
			}
		}
		f.Entries = append(f.Entries, entry)
	}
	return f
}

func detectEnvEOL(data string) string {
	if strings.Contains(data, "\r\n") {
		return "\r\n"
	}
	return "\n"
}

// splitEnvLines splits data into lines, keeping every line's terminator so a
// rewrite of some lines leaves the others exactly as they were.
func splitEnvLines(data string) []envLine {
	var out []envLine
	for len(data) > 0 {
		idx := strings.IndexByte(data, '\n')
		if idx < 0 {
			out = append(out, envLine{Raw: strings.TrimSuffix(data, "\r")})
			break
		}
		raw, eol := data[:idx], "\n"
		if strings.HasSuffix(raw, "\r") {
			raw, eol = raw[:len(raw)-1], "\r\n"
		}
		out = append(out, envLine{Raw: raw, EOL: eol})
		data = data[idx+1:]
	}
	return out
}

// parseEnvLine reads one assignment line. openQuote is the quote character
// left open at the end of the line, 0 when the value fits on the line.
func parseEnvLine(raw string) (key, value string, openQuote byte, exported, ok bool) {
	text := strings.TrimLeft(raw, " \t")
	if text == "" || text[0] == '#' {
		return "", "", 0, false, false
	}
	if strings.HasPrefix(text, "export") {
		rest := text[len("export"):]
		if rest != "" && (rest[0] == ' ' || rest[0] == '\t') {
			text = strings.TrimLeft(rest, " \t")
			exported = true
		}
	}
	i := 0
	for i < len(text) && isEnvKeyChar(text[i]) {
		i++
	}
	if i == 0 {
		return "", "", 0, false, false
	}
	key = text[:i]
	rest := strings.TrimLeft(text[i:], " \t")
	if rest == "" || rest[0] != '=' {
		return "", "", 0, false, false
	}
	rest = strings.TrimLeft(rest[1:], " \t")
	if rest == "" {
		return key, "", 0, exported, true
	}
	switch rest[0] {
	case '\'', '"', '`':
		quote := rest[0]
		inner := rest[1:]
		if end := envClosingQuote(inner, quote); end >= 0 {
			value = inner[:end]
			if quote != '\'' {
				value = unescapeEnvValue(value)
			}
			return key, value, 0, exported, true
		}
		return key, inner, quote, exported, true
	}
	if cut := envInlineComment(rest); cut >= 0 {
		rest = rest[:cut]
	}
	return key, strings.TrimSpace(rest), 0, exported, true
}

// unescapeEnvValue resolves the backslash escapes formatEnvValue writes, so a
// quoted value survives a replace unchanged.
func unescapeEnvValue(value string) string {
	if !strings.ContainsRune(value, '\\') {
		return value
	}
	var b strings.Builder
	b.Grow(len(value))
	for i := 0; i < len(value); i++ {
		if value[i] != '\\' || i+1 >= len(value) {
			b.WriteByte(value[i])
			continue
		}
		i++
		switch value[i] {
		case 'n':
			b.WriteByte('\n')
		case 'r':
			b.WriteByte('\r')
		case 't':
			b.WriteByte('\t')
		default:
			b.WriteByte(value[i])
		}
	}
	return b.String()
}

// envInlineComment returns where an unquoted value's trailing "#" comment
// starts, or -1. A "#" only starts one after whitespace.
func envInlineComment(value string) int {
	for i := 1; i < len(value); i++ {
		if value[i] == '#' && (value[i-1] == ' ' || value[i-1] == '\t') {
			return i
		}
	}
	return -1
}

// envClosingQuote finds the closing quote of a value that opened with quote.
func envClosingQuote(text string, quote byte) int {
	for i := 0; i < len(text); {
		switch {
		case quote != '\'' && text[i] == '\\':
			i += 2 // the escaped byte cannot close the quote
		case text[i] == quote:
			return i
		default:
			i++
		}
	}
	return -1
}

func isEnvKeyChar(c byte) bool {
	switch {
	case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9':
		return true
	case c == '_', c == '.', c == '-':
		return true
	default:
		return false
	}
}

func validEnvKey(key string) bool {
	if key == "" {
		return false
	}
	for i := range len(key) {
		if !isEnvKeyChar(key[i]) {
			return false
		}
	}
	return true
}

// Render writes the file back with edits applied. Untouched lines keep their
// original bytes, and each edited key replaces its last occurrence.
func (f *envFile) Render(edits []agentEnvEdit) string {
	type replacement struct {
		key, value string
		exported   bool
		done       bool
	}
	var replacements []*replacement
	byKey := make(map[string]*replacement, len(edits))
	for _, edit := range edits {
		if edit.New {
			continue
		}
		if existing, ok := byKey[edit.Key]; ok {
			existing.value = edit.Value
			continue
		}
		r := &replacement{key: edit.Key, value: edit.Value}
		for i := range f.Lines {
			if f.Lines[i].EntryStart && f.Lines[i].Entry.Key == edit.Key {
				r.exported = f.Lines[i].Entry.Export
			}
		}
		byKey[edit.Key] = r
		replacements = append(replacements, r)
	}
	lastLine := make(map[string]int, len(byKey))
	for i := range f.Lines {
		if f.Lines[i].EntryStart {
			lastLine[f.Lines[i].Entry.Key] = i
		}
	}

	eol := f.EOL
	if eol == "" {
		eol = "\n"
	}
	var b strings.Builder
	atLineStart := true
	writeLine := func(text string) {
		b.WriteString(text)
		b.WriteString(eol)
		atLineStart = true
	}
	for i := range f.Lines {
		line := &f.Lines[i]
		if line.Entry != nil {
			if !line.EntryStart {
				continue // part of a block already written or replaced
			}
			if r, ok := byKey[line.Entry.Key]; ok && lastLine[line.Entry.Key] == i {
				writeLine(envAssignment(r.key, r.value, r.exported))
				r.done = true
				continue
			}
			for _, span := range line.Entry.Span {
				b.WriteString(span.Raw)
				b.WriteString(span.EOL)
				atLineStart = span.EOL != ""
			}
			continue
		}
		b.WriteString(line.Raw)
		b.WriteString(line.EOL)
		atLineStart = line.EOL != ""
	}
	appendLine := func(text string) {
		if !atLineStart {
			b.WriteString(eol)
		}
		writeLine(text)
	}
	for _, r := range replacements {
		if !r.done {
			appendLine(envAssignment(r.key, r.value, r.exported))
		}
	}
	for _, edit := range edits {
		if edit.New {
			appendLine(envAssignment(edit.Key, edit.Value, false))
		}
	}
	return b.String()
}

// envAssignment writes one KEY=value line, keeping an `export` prefix.
func envAssignment(key, value string, exported bool) string {
	line := key + "=" + formatEnvValue(value)
	if exported {
		return "export " + line
	}
	return line
}

// formatEnvValue writes a value so the .env grammar reads it back unchanged,
// quoting only when the value holds characters that would otherwise split it.
func formatEnvValue(value string) string {
	if value == "" || !strings.ContainsAny(value, " \t\r\n#\"'`\\") {
		return value
	}
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range value {
		switch r {
		case '\\', '"':
			b.WriteByte('\\')
			b.WriteRune(r)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\t':
			b.WriteString(`\t`)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}

// agentEnvRow is one variable in the .env tab: a parsed entry, or a variable
// added in this session (entry nil, key editable).
type agentEnvRow struct {
	entry     *envEntry
	key       *ui.Signal[string]
	value     *ui.Signal[string]
	replacing bool
}

// agentConfigTabs lists the two file tabs. File names are not translated.
var agentConfigTabs = []struct{ id, label string }{
	{agentConfigTabModels, agentModelsName},
	{agentConfigTabEnv, agentEnvName},
}

func (a *App) ensureAgentConfigFiles(st *settingsState) {
	if st == nil || st.agentLoading || st.agentLoaded {
		return
	}
	st.agentLoading = true
	go a.loadAgentConfigFiles(st)
}

// reloadAgentConfigFiles re-reads both files, discarding unsaved edits. It
// does nothing until the models tab has loaded them once.
func (a *App) reloadAgentConfigFiles(st *settingsState) {
	if st == nil || st.agentLoading || !st.agentLoaded {
		return
	}
	st.agentLoaded = false
	st.agentLoading = true
	st.agentErr = ""
	st.agentNotice = ""
	a.bumpSettingsRev()
	go a.loadAgentConfigFiles(st)
}

// loadAgentConfigFiles reads both files off the UI thread and publishes the
// result there.
func (a *App) loadAgentConfigFiles(st *settingsState) {
	paths, err := resolveAgentConfigPaths(os.Getenv, os.UserHomeDir)
	var (
		models, envText         string
		modelsExists, envExists bool
	)
	if err == nil {
		models, modelsExists, err = readConfigFile(paths.Models)
	}
	if err == nil {
		envText, envExists, err = readConfigFile(paths.Env)
	}
	a.post(func() {
		st.agentLoading = false
		st.agentLoaded = true
		st.agentErr = ""
		st.agentNotice = ""
		if err != nil {
			st.modelsText.Set("")
			st.modelsBase = ""
			// A nil env marks "never loaded": saving must not write empty
			// files over whatever failed to read.
			st.env = nil
			st.agentRows = nil
			st.modelsExists, st.envExists = false, false
			st.agentErr = a.tf(i18n.SettingsAgentFilesUnavailable, err.Error())
			st.clearAgentDirty()
			a.bumpSettingsRev()
			return
		}
		st.modelsPath, st.envPath = paths.Models, paths.Env
		st.modelsExists, st.envExists = modelsExists, envExists
		st.modelsText.Set(models)
		st.modelsBase = models
		st.env = parseEnvFile(envText)
		st.agentRows = agentEnvRows(st.env)
		st.newEnvKey.Set("")
		st.newEnvValue.Set("")
		st.clearAgentDirty()
		a.bumpSettingsRev()
	})
}

// agentEnvRows builds one editable row per assignment in env.
func agentEnvRows(env *envFile) []*agentEnvRow {
	if env == nil {
		return nil
	}
	rows := make([]*agentEnvRow, 0, len(env.Entries))
	for _, entry := range env.Entries {
		rows = append(rows, &agentEnvRow{entry: entry, value: ui.NewSignal("")})
	}
	return rows
}

// envEdits collects the explicit changes typed into the .env tab. Untouched
// rows contribute nothing, so their values are never read or rewritten.
func (st *settingsState) envEdits() []agentEnvEdit {
	if st == nil {
		return nil
	}
	var edits []agentEnvEdit
	for _, row := range st.agentRows {
		if row.entry == nil {
			key := strings.TrimSpace(row.key.Peek())
			if !validEnvKey(key) {
				continue
			}
			edits = append(edits, agentEnvEdit{Key: key, Value: row.value.Peek(), New: true})
			continue
		}
		if !row.replacing && row.entry.Set {
			continue // a stored value is only changed by an explicit replace
		}
		if value := row.value.Peek(); value != "" {
			edits = append(edits, agentEnvEdit{Key: row.entry.Key, Value: value})
		}
	}
	// A key typed into the add row is pending until Save writes it, so the
	// form is part of the draft.
	if key := strings.TrimSpace(st.newEnvKey.Peek()); validEnvKey(key) {
		edits = append(edits, agentEnvEdit{Key: key, Value: st.newEnvValue.Peek(), New: true})
	}
	return edits
}

// invalidNewEnvKey returns the first added variable whose name cannot be
// written, so a typo is reported rather than dropped.
func (st *settingsState) invalidNewEnvKey() string {
	if st == nil {
		return ""
	}
	for _, row := range st.agentRows {
		if row.entry != nil {
			continue
		}
		key := strings.TrimSpace(row.key.Peek())
		if key != "" && !validEnvKey(key) {
			return key
		}
	}
	if key := strings.TrimSpace(st.newEnvKey.Peek()); key != "" && !validEnvKey(key) {
		return key
	}
	return ""
}

// tabDirty returns the dirty signal of one file tab.
func (st *settingsState) tabDirty(tab string) *ui.Signal[bool] {
	if tab == agentConfigTabEnv {
		return st.envDirty
	}
	return st.modelsDirty
}

// refreshAgentDirty recomputes the two per-file dirty flags. They are
// signals so the tabs and the header follow edits without rebuilding the
// editor.
func (a *App) refreshAgentDirty(st *settingsState) {
	if st == nil {
		return
	}
	if st.modelsDirty != nil {
		dirty := st.modelsText.Peek() != st.modelsBase
		if dirty != st.modelsDirty.Peek() {
			st.modelsDirty.Set(dirty)
		}
	}
	if st.envDirty != nil {
		dirty := len(st.envEdits()) > 0
		if dirty != st.envDirty.Peek() {
			st.envDirty.Set(dirty)
		}
	}
}

func (st *settingsState) clearAgentDirty() {
	if st.modelsDirty != nil {
		st.modelsDirty.Set(false)
	}
	if st.envDirty != nil {
		st.envDirty.Set(false)
	}
}

func (a *App) addAgentEnvRow(st *settingsState) {
	key := strings.TrimSpace(st.newEnvKey.Peek())
	if !validEnvKey(key) {
		st.agentErr = a.t(i18n.SettingsAgentEnvInvalidKey)
		st.agentNotice = ""
		a.bumpSettingsRev()
		return
	}
	value := st.newEnvValue.Peek()
	replaced := false
	for _, row := range st.agentRows {
		if row.entry != nil && row.entry.Key == key {
			row.replacing = true
			row.value.Set(value)
			replaced = true
			break
		}
	}
	if !replaced {
		st.agentRows = append(st.agentRows, &agentEnvRow{
			key:   ui.NewSignal(key),
			value: ui.NewSignal(value),
		})
	}
	st.newEnvKey.Set("")
	st.newEnvValue.Set("")
	st.agentErr = ""
	st.agentNotice = ""
	a.refreshAgentDirty(st)
	a.bumpSettingsRev()
}

func (a *App) saveAgentConfigFiles(st *settingsState) {
	if st == nil {
		return
	}
	paths, err := resolveAgentConfigPaths(os.Getenv, os.UserHomeDir)
	if err != nil {
		st.agentErr = a.tf(i18n.SettingsAgentFilesUnavailable, err.Error())
		st.agentNotice = ""
		a.bumpSettingsRev()
		return
	}
	if st.env == nil {
		// Nothing loaded, nothing to save: the button is not shown until the
		// files load, and a failed load must never write empty files over
		// the user's configuration.
		return
	}
	if key := st.invalidNewEnvKey(); key != "" {
		st.agentErr = a.tf(i18n.SettingsAgentEnvInvalidKeyNamed, key)
		st.agentNotice = ""
		a.bumpSettingsRev()
		return
	}
	if err := writeConfigFileAtomic(paths.Models, st.modelsText.Peek()); err != nil {
		st.agentErr = a.tf(i18n.SettingsAgentFilesSaveFailed, paths.Models, err.Error())
		st.agentNotice = ""
		a.bumpSettingsRev()
		return
	}
	envText := st.env.Render(st.envEdits())
	if err := writeConfigFileAtomic(paths.Env, envText); err != nil {
		st.agentErr = a.tf(i18n.SettingsAgentFilesSaveFailed, paths.Env, err.Error())
		st.agentNotice = ""
		a.bumpSettingsRev()
		return
	}
	st.modelsPath, st.envPath = paths.Models, paths.Env
	st.modelsExists, st.envExists = true, true
	st.modelsBase = st.modelsText.Peek()
	st.env = parseEnvFile(envText)
	st.agentRows = agentEnvRows(st.env)
	st.newEnvKey.Set("")
	st.newEnvValue.Set("")
	st.agentErr = ""
	st.agentNotice = a.t(i18n.SettingsAgentFilesSaved)
	st.clearAgentDirty()
	a.bumpSettingsRev()
}

// renderAgentConfigFiles draws the model configuration editor: the two file
// tabs, their dirty state, Save/Reload, and the active file's contents.
func (a *App) renderAgentConfigFiles(st *settingsState) {
	if st == nil {
		return
	}
	a.ensureAgentConfigFiles(st)
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		ui.Text(a.t(i18n.SettingsAgentFilesDescription)).Style(
			s.FontSize(theme.FontSM), muted, s.Wrap(true),
		)
		if !st.agentLoaded {
			ui.Text(a.t(i18n.SettingsLoading)).Style(s.FontSize(theme.FontSM), muted)
			return
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		).Children(func() {
			for _, tab := range agentConfigTabs {
				ui.Row().Style(
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
				).Children(func() {
					ui.Dynamic(func() {
						active := st.agentTab.Get() == tab.id
						dirty := st.tabDirty(tab.id).Get()
						widgets.Tab(active, tab.label, nil, nil, func() {
							st.agentTab.Set(tab.id)
							a.bumpSettingsRev()
						})
						if dirty {
							// The dot carries its own label so the tab keeps
							// the bare file name as its label.
							ui.Box().Style(
								s.Width(theme.DotSize), s.Height(theme.DotSize), s.Radius(theme.RadiusPill),
								s.Background(s.Palette.Warning),
							).Label(a.t(i18n.SettingsUnsaved) + " " + tab.label)
						}
					})
				})
			}
			ui.Box().Style(s.Grow(1))
			ui.Dynamic(func() {
				_ = a.locale.Get()
				if st.modelsDirty.Get() || st.envDirty.Get() {
					ui.Text(a.t(i18n.SettingsUnsaved)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.SingleLine(true),
					)
				}
			})
			ui.Button(a.t(i18n.SettingsReload)).OnClick(func() {
				a.reloadAgentConfigFiles(st)
			})
			if st.env != nil {
				widgets.PrimaryButton(a.t(i18n.SettingsAgentFilesSave), func() {
					a.saveAgentConfigFiles(st)
				})
			}
		})
		if st.agentErr != "" {
			ui.Text(st.agentErr).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
			)
		} else if st.agentNotice != "" {
			ui.Text(st.agentNotice).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Success), s.SingleLine(true),
			)
		}
		activePath, exists := st.modelsPath, st.modelsExists
		if st.agentTab.Get() == agentConfigTabEnv {
			activePath, exists = st.envPath, st.envExists
		}
		if activePath != "" {
			ui.Text(activePath).Selectable().Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
		}
		if !exists {
			ui.Text(a.t(i18n.SettingsAgentFilesMissing)).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning), s.Wrap(true),
			)
		}
		if st.agentTab.Get() == agentConfigTabEnv {
			a.renderAgentEnv(st)
			return
		}
		a.renderAgentModels(st)
	})
}

func (a *App) renderAgentModels(st *settingsState) {
	ui.TextArea(st.modelsText).
		Placeholder(a.t(i18n.SettingsAgentModelsPlaceholder)).
		OnChange(func() { a.refreshAgentDirty(st) }).
		Style(
			s.Width(s.Fill), s.Height(s.Px(340)), s.MinHeight(s.Px(160)),
			s.Padding(theme.SpaceMD), s.FontSize(theme.FontSM), s.Font("monospace"),
			s.Radius(theme.RadiusMD), s.Background(s.Palette.Surface),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
		).
		Label(a.t(i18n.SettingsAgentModelsLabel))
}

// renderAgentEnv lists the .env keys. A stored value appears only as a fixed
// mask and is replaced by an explicit edit.
func (a *App) renderAgentEnv(st *settingsState) {
	ui.Column().Style(
		s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
	).Children(func() {
		if len(st.agentRows) == 0 {
			ui.Text(a.t(i18n.SettingsAgentEnvEmpty)).Style(s.FontSize(theme.FontSM), muted)
		}
		for _, row := range st.agentRows {
			a.renderAgentEnvRow(st, row)
		}
		a.renderAgentEnvAdd(st)
		ui.Text(a.t(i18n.SettingsAgentEnvHint)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
	})
}

func (a *App) renderAgentEnvRow(st *settingsState, row *agentEnvRow) {
	keyStyle := s.Of(
		s.FontSize(theme.FontSM), s.Font("monospace"), s.Grow(1),
		s.MinWidth(s.Px(0)), s.SingleLine(true),
	)
	ui.Column().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			switch {
			case row.entry == nil:
				ui.TextInput(row.key).
					Placeholder(a.t(i18n.SettingsAgentEnvNewKey)).
					Label(a.t(i18n.SettingsAgentEnvNewKey)).
					OnChange(func() { a.refreshAgentDirty(st) }).
					Style(s.Width(s.Px(220)), s.FontSize(theme.FontSM), s.Font("monospace"))
				ui.Text("=").Style(s.FontSize(theme.FontSM), muted)
				a.renderAgentEnvValueInput(st, row, row.key.Peek(), a.t(i18n.SettingsAgentEnvValuePlaceholder))
			case row.entry.Set && !row.replacing:
				ui.Text(row.entry.Key + "=" + envValueMask).Selectable().Style(keyStyle)
				ui.Text(a.t(i18n.SettingsAgentEnvValueSet)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
				ui.Button(a.t(i18n.SettingsAgentEnvReplace)).OnClick(func() {
					row.replacing = true
					a.bumpSettingsRev()
				})
			case row.entry.Set:
				ui.Text(row.entry.Key + "=").Selectable().Style(keyStyle)
				a.renderAgentEnvValueInput(st, row, row.entry.Key, a.t(i18n.SettingsAgentEnvValuePlaceholder))
				ui.Button(a.t(i18n.SettingsAgentEnvCancel)).OnClick(func() {
					row.replacing = false
					row.value.Set("")
					a.refreshAgentDirty(st)
					a.bumpSettingsRev()
				})
			default:
				ui.Text(row.entry.Key + "=").Selectable().Style(keyStyle)
				a.renderAgentEnvValueInput(st, row, row.entry.Key, a.t(i18n.SettingsAgentEnvValuePlaceholder))
			}
		})
	})
}

func (a *App) renderAgentEnvValueInput(st *settingsState, row *agentEnvRow, key, placeholder string) {
	ui.TextInput(row.value).
		Password(true).
		Placeholder(placeholder).
		Label(a.tf(i18n.SettingsAgentEnvValueLabelNamed, key)).
		OnChange(func() { a.refreshAgentDirty(st) }).
		Style(s.Width(s.Px(240)), s.FontSize(theme.FontSM), s.Font("monospace"))
}

func (a *App) renderAgentEnvAdd(st *settingsState) {
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Padding(theme.SpaceSM, theme.SpaceLG), s.Radius(theme.RadiusLG),
		s.Background(theme.InsetBg), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.TextInput(st.newEnvKey).
			Placeholder(a.t(i18n.SettingsAgentEnvNewKey)).
			Label(a.t(i18n.SettingsAgentEnvNewKey)).
			OnChange(func() { a.refreshAgentDirty(st) }).
			Style(s.Width(s.Px(220)), s.FontSize(theme.FontSM), s.Font("monospace"))
		ui.Text("=").Style(s.FontSize(theme.FontSM), muted)
		ui.TextInput(st.newEnvValue).
			Password(true).
			Placeholder(a.t(i18n.SettingsAgentEnvValuePlaceholder)).
			Label(a.t(i18n.SettingsAgentEnvValueLabel)).
			OnChange(func() { a.refreshAgentDirty(st) }).
			Style(s.Width(s.Px(240)), s.FontSize(theme.FontSM), s.Font("monospace"))
		ui.Button(a.t(i18n.SettingsAgentEnvAdd)).OnClick(func() { a.addAgentEnvRow(st) })
	})
}
