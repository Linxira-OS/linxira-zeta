// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/guide"
)

func TestNativeHelpDialogShowsBilingualGuide(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.helpLang.Set(guide.Index(guide.EnglishLocale))
	tt := ui.NewTester(app.View, 1000, 700)
	tt.Frame()
	tt.Key(0, ui.KeyF1)
	tt.Frame()
	if !app.helpOpen.Peek() {
		t.Fatal("F1 did not open the user guide")
	}
	if !tt.HasText("Supported platforms") || !tt.HasText("Windows 10/11 x64") {
		t.Fatalf("English guide not rendered: %v", tt.Texts())
	}
	app.helpLang.Set(guide.Index(guide.ChineseLocale))
	tt.Frame()
	if !tt.HasText("支持的平台") || !tt.HasText("首次启动") {
		t.Fatalf("Chinese guide not rendered: %v", tt.Texts())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("close help: %v", err)
	}
	tt.Frame()
	if app.helpOpen.Peek() {
		t.Fatal("Close did not dismiss the guide")
	}
}

func TestHelpDialogLabelsAndAboutFollowLocale(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.helpLang.Set(guide.Index(guide.EnglishLocale))
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()
	tt.Frame()
	tt.Key(0, ui.KeyF1)
	tt.Frame()
	if !app.helpOpen.Peek() {
		t.Fatal("F1 did not open the guide")
	}
	for _, want := range []string{"Close", "Guide language", "Supported platforms", "About Zeta Terminal"} {
		if !tt.HasText(want) {
			t.Errorf("English help dialog missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("About Zeta Terminal"); err != nil {
		t.Fatalf("open About from Help: %v", err)
	}
	tt.Frame()
	if !app.aboutOpen.Peek() || app.helpOpen.Peek() {
		t.Fatalf("About from Help: about=%v help=%v", app.aboutOpen.Peek(), app.helpOpen.Peek())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("close About from Help: %v", err)
	}
	tt.Frame()
	tt.Key(0, ui.KeyF1)
	tt.Frame()
	// Switching app:language while the dialog is open must relabel the dialog
	// and switch the embedded guide with it.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.2.3", "2026-12-21")
	tt.Frame()
	for _, want := range []string{"关闭", "指南语言", "支持的平台", "首次启动"} {
		if !tt.HasText(want) {
			t.Errorf("localized help dialog missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("关闭"); err != nil {
		t.Fatalf("close localized help: %v", err)
	}
	tt.Frame()
	if app.helpOpen.Peek() {
		t.Fatal("localized Close did not dismiss the guide")
	}

	app.openAbout()
	tt.Frame()
	for _, want := range []string{"关于 Zeta 终端", "版本 1.2.3", "构建时间 2026-12-21", "文档", "GitHub", "关闭"} {
		if !tt.HasText(want) {
			t.Errorf("about dialog missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("关闭"); err != nil {
		t.Fatalf("close about: %v", err)
	}
	tt.Frame()
	if app.aboutOpen.Peek() {
		t.Fatal("about dialog did not close")
	}
}

func TestHelpAndTipsBlocksRenderNatively(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	app.Snapshot.Set(testSnapshot("help", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1100, 800)
	defer tt.Close()
	for _, want := range []string{"帮助", "支持的平台", "首次启动"} {
		if !tt.HasText(want) {
			t.Errorf("help block missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("原生宿主尚不支持此视图。") {
		t.Fatalf("help block rendered generic placeholder: %v", tt.Texts())
	}

	app.Snapshot.Set(testSnapshot("tips", nil))
	tt.Frame()
	for _, want := range []string{"提示", "键盘快捷键", "Ctrl+T", "日常技巧", "右键点击标签页"} {
		if !tt.HasText(want) {
			t.Errorf("tips block missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("原生宿主尚不支持此视图。") {
		t.Fatalf("tips block rendered generic placeholder: %v", tt.Texts())
	}
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	tt.Frame()
	for _, want := range []string{"Tips", "Keyboard shortcuts", "Everyday tips"} {
		if !tt.HasText(want) {
			t.Errorf("English tips block missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func readShellPrefsForTest(t *testing.T, dir string) shellPrefs {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, "shell-ui.json"))
	if err != nil {
		if os.IsNotExist(err) {
			return shellPrefs{}
		}
		t.Fatalf("read shell-ui.json: %v", err)
	}
	var prefs shellPrefs
	if err := json.Unmarshal(data, &prefs); err != nil {
		t.Fatalf("decode shell-ui.json: %v", err)
	}
	return prefs
}

func TestWelcomeDialogCloseVersusDontShowAgain(t *testing.T) {
	seed := func(app *App) {
		app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	}

	// English fresh profile: welcome appears; Close dismisses only for this launch.
	dir := t.TempDir()
	app := NewApp(nil)
	app.StorageDir = dir
	seed(app)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	tt := ui.NewTester(app.View, 1000, 700)
	tt.Frame()
	if !app.welcomeOpen.Peek() {
		t.Fatal("fresh profile did not open the welcome dialog")
	}
	for _, want := range []string{
		"Welcome to Zeta Terminal", "Tabs and tear-out", "Tiles and pane tabs",
		"Right widget rail", "Workspace menu", "Help and shortcuts",
		"Language", "Star on GitHub", "Don't show again", "Close",
	} {
		if !tt.HasText(want) {
			t.Errorf("welcome dialog missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("close welcome: %v", err)
	}
	tt.Frame()
	if app.welcomeOpen.Peek() {
		t.Fatal("Close did not dismiss the welcome dialog")
	}
	if readShellPrefsForTest(t, dir).WelcomeSeen {
		t.Fatal("Close should not persist welcomeSeen; only Don't show again does")
	}
	tt.Close()
	app.Close()

	// A second launch on the same profile shows it again; Don't show again suppresses it.
	app2 := NewApp(nil)
	app2.StorageDir = dir
	seed(app2)
	tt2 := ui.NewTester(app2.View, 1000, 700)
	tt2.Frame()
	if !app2.welcomeOpen.Peek() || !tt2.HasText("Welcome to Zeta Terminal") {
		t.Fatalf("welcome not shown again after plain Close: %v", tt2.Texts())
	}
	if err := tt2.Click("Don't show again"); err != nil {
		t.Fatalf("suppress welcome: %v", err)
	}
	tt2.Frame()
	if app2.welcomeOpen.Peek() {
		t.Fatal("Don't show again did not dismiss the welcome dialog")
	}
	if !readShellPrefsForTest(t, dir).WelcomeSeen {
		t.Fatal("Don't show again did not persist welcomeSeen")
	}
	tt2.Close()
	app2.Close()

	app2b := NewApp(nil)
	app2b.StorageDir = dir
	seed(app2b)
	tt2b := ui.NewTester(app2b.View, 1000, 700)
	tt2b.Frame()
	if app2b.welcomeOpen.Peek() || tt2b.HasText("Welcome to Zeta Terminal") {
		t.Fatalf("welcome shown again after Don't show again: %v", tt2b.Texts())
	}
	tt2b.Close()
	app2b.Close()

	// Chinese fresh profile: localized copy and the skip action persist too.
	dir2 := t.TempDir()
	app3 := NewApp(nil)
	app3.StorageDir = dir2
	seed(app3)
	app3.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt3 := ui.NewTester(app3.View, 1000, 700)
	tt3.Frame()
	if !app3.welcomeOpen.Peek() {
		t.Fatal("fresh zh-CN profile did not open the welcome dialog")
	}
	for _, want := range []string{
		"欢迎使用 Zeta 终端", "标签页与拆分", "平铺与窗格标签页",
		"右侧组件栏", "工作区菜单", "帮助与快捷键", "语言", "在 GitHub 上加星", "不再显示", "关闭",
	} {
		if !tt3.HasText(want) {
			t.Errorf("localized welcome dialog missing %q; texts=%v", want, tt3.Texts())
		}
	}
	if err := tt3.Click("不再显示"); err != nil {
		t.Fatalf("dismiss zh welcome: %v", err)
	}
	tt3.Frame()
	if app3.welcomeOpen.Peek() {
		t.Fatal("不再显示 did not dismiss the welcome dialog")
	}
	if !readShellPrefsForTest(t, dir2).WelcomeSeen {
		t.Fatal("不再显示 did not persist welcomeSeen")
	}
	tt3.Close()
	app3.Close()

	app4 := NewApp(nil)
	app4.StorageDir = dir2
	seed(app4)
	tt4 := ui.NewTester(app4.View, 1000, 700)
	tt4.Frame()
	if app4.welcomeOpen.Peek() || tt4.HasText("欢迎使用 Zeta 终端") {
		t.Fatal("welcome shown again after Don't show again")
	}
	tt4.Close()
	app4.Close()
}

func TestWelcomeLanguageDropdownSwitchesAndPersists(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.StorageDir = t.TempDir()
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if !app.welcomeOpen.Peek() {
		t.Fatal("fresh profile did not open the welcome dialog")
	}
	if err := tt.Click("Language"); err != nil {
		t.Fatalf("open welcome language selector: %v", err)
	}
	tt.Frame()
	if !tt.HasText("简体中文") {
		t.Fatalf("welcome language options missing Chinese: %v", tt.Texts())
	}
	if err := tt.Click("简体中文"); err != nil {
		t.Fatalf("choose Chinese in welcome: %v", err)
	}
	tt.Frame()
	if got := app.currentLocale(); got != "zh-CN" {
		t.Fatalf("welcome language locale = %q, want zh-CN", got)
	}
	waitForShellTest(t, "welcome language setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
}
