// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestFileTreeParentActionAndSettingsFilter(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "a.txt"), []byte("a"), 0o600); err != nil {
		t.Fatal(err)
	}
	upCalls := 0
	tree := NewFileTree(root, nil)
	tree.SetOnUp(func() { upCalls++ })
	tt := ui.NewTester(func() { tree.View() }, 360, 400)
	if _, ok := tt.Find("Parent folder"); !ok {
		t.Fatal("parent folder action missing")
	}
	if err := tt.Click("Parent folder"); err != nil {
		t.Fatalf("click parent folder: %v", err)
	}
	if upCalls != 1 {
		t.Fatalf("up calls = %d, want 1", upCalls)
	}

	model := NewSettingsModel([]SettingsSection{{
		Title: "General",
		Fields: []SettingField{
			{Key: "flag", Label: "Enable feature", Kind: SettingToggle, Value: "false"},
			{Key: "name", Label: "Display name", Kind: SettingText, Value: "zeta"},
		},
	}}, nil)
	st := ui.NewTester(func() { model.View("Save") }, 700, 500)
	model.SetQuery("display")
	st.Frame()
	if !st.HasText("Display name") || st.HasText("Enable feature") {
		t.Fatalf("filtered settings texts = %v", st.Texts())
	}
	model.SetQuery("no-such-field")
	st.Frame()
	if !st.HasText("No settings match") {
		t.Fatalf("empty settings filter texts = %v", st.Texts())
	}
	model.SetQuery("")
	st.Frame()
	if !st.HasText("Enable feature") || !st.HasText("Display name") {
		t.Fatalf("cleared filter texts = %v", st.Texts())
	}
}

func TestParseUnifiedDiff(t *testing.T) {
	patch := "diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1,2 +1,2 @@\n-old\n+new\n context\n"
	lines := ParseUnifiedDiff(patch)
	if len(lines) != 7 {
		t.Fatalf("lines = %d: %+v", len(lines), lines)
	}
	if lines[0].Kind != DiffHeader || lines[3].Kind != DiffHunk || lines[4].Kind != DiffDel || lines[5].Kind != DiffAdd || lines[6].Kind != DiffContext {
		t.Fatalf("kinds = %+v", lines)
	}
	view := NewDiffView(patch)
	tt := ui.NewTester(func() { view.View() }, 600, 400)
	if !tt.HasText("+new") || !tt.HasText("-old") {
		t.Fatalf("diff texts = %q", tt.Texts())
	}
	view.Set("diff --git a/a b/a\n+only\n")
	if !tt.HasText("+only") {
		t.Fatalf("updated diff texts = %q", tt.Texts())
	}
}

func TestFileTreeExpandAndSelect(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "dir"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "dir", "b.txt"), []byte("b"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".hidden"), []byte("h"), 0o600); err != nil {
		t.Fatal(err)
	}
	var opened []string
	tree := NewFileTree(root, func(path string, isDir bool) { opened = append(opened, path) })
	tt := ui.NewTester(func() { tree.View() }, 320, 400)
	if tt.HasText(".hidden") {
		t.Fatal("hidden file shown by default")
	}
	if !tt.HasText("dir") {
		t.Fatalf("tree texts = %q", tt.Texts())
	}
	if err := tt.Click("dir"); err != nil {
		t.Fatal(err)
	}
	if !tt.HasText("b.txt") {
		t.Fatalf("expanded tree texts = %q", tt.Texts())
	}
	if len(opened) != 1 || !strings.HasSuffix(opened[0], "dir") {
		t.Fatalf("opened = %v", opened)
	}
	tree.SetShowHidden(true)
	if !tt.HasText(".hidden") {
		t.Fatalf("hidden toggle failed: %q", tt.Texts())
	}
}

func TestPreviewKindsAndText(t *testing.T) {
	root := t.TempDir()
	md := filepath.Join(root, "a.md")
	if err := os.WriteFile(md, []byte("# Title\n\nHello **world**"), 0o600); err != nil {
		t.Fatal(err)
	}
	model, err := NewPreviewFromPath(md, nil)
	if err != nil {
		t.Fatal(err)
	}
	if model.Kind != PreviewMarkdown {
		t.Fatalf("kind = %q", model.Kind)
	}
	tt := ui.NewTester(func() { model.View() }, 600, 400)
	if !tt.HasText("Hello") {
		t.Fatalf("markdown texts = %q", tt.Texts())
	}
	if got := DetectPreviewKind("x.patch", ""); got != PreviewDiff {
		t.Fatalf("patch kind = %q", got)
	}
	if got := DetectPreviewKind("x.unknown", "hello"); got != PreviewText {
		t.Fatalf("text kind = %q", got)
	}
	if got := DetectPreviewKind("x.png", ""); got != PreviewImage {
		t.Fatalf("image kind = %q", got)
	}
	if model := NewPreviewFromText("x.unknown", "plain text", nil); model.Kind != PreviewText {
		t.Fatalf("unknown kind = %q", model.Kind)
	}
}

