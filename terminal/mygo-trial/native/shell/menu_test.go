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
	for _, label := range []string{"Toggle Sidebar", "Next Tab", "Previous Tab", "Split Right", "Split Down", "Magnify Pane", "Reconnect"} {
		item := findMenuItem(view.Submenu, label)
		if item == nil {
			t.Fatalf("View menu missing %q", label)
		}
	}
	if item := findMenuItem(view.Submenu, "Toggle Sidebar"); item == nil || item.Accelerator != "CmdOrCtrl+B" {
		t.Fatalf("Toggle Sidebar accelerator = %+v", item)
	}
	if !app.sidebarCollapsed.Peek() {
		findMenuItem(view.Submenu, "Toggle Sidebar").Click(nil, nil)
		if !app.sidebarCollapsed.Peek() {
			t.Fatal("Toggle Sidebar menu action did not collapse the sidebar")
		}
	}
	if len(window.Submenu) == 0 {
		t.Fatal("Window menu is empty")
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
