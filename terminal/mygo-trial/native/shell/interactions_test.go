// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestReorderTabs(t *testing.T) {
	tabs := []TabEntry{{ID: "a", Name: "A"}, {ID: "b", Name: "B"}, {ID: "c", Name: "C"}}
	got, ok := reorderTabs(tabs, "c", "a", true)
	if !ok || !equalTabs(got, []TabEntry{{ID: "c", Name: "C"}, {ID: "a", Name: "A"}, {ID: "b", Name: "B"}}) {
		t.Fatalf("move c before a = %+v ok=%v", got, ok)
	}
	got, ok = reorderTabs(tabs, "a", "c", false)
	if !ok || !equalTabs(got, []TabEntry{{ID: "b", Name: "B"}, {ID: "c", Name: "C"}, {ID: "a", Name: "A"}}) {
		t.Fatalf("move a after c = %+v ok=%v", got, ok)
	}
	if _, ok := reorderTabs(tabs, "a", "a", true); ok {
		t.Fatal("moving a tab onto itself must be a no-op")
	}
	if _, ok := reorderTabs(tabs, "missing", "a", true); ok {
		t.Fatal("moving a missing tab must be a no-op")
	}
}

func TestApplySplitPercentPreservesSiblingRatios(t *testing.T) {
	snap := &wavesrv.Snapshot{
		Layout: &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row",
			Children: []*wavesrv.LayoutNode{
				{ID: "a", Size: 10},
				{ID: "b", Size: 10},
				{ID: "c", Size: 10},
			},
		}},
	}
	app := NewApp(nil)
	app.applySplitPercent(snap, "root", 0, 50)
	children := snap.Layout.RootNode.Children
	if children[0].Size <= children[1].Size || children[1].Size != children[2].Size {
		t.Fatalf("outer split did not preserve sibling ratios: %+v", children)
	}
	app.applySplitPercent(snap, "root", 1, 25)
	children = snap.Layout.RootNode.Children
	if children[1].Size >= children[2].Size {
		t.Fatalf("inner split did not resize b/c: %+v", children)
	}
	if total := children[0].Size + children[1].Size + children[2].Size; total < 29.9 || total > 30.1 {
		t.Fatalf("weights lost mass: %+v", children)
	}
}

func TestShellSidebarCollapseShortcutAndDrag(t *testing.T) {
	dir := t.TempDir()
	app := NewApp(nil)
	app.StorageDir = dir
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	if !tt.HasText("Workspaces") {
		t.Fatalf("sidebar not shown initially: %v", tt.Texts())
	}
	// Drag the sidebar divider to the right; the split signal updates.
	tt.Drag(ui.Point{X: theme.SidebarWidth + 0.5, Y: 300}, ui.Point{X: theme.SidebarWidth + 60.5, Y: 300})
	tt.Frame()
	if app.sidebarWidth.Peek() < theme.SidebarWidth+20 {
		t.Fatalf("sidebar drag did not resize: %v", app.sidebarWidth.Peek())
	}
	// Cmd+B toggles collapse; the restore control appears in the tab bar.
	tt.Key(ui.Cmd, ui.KeyB)
	tt.Frame()
	if !app.sidebarCollapsed.Peek() {
		t.Fatal("Cmd+B did not collapse sidebar")
	}
	if tt.HasText("Workspaces") {
		t.Fatalf("collapsed sidebar still shows workspace label: %v", tt.Texts())
	}
	if _, ok := tt.Find("Show sidebar"); !ok {
		t.Fatal("show-sidebar control missing while collapsed")
	}
	if err := tt.Click("Show sidebar"); err != nil {
		t.Fatalf("show sidebar: %v", err)
	}
	tt.Frame()
	if app.sidebarCollapsed.Peek() || !tt.HasText("Workspaces") {
		t.Fatalf("sidebar did not restore: collapsed=%v texts=%v", app.sidebarCollapsed.Peek(), tt.Texts())
	}
	// Collapse via the sidebar button.
	if err := tt.Click("Collapse sidebar"); err != nil {
		t.Fatalf("collapse sidebar: %v", err)
	}
	// Let the debounced prefs write land and verify it round-trips.
	time.Sleep(250 * time.Millisecond)
	path := filepath.Join(dir, "shell-ui.json")
	app2 := NewApp(nil)
	app2.StorageDir = dir
	app2.ensureShellState()
	if !app2.sidebarCollapsed.Peek() || app2.sidebarWidth.Peek() == theme.SidebarWidth {
		t.Fatalf("prefs did not round-trip from %s: width=%v collapsed=%v", path, app2.sidebarWidth.Peek(), app2.sidebarCollapsed.Peek())
	}
	app.Close()
	app2.Close()
}

