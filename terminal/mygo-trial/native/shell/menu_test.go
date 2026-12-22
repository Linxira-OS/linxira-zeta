// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"testing"

	"github.com/egoist/mygo"
)

func findMenuItem(items []*mygo.MenuItem, label string) *mygo.MenuItem {
	for _, item := range items {
		if item != nil && item.Label == label {
			return item
		}
	}
	return nil
}

func TestWindowMenuStructure(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	menu := app.buildMenu()
	if menu == nil {
		t.Fatal("buildMenu returned nil")
	}
	file := findMenuItem(menu.Items(), "File")
	view := findMenuItem(menu.Items(), "View")
	window := findMenuItem(menu.Items(), "Window")
	if file == nil || view == nil || window == nil {
		t.Fatalf("top-level menus missing: %+v", menu.Items())
	}
	for _, label := range []string{"New Tab", "New Block", "New Workspace", "Rename Tab", "Close Pane", "Close Tab"} {
		item := findMenuItem(file.Submenu, label)
		if item == nil {
			t.Fatalf("File menu missing %q", label)
		}
		if item.Accelerator == "" && label != "" {
			t.Errorf("File > %s has no accelerator", label)
		}
	}
	for _, label := range []string{"Next Tab", "Previous Tab", "Split Right", "Split Down", "Magnify Pane", "Reconnect"} {
		item := findMenuItem(view.Submenu, label)
		if item == nil {
			t.Fatalf("View menu missing %q", label)
		}
	}
	if item := findMenuItem(view.Submenu, "Toggle Sidebar"); item != nil {
		t.Fatalf("View menu still exposes removed sidebar toggle: %+v", item)
	}
	if len(window.Submenu) == 0 {
		t.Fatal("Window menu is empty")
	}
	help := findMenuItem(menu.Items(), "Help")
	if help == nil {
		t.Fatalf("Help menu missing: %+v", menu.Items())
	}
	guideItem := findMenuItem(help.Submenu, "User Guide")
	if guideItem == nil || guideItem.Accelerator != "F1" {
		t.Fatalf("Help > User Guide = %+v", guideItem)
	}
	guideItem.Click(nil, nil)
	if !app.helpOpen.Peek() {
		t.Fatal("Help > User Guide did not open the guide")
	}
	var check func(items []*mygo.MenuItem)
	seen := map[string]string{}
	check = func(items []*mygo.MenuItem) {
		for _, item := range items {
			if item == nil {
				continue
			}
			if item.Accelerator != "" {
				if prev, ok := seen[item.Accelerator]; ok {
					t.Errorf("accelerator %q used by both %q and %q", item.Accelerator, prev, item.Label)
				}
				seen[item.Accelerator] = item.Label
			}
			check(item.Submenu)
		}
	}
	check(menu.Items())
}

func TestWindowMenuChineseLocalizationAndEntries(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	menu := app.buildMenu()
	file := findMenuItem(menu.Items(), "文件")
	view := findMenuItem(menu.Items(), "视图")
	window := findMenuItem(menu.Items(), "窗口")
	help := findMenuItem(menu.Items(), "帮助")
	if file == nil || view == nil || window == nil || help == nil {
		t.Fatalf("Chinese top-level menus missing: %+v", menu.Items())
	}
	newBlock := findMenuItem(file.Submenu, "新建区块")
	if newBlock == nil || newBlock.Accelerator != "CmdOrCtrl+N" {
		t.Fatalf("Chinese New Block item = %+v", newBlock)
	}
	for _, label := range []string{"终端", "浏览器", "预览", "设置", "帮助"} {
		if findMenuItem(newBlock.Submenu, label) == nil {
			t.Errorf("Chinese New Block submenu missing %q", label)
		}
	}
	settingsItem := findMenuItem(file.Submenu, "设置")
	if settingsItem == nil || settingsItem.Accelerator != "CmdOrCtrl+," {
		t.Fatalf("Settings menu item = %+v", settingsItem)
	}
	settingsItem.Click(nil, nil)
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("Settings menu action did not open the settings surface")
	}
	guideItem := findMenuItem(help.Submenu, "用户指南")
	if guideItem == nil || guideItem.Accelerator != "F1" {
		t.Fatalf("Chinese User Guide item = %+v", guideItem)
	}
	about := findMenuItem(help.Submenu, "关于 Zeta 终端")
	if about == nil {
		t.Fatal("Chinese About item missing")
	}
	about.Click(nil, nil)
	if !app.aboutOpen.Peek() {
		t.Fatal("About menu action did not open the About dialog")
	}
}