func TestTableAndSettings(t *testing.T) {
	table := NewTableModel([]string{"Name", "Value"}, [][]string{{"a", "1"}, {"b", "2"}})
	tt := ui.NewTester(func() { table.View() }, 500, 300)
	if !tt.HasText("Name") || !tt.HasText("b") {
		t.Fatalf("table texts = %q", tt.Texts())
	}
	if err := tt.Click("b"); err != nil {
		t.Fatal(err)
	}
	if table.Selected() != 1 {
		t.Fatalf("selected = %d", table.Selected())
	}
	changed := ""
	settings := NewSettingsModel([]SettingsSection{{
		Title: "General",
		Fields: []SettingField{
			{Key: "dark", Label: "Dark theme", Kind: SettingToggle, Value: "true"},
			{Key: "name", Label: "Name", Kind: SettingText, Value: "zeta"},
		},
	}}, func(vals map[string]string) { changed = vals["name"] })
	st := ui.NewTester(func() { settings.View("Save") }, 600, 400)
	if !st.HasText("Dark theme") || !st.HasText("Name") {
		t.Fatalf("settings texts = %q", st.Texts())
	}
	if settings.Dirty() {
		t.Fatal("settings initially dirty")
	}
	if changed != "" {
		t.Fatal("save fired early")
	}
	settings.Save()
	if changed != "zeta" {
		t.Fatalf("save changed = %q", changed)
	}
}

func TestDetectPreviewKind(t *testing.T) {
	if k := DetectPreviewKind("a.tsv", "a\tb\n1\t2"); k != PreviewCSV {
		t.Fatalf("tsv kind = %q", k)
	}
	if k := DetectPreviewKind("a.txt", "--- a\n+++ b\n@@ -1 +1 @@\n-x\n+y"); k != PreviewDiff {
		t.Fatalf("diff content kind = %q", k)
	}
	ui.NewTester(func() { UnsupportedPreview("x.pdf", "") }, 300, 200)
}

func TestSettingsSelectNumberReadOnlyAndLocalizedLabels(t *testing.T) {
	var changes []string
	model := NewSettingsModel([]SettingsSection{{
		Title: "General",
		Fields: []SettingField{
			{
				Key: "lang", Label: "Language", Kind: SettingSelect, Value: "zh-CN",
				Options: []string{"en", "zh-CN"}, OptionLabels: []string{"English", "中文"},
				OnChange: func(key, value string) { changes = append(changes, key+"="+value) },
			},
			{Key: "max", Label: "Max", Kind: SettingNumber, Value: "12"},
			{Key: "raw", Label: "raw", Kind: SettingReadOnly, Value: `["a"]`},
			{Key: "flag", Label: "Flag", Kind: SettingToggle, Value: "true"},
		},
	}}, nil)
	model.SetLabels(SettingsLabels{
		FilterPlaceholder: "筛选设置", NoMatches: "没有匹配的设置",
		UnsavedChanges: "未保存的更改", Reset: "重置", Save: "保存设置",
	})
	tt := ui.NewTester(func() { model.View("") }, 700, 500)
	for _, want := range []string{"Language", "English", "中文", "Max", "raw", `["a"]`, "Flag"} {
		if !tt.HasText(want) {
			t.Fatalf("settings UI missing %q: %v", want, tt.Texts())
		}
	}
	if _, ok := model.Values()["raw"]; ok {
		t.Fatal("read-only field leaked into editable values")
	}
	if err := tt.Click("English"); err != nil {
		t.Fatalf("click select option: %v", err)
	}
	if model.Values()["lang"] != "en" {
		t.Fatalf("select value = %q, want en", model.Values()["lang"])
	}
	if len(changes) != 1 || changes[0] != "lang=en" {
		t.Fatalf("select changes = %v", changes)
	}
	if err := tt.Click("Flag"); err != nil {
		t.Fatalf("toggle flag: %v", err)
	}
	tt.Frame()
	if !model.Dirty() {
		t.Fatal("model should be dirty after select and toggle")
	}
	if _, ok := tt.Find("重置"); !ok {
		t.Fatalf("localized reset button missing: %v", tt.Texts())
	}
	if !tt.HasText("未保存的更改") {
		t.Fatalf("localized unsaved label missing: %v", tt.Texts())
	}
	model.SetQuery("no-match")
	tt.Frame()
	if !tt.HasText("没有匹配的设置") {
		t.Fatalf("localized empty filter text missing: %v", tt.Texts())
	}
}

func TestSettingsViewRendersAndSaves(t *testing.T) {
	var saved map[string]string
	model := NewSettingsModel([]SettingsSection{{
		Title: "General",
		Fields: []SettingField{
			{Key: "flag", Label: "Enable feature", Kind: SettingToggle, Value: "false"},
			{Key: "name", Label: "Display name", Kind: SettingText, Value: "zeta"},
		},
	}}, func(vals map[string]string) { saved = vals })
	tt := ui.NewTester(func() { model.View("Save") }, 700, 500)
	if !tt.HasText("Enable feature") || !tt.HasText("Display name") {
		t.Fatalf("settings UI missing fields: %v", tt.Texts())
	}
	if model.Dirty() {
		t.Fatal("fresh settings model should not be dirty")
	}
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save: %v", err)
	}
	if saved != nil {
		t.Fatalf("clean save should not invoke callback: %v", saved)
	}
	if err := tt.Click("Enable feature"); err != nil {
		t.Fatalf("toggle checkbox: %v", err)
	}
	if !model.Dirty() {
		t.Fatal("settings model did not become dirty after toggle")
	}
	if err := tt.Click("Reset"); err != nil {
		t.Fatalf("click reset: %v", err)
	}
	if model.Dirty() || model.Values()["flag"] != "false" {
		t.Fatalf("reset did not restore initial value: dirty=%v values=%v", model.Dirty(), model.Values())
	}
	if err := tt.Click("Enable feature"); err != nil {
		t.Fatalf("toggle checkbox after reset: %v", err)
	}
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save after toggle: %v", err)
	}
	if saved == nil || saved["flag"] != "true" || saved["name"] != "zeta" {
		t.Fatalf("saved values = %v", saved)
	}
	model.Reset()
	if model.Values()["flag"] != "true" {
		t.Fatalf("reset after save should keep saved baseline: %v", model.Values())
	}
}