func TestShellTabDragReorders(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "One"}, {ID: "tab-2", Name: "Two"}, {ID: "tab-3", Name: "Three"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 600)
	one, ok1 := tt.Find("One")
	three, ok3 := tt.Find("Three")
	if !ok1 || !ok3 {
		t.Fatalf("tabs missing: one=%v three=%v texts=%v", ok1, ok3, tt.Texts())
	}
	tt.Drag(three.Center(), ui.Point{X: one.X + 2, Y: one.Y + one.H/2})
	tt.Frame()
	got := app.Tabs.Peek()
	want := []TabEntry{{ID: "tab-3", Name: "Three"}, {ID: "tab-1", Name: "One"}, {ID: "tab-2", Name: "Two"}}
	if !slices.Equal(got, want) {
		t.Fatalf("tab order = %+v, want %+v", got, want)
	}
	app.Close()
}

func TestShellPaneSplitDragUpdatesLayout(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	left, ok1 := tt.Find("LeftPane")
	right, ok2 := tt.Find("RightPane")
	if !ok1 || !ok2 {
		t.Fatalf("panes missing: %v %v", ok1, ok2)
	}
	from := ui.Point{X: (left.X + left.W + right.X) / 2, Y: left.Y + left.H/2}
	tt.Drag(from, ui.Point{X: from.X + 50, Y: from.Y})
	tt.Frame()
	children := snap.Layout.RootNode.Children
	if children[0].Size <= children[1].Size {
		t.Fatalf("pane drag did not resize layout: left=%v right=%v", children[0].Size, children[1].Size)
	}
	if err := tt.Click("LeftPane"); err != nil {
		t.Fatalf("click left pane: %v", err)
	}
	if got := app.focusedNode.Peek(); got != "n1" {
		t.Fatalf("focused pane = %q, want n1", got)
	}
	app.Close()
}

func TestShellTabRenameFlow(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Notes"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main"}})
	tt := ui.NewTester(app.View, 1000, 600)

	tt.Key(0, ui.KeyF2)
	tt.Frame()
	if got := app.renamingTabID.Peek(); got != "tab-1" {
		t.Fatalf("F2 renaming tab = %q, want tab-1", got)
	}
	tt.Key(ui.Cmd, ui.KeyA)
	tt.Type("Focus")
	if got := app.tabRenameDraft.Peek(); got != "Focus" {
		t.Fatalf("rename draft = %q, want Focus", got)
	}
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	if got := app.Tabs.Peek()[0].Name; got != "Focus" {
		t.Fatalf("renamed tab = %q, want Focus", got)
	}
	if app.renamingTabID.Peek() != "" {
		t.Fatal("rename state did not close after submit")
	}

	rect, ok := tt.Find("Notes")
	if !ok {
		t.Fatal("Notes tab not found")
	}
	tt.ClickCount(rect.Center(), 1)
	tt.ClickCount(rect.Center(), 2)
	if got := app.renamingTabID.Peek(); got != "tab-2" {
		t.Fatalf("double-click renaming tab = %q, want tab-2", got)
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if got := app.renamingTabID.Peek(); got != "" {
		t.Fatalf("Escape left rename state %q", got)
	}

	if err := tt.RightClick("Focus"); err != nil {
		t.Fatalf("right-click tab: %v", err)
	}
	if got := tt.Menu(); !slices.Contains(got, "Rename tab") || !slices.Contains(got, "Close tab") {
		t.Fatalf("tab context menu = %v", got)
	}
	if err := tt.ChooseMenuItem("Rename tab"); err != nil {
		t.Fatalf("choose rename tab: %v", err)
	}
	tt.Frame()
	if got := app.renamingTabID.Peek(); got != "tab-1" {
		t.Fatalf("menu rename tab = %q, want tab-1", got)
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if err := tt.RightClick("Focus"); err != nil {
		t.Fatalf("right-click tab again: %v", err)
	}
	if got := tt.Menu(); !slices.Contains(got, "Close other tabs") {
		t.Fatalf("tab context menu missing close others: %v", got)
	}
	if err := tt.ChooseMenuItem("Close other tabs"); err != nil {
		t.Fatalf("choose close other tabs: %v", err)
	}
	tt.Frame()
	if got := app.Tabs.Peek(); len(got) != 1 || got[0].ID != "tab-1" {
		t.Fatalf("tabs after close others = %+v", got)
	}
	app.Close()
}

func TestShellWorkspaceActionsAndRename(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main"}, {ID: "ws-2", Name: "Secondary"}})
	tt := ui.NewTester(app.View, 1000, 600)

	if _, ok := tt.Find("New workspace"); !ok {
		t.Fatal("new-workspace button missing")
	}
	if err := tt.RightClick("Main"); err != nil {
		t.Fatalf("right-click workspace: %v", err)
	}
	if got := tt.Menu(); !slices.Equal(got, []string{"Rename workspace", "Delete workspace"}) {
		t.Fatalf("workspace context menu = %v", got)
	}
	if err := tt.ChooseMenuItem("Rename workspace"); err != nil {
		t.Fatalf("choose rename workspace: %v", err)
	}
	tt.Frame()
	if got := app.renamingWorkspaceID.Peek(); got != "ws-1" {
		t.Fatalf("renaming workspace = %q, want ws-1", got)
	}
	tt.Key(ui.Cmd, ui.KeyA)
	tt.Type("Primary")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	list := app.Workspaces.Peek()
	if len(list) != 2 || list[0].Name != "Primary" || list[1].Name != "Secondary" {
		t.Fatalf("workspaces after rename = %+v", list)
	}
	if app.renamingWorkspaceID.Peek() != "" {
		t.Fatal("workspace rename state did not close")
	}

	rect, ok := tt.Find("Secondary")
	if !ok {
		t.Fatal("Secondary workspace not found")
	}
	tt.ClickCount(rect.Center(), 1)
	tt.ClickCount(rect.Center(), 2)
	if got := app.renamingWorkspaceID.Peek(); got != "ws-2" {
		t.Fatalf("double-click renaming workspace = %q, want ws-2", got)
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if app.renamingWorkspaceID.Peek() != "" {
		t.Fatal("Escape left workspace rename state open")
	}

	got := nextWorkspaceName([]WorkspaceEntry{{ID: "a", Name: "Workspace"}, {ID: "b", Name: "workspace 2"}})
	if got != "Workspace 3" {
		t.Fatalf("nextWorkspaceName = %q, want Workspace 3", got)
	}
	if got := nextWorkspaceName(nil); got != "Workspace" {
		t.Fatalf("nextWorkspaceName(empty) = %q", got)
	}

	if got, want := windowTitleFor(snap, list), "Zeta Terminal — Primary"; got != want {
		t.Fatalf("windowTitleFor = %q, want %q", got, want)
	}
	if got := windowTitleFor(nil, list); got != "Zeta Terminal" {
		t.Fatalf("windowTitleFor(nil) = %q", got)
	}
	app.Close()
}
