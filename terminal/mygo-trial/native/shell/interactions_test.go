// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"path/filepath"
	"slices"
	"sync"
	"testing"

	s "github.com/egoist/mygo/style"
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

func TestShellTiledChromeAndRightRail(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()

	// Tiled is the startup layout and its left rail is closed.
	if app.windowLayout() != layoutTiled || app.leftRailOpen.Peek() {
		t.Fatalf("startup layout = %q railOpen=%v, want tiled and closed", app.windowLayout(), app.leftRailOpen.Peek())
	}
	for _, gone := range []string{"Navigator", "Conversations", "Workspace"} {
		if tt.HasExactText(gone) {
			t.Errorf("closed left rail still shows %q: %v", gone, tt.Texts())
		}
	}
	if _, ok := tt.Find("Show left rail"); !ok {
		t.Fatalf("top chrome has no rail toggle: %v", tt.Texts())
	}
	// The old permanent sidebar and its controls stay gone.
	for _, gone := range []string{
		"Workspaces", "New block", "New browser block",
		"New preview block", "New help block",
	} {
		if tt.HasText(gone) {
			t.Errorf("removed sidebar copy %q still visible: %v", gone, tt.Texts())
		}
	}
	for _, gone := range []string{"Show sidebar", "Collapse sidebar", "Toggle sidebar"} {
		if _, ok := tt.Find(gone); ok {
			t.Errorf("removed sidebar control %q still present", gone)
		}
	}
	// Cmd+B is not a native sidebar shortcut.
	tt.Key(ui.Cmd, ui.KeyB)
	tt.Frame()
	if app.sidebarCollapsed.Peek() {
		t.Fatal("Cmd+B toggled the legacy sidebar state")
	}

	// Workspace name lives in the top-left chrome.
	workspace, ok := tt.Find("Main")
	if !ok {
		t.Fatalf("workspace name missing from chrome: %v", tt.Texts())
	}
	if workspace.X > 260 || workspace.Y > 60 {
		t.Fatalf("workspace name not in top-left chrome: %+v", workspace)
	}
	for _, label := range []string{
		"Minimize window", "Maximize window", "Close window",
		"New tab", "File tree", "Split Up", "Split Down", "Split Left", "Split Right",
		"Search terminal", "Command palette", "App settings", "Notification settings",
	} {
		if _, ok := tt.Find(label); !ok {
			t.Errorf("top chrome control %q missing; texts=%v", label, tt.Texts())
		}
	}
	tabRect, ok := tt.Find("Work")
	if !ok {
		t.Fatalf("top tab missing: %v", tt.Texts())
	}
	addRect, ok := tt.Find("New tab")
	if !ok {
		t.Fatalf("new-tab control missing: %v", tt.Texts())
	}
	if addRect.X < tabRect.X+tabRect.W {
		t.Errorf("add control must follow the tab strip: tab=%+v add=%+v", tabRect, addRect)
	}
	openAddMenu(t, tt)
	if !tt.HasText("Browser") || !tt.HasText("New Notes") || !tt.HasText("New Notebook") || !tt.HasText("Kanban") || !tt.HasText("Canvas") || !tt.HasText("Database") {
		t.Fatalf("hovering add did not open its panel: %v", tt.Texts())
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()

	// Actions keep the requested right-to-left order: files, splits, search,
	// command, settings, notifications, then window controls.
	order := []string{"File tree", "Split Up", "Split Down", "Split Left", "Split Right", "Search terminal", "Command palette", "App settings", "Notification settings", "Minimize window", "Maximize window", "Close window"}
	prevX := float32(-1)
	for _, label := range order {
		rect, ok := tt.Find(label)
		if !ok {
			t.Fatalf("top action %q missing: %v", label, tt.Texts())
		}
		if prevX >= 0 && rect.X < prevX {
			t.Errorf("top action %q moved left of its predecessor: x=%v prev=%v", label, rect.X, prevX)
		}
		prevX = rect.X
	}

	// The command palette and terminal search are real surfaces opened from
	// the top actions.
	if err := tt.Click("Command palette"); err != nil {
		t.Fatalf("open command palette: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Split Right") || !tt.HasText("New tab") {
		t.Fatalf("command palette missing actions: %v", tt.Texts())
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if err := tt.Click("Search terminal"); err != nil {
		t.Fatalf("open terminal search: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Focus a terminal to search its output.") {
		t.Fatalf("terminal search missing hint: %v", tt.Texts())
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()

	// Right widget rail entries in Wave-like order, each in the 48px rail.
	railLabels := []string{"Terminal", "Files", "Web", "System Info", "Resource Manager", "Git", "Settings"}
	prevY := float32(-1)
	for _, label := range railLabels {
		rect, ok := tt.Find(label)
		if !ok {
			t.Errorf("right rail entry %q missing; texts=%v", label, tt.Texts())
			continue
		}
		if rect.X < 1000-theme.RightRailWidth-8 {
			t.Errorf("right rail entry %q not placed in right rail: %+v", label, rect)
		}
		if label != "Settings" {
			if rect.Y < prevY {
				t.Errorf("right rail entry %q out of order: y=%v below %v", label, rect.Y, prevY)
			}
			prevY = rect.Y
		}
	}
	terminal, _ := tt.Find("Terminal")
	settings, _ := tt.Find("Settings")
	if terminal.Y >= settings.Y {
		t.Errorf("settings must sit at the bottom of the rail: terminal=%+v settings=%+v", terminal, settings)
	}

	// Rail labels and tooltips are localized in zh-CN.
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	for _, label := range []string{"终端", "文件", "网页", "系统信息", "资源管理器", "Git", "设置"} {
		if _, ok := tt.Find(label); !ok {
			t.Errorf("localized right rail entry %q missing; texts=%v", label, tt.Texts())
		}
	}
	for _, label := range []string{"向上拆分", "向下拆分", "向左拆分", "向右拆分"} {
		if _, ok := tt.Find(label); !ok {
			t.Errorf("localized split control %q missing; texts=%v", label, tt.Texts())
		}
	}
	app.Close()
}

func TestChromeSplitButtonsIssueAllFourSplits(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"title": "Terminal"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()

	for _, tc := range []struct{ label, action string }{
		{"Split Up", "splitup"},
		{"Split Down", "splitdown"},
		{"Split Left", "splitleft"},
		{"Split Right", "splitright"},
	} {
		before := len(fake.callsOf("createblock"))
		if err := tt.Click(tc.label); err != nil {
			t.Fatalf("click %s: %v", tc.label, err)
		}
		waitForShellTest(t, tc.label+" createblock", func() bool {
			return len(fake.callsOf("createblock")) > before
		})
		payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[before].Data)
		if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != tc.action {
			t.Fatalf("%s split = tab %q block %q action %q, want tab-1 block-1 %q",
				tc.label, payload.TabID, payload.TargetBlockID, payload.TargetAction, tc.action)
		}
		if view, _ := payload.BlockDef.Meta["view"].(string); view != "term" {
			t.Fatalf("%s new block view = %q, want term", tc.label, view)
		}
		tt.Frame()
	}
}

func TestShellTabDragReorders(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "One"}, {ID: "tab-2", Name: "Two"}, {ID: "tab-3", Name: "Three"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	// Wide enough that the three tabs never overflow under the + button on Linux font metrics.
	tt := ui.NewTester(app.View, 1400, 600)
	one, ok1 := tt.Find("One")
	three, ok3 := tt.Find("Three")
	if !ok1 || !ok3 {
		t.Fatalf("tabs missing: one=%v three=%v texts=%v", ok1, ok3, tt.Texts())
	}
	tt.Drag(three.Center(), ui.Point{X: one.X + one.W/4, Y: one.Y + one.H/2})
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
	for _, want := range []string{"Move tab to new window", "Rename tab", "Close tab", "Close other tabs", "New tab"} {
		if !tt.HasText(want) {
			t.Fatalf("tab context menu missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Rename tab"); err != nil {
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
	if !tt.HasText("Close other tabs") {
		t.Fatalf("tab context menu missing close others: %v", tt.Texts())
	}
	if err := tt.Click("Close other tabs"); err != nil {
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
	defer tt.Close()
	tt.Frame()

	if _, ok := tt.Find("Workspace: Main"); !ok {
		t.Fatalf("workspace menu button missing: %v", tt.Texts())
	}
	if err := tt.RightClick("Main"); err != nil {
		t.Fatalf("right-click workspace: %v", err)
	}
	for _, want := range []string{"Switch workspace", "New workspace", "Rename workspace", "Delete workspace"} {
		if !tt.HasText(want) {
			t.Fatalf("workspace context menu missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Rename workspace"); err != nil {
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
	if _, ok := tt.Find("Workspace: Primary"); !ok {
		t.Fatalf("renamed workspace not shown in chrome: %v", tt.Texts())
	}

	// Escape cancels an in-progress rename.
	if err := tt.RightClick("Primary"); err != nil {
		t.Fatalf("right-click renamed workspace: %v", err)
	}
	if err := tt.Click("Rename workspace"); err != nil {
		t.Fatalf("choose rename again: %v", err)
	}
	tt.Frame()
	if got := app.renamingWorkspaceID.Peek(); got != "ws-1" {
		t.Fatalf("second rename state = %q, want ws-1", got)
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if app.renamingWorkspaceID.Peek() != "" {
		t.Fatal("Escape left workspace rename state open")
	}

	// Clicking the workspace name opens the same menu with the saved
	// workspace list.
	if err := tt.Click("Workspace: Primary"); err != nil {
		t.Fatalf("click workspace menu: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Switch workspace") {
		t.Fatalf("clicked workspace menu did not open: %v", tt.Texts())
	}
	tt.Hover("Switch workspace")
	tt.Frame()
	if !tt.HasText("Secondary") {
		t.Fatalf("switch submenu missing saved workspace: %v", tt.Texts())
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()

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
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	if got, want := app.windowTitleFor(snap, list), "Zeta 终端 — Primary"; got != want {
		t.Fatalf("localized windowTitleFor = %q, want %q", got, want)
	}
	if got := windowTitleFor(snap, list); got != "Zeta Terminal — Primary" {
		t.Fatalf("package windowTitleFor changed = %q", got)
	}
	app.Close()
}

type workspaceServiceCall struct {
	service string
	method  string
	args    []json.RawMessage
}

func decodeServiceString(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var out string
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode service arg %s: %v", string(raw), err)
	}
	return out
}

func TestWorkspaceMenuBackendActions(t *testing.T) {
	var mu sync.Mutex
	var calls []workspaceServiceCall
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		mu.Lock()
		calls = append(calls, workspaceServiceCall{
			service: service, method: method,
			args: append([]json.RawMessage(nil), args...),
		})
		mu.Unlock()
		switch {
		case service == "window" && method == "SwitchWorkspace":
			return map[string]any{"oid": "ws-2", "name": "Secondary"}, nil
		case service == "workspace" && method == "CreateWorkspace":
			return "ws-3", nil
		case service == "workspace" && method == "UpdateWorkspace":
			return nil, nil
		case service == "workspace" && method == "DeleteWorkspace":
			return "ws-2", nil
		case service == "workspace" && method == "CreateTab":
			return "tab-2", nil
		default:
			return nil, nil
		}
	}
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main"}, {ID: "ws-2", Name: "Secondary"}})
	tt := ui.NewTester(app.View, 1000, 600)
	defer tt.Close()
	tt.Frame()

	callsOf := func(method string) []workspaceServiceCall {
		mu.Lock()
		defer mu.Unlock()
		var out []workspaceServiceCall
		for _, call := range calls {
			if call.method == method {
				out = append(out, call)
			}
		}
		return out
	}

	if err := tt.RightClick("Main"); err != nil {
		t.Fatalf("right-click workspace: %v", err)
	}
	tt.Hover("Switch workspace")
	tt.Frame()
	if err := tt.Click("Secondary"); err != nil {
		t.Fatalf("switch to Secondary: %v", err)
	}
	waitForShellTest(t, "SwitchWorkspace call", func() bool { return len(callsOf("SwitchWorkspace")) >= 1 })
	switchCalls := callsOf("SwitchWorkspace")
	if len(switchCalls[0].args) < 2 ||
		decodeServiceString(t, switchCalls[0].args[0]) != "win-1" ||
		decodeServiceString(t, switchCalls[0].args[1]) != "ws-2" {
		t.Fatalf("SwitchWorkspace args = %v", switchCalls[0].args)
	}

	// New workspace creates and switches to the new workspace.
	if err := tt.RightClick("Main"); err != nil {
		t.Fatalf("right-click before new: %v", err)
	}
	if err := tt.Click("New workspace"); err != nil {
		t.Fatalf("new workspace: %v", err)
	}
	waitForShellTest(t, "CreateWorkspace call", func() bool {
		return len(callsOf("CreateWorkspace")) >= 1 && len(callsOf("SwitchWorkspace")) >= 2
	})
	createCalls := callsOf("CreateWorkspace")
	if len(createCalls) == 0 || len(createCalls[0].args) == 0 ||
		decodeServiceString(t, createCalls[0].args[0]) != "Workspace" {
		t.Fatalf("CreateWorkspace args = %v", createCalls)
	}

	// Rename updates the backend workspace name.
	if err := tt.RightClick("Main"); err != nil {
		t.Fatalf("right-click before rename: %v", err)
	}
	if err := tt.Click("Rename workspace"); err != nil {
		t.Fatalf("rename workspace: %v", err)
	}
	tt.Frame()
	tt.Key(ui.Cmd, ui.KeyA)
	tt.Type("Primary")
	tt.Key(0, ui.KeyEnter)
	waitForShellTest(t, "UpdateWorkspace call", func() bool { return len(callsOf("UpdateWorkspace")) >= 1 })
	updateCalls := callsOf("UpdateWorkspace")
	if len(updateCalls[0].args) < 2 ||
		decodeServiceString(t, updateCalls[0].args[0]) != "ws-1" ||
		decodeServiceString(t, updateCalls[0].args[1]) != "Primary" {
		t.Fatalf("UpdateWorkspace args = %v", updateCalls[0].args)
	}

	// Delete switches to a remaining workspace and deletes the current one.
	if err := tt.RightClick("Primary"); err != nil {
		t.Fatalf("right-click before delete: %v", err)
	}
	if err := tt.Click("Delete workspace"); err != nil {
		t.Fatalf("delete workspace: %v", err)
	}
	waitForShellTest(t, "DeleteWorkspace call", func() bool { return len(callsOf("DeleteWorkspace")) >= 1 })
	deleteCalls := callsOf("DeleteWorkspace")
	if len(deleteCalls[0].args) < 1 || decodeServiceString(t, deleteCalls[0].args[0]) != "ws-1" {
		t.Fatalf("DeleteWorkspace args = %v", deleteCalls[0].args)
	}
	if len(callsOf("SwitchWorkspace")) < 3 {
		t.Fatalf("delete did not switch to a fallback workspace: %v", callsOf("SwitchWorkspace"))
	}

	// The top chrome + follows the tabs and creates a big tab directly; the
	// add panel (non-terminal blocks) opens only after resting the pointer.
	if err := tt.Click("New tab"); err != nil {
		t.Fatalf("click new tab: %v", err)
	}
	waitForShellTest(t, "CreateTab call", func() bool { return len(callsOf("CreateTab")) >= 1 })
	createTabCalls := callsOf("CreateTab")
	if len(createTabCalls[0].args) < 1 || decodeServiceString(t, createTabCalls[0].args[0]) != "ws-1" {
		t.Fatalf("CreateTab args = %v", createTabCalls[0].args)
	}
}

func TestShellSurfacesRemainOpaque(t *testing.T) {
	styles := map[string]s.Attr{
		"root":       rootStyle,
		"chrome":     chromeBarSolidStyle,
		"right rail": rightRailStyle,
		"add menu":   addBlockPanelStyle,
		"resource":   resourcePopoverStyle,
	}
	for name, attr := range styles {
		if got := s.Resolve(attr).Background(); got.A != 255 {
			t.Errorf("%s background alpha = %d, want opaque 255", name, got.A)
		}
	}
}

func TestRightRailWidgetActions(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	dir := t.TempDir()
	snap := testSnapshot("term", map[string]any{"cmd:cwd": dir, "connection": "ssh://box"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	defer tt.Close()
	tt.Frame()

	decodeCreate := func(index int) map[string]any {
		calls := fake.callsOf("createblock")
		if len(calls) <= index {
			t.Fatalf("createblock call %d missing (have %d)", index, len(calls))
		}
		var payload struct {
			BlockDef struct {
				Meta map[string]any `json:"meta"`
			} `json:"blockdef"`
		}
		if err := json.Unmarshal(calls[index].Data, &payload); err != nil {
			t.Fatalf("decode createblock: %v", err)
		}
		return payload.BlockDef.Meta
	}
	waitCreates := func(n int) {
		waitForShellTestUI(t, tt, "rail createblock", func() bool {
			return len(fake.callsOf("createblock")) >= n
		})
	}

	if err := tt.Click("New terminal block"); err != nil {
		t.Fatalf("terminal rail: %v", err)
	}
	waitCreates(1)
	if meta := decodeCreate(0); meta["view"] != "term" || meta["controller"] != "shell" ||
		meta["cmd:cwd"] != dir || meta["connection"] != "ssh://box" {
		t.Fatalf("terminal rail meta = %v", meta)
	}

	if err := tt.Click("Files"); err != nil {
		t.Fatalf("files rail: %v", err)
	}
	waitCreates(2)
	if meta := decodeCreate(1); meta["view"] != "preview" || meta["file"] != dir || meta["files:followcwd"] != true {
		t.Fatalf("files rail meta = %v, want follow-cwd directory preview at %q", meta, dir)
	}

	if err := tt.Click("Web"); err != nil {
		t.Fatalf("web rail: %v", err)
	}
	waitCreates(3)
	if meta := decodeCreate(2); meta["view"] != "web" {
		t.Fatalf("web rail meta = %v", meta)
	}

	if err := tt.Click("System Info"); err != nil {
		t.Fatalf("sysinfo rail: %v", err)
	}
	waitCreates(4)
	if meta := decodeCreate(3); meta["view"] != "sysinfo" {
		t.Fatalf("sysinfo rail meta = %v", meta)
	}

	if err := tt.Click("Resource Manager"); err != nil {
		t.Fatalf("processviewer rail: %v", err)
	}
	waitCreates(5)
	if meta := decodeCreate(4); meta["view"] != "processviewer" {
		t.Fatalf("resource manager rail meta = %v, want processviewer", meta)
	}

	// Git opens the right-side dock with the existing renderers; it does not
	// create a block.
	beforeGit := len(fake.callsOf("createblock"))
	if err := tt.Click("Git"); err != nil {
		t.Fatalf("git rail: %v", err)
	}
	tt.Frame()
	if !app.gitPaneOpen.Peek() {
		t.Fatal("Git rail did not open the right-side dock")
	}
	for _, want := range []string{"Changes", "Branches", "History", "Diff"} {
		if !tt.HasText(want) {
			t.Fatalf("git dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	if len(fake.callsOf("createblock")) != beforeGit {
		t.Fatal("Git rail unexpectedly created a block")
	}
	if err := tt.Click("Git"); err != nil {
		t.Fatalf("git rail toggle close: %v", err)
	}
	tt.Frame()
	if app.gitPaneOpen.Peek() {
		t.Fatal("second Git rail click did not close the dock")
	}

	// The retired Agents dock is gone. Opening the left rail is a separate
	// surface and never takes the right edge from an open Git dock.
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	if _, ok := tt.Find("Agents"); ok {
		t.Fatal("right rail still has an Agents entry")
	}
	if err := tt.Click("Git"); err != nil {
		t.Fatalf("git rail reopen: %v", err)
	}
	tt.Frame()
	beforeRail := len(fake.callsOf("createblock"))
	if err := tt.Click("Show left rail"); err != nil {
		t.Fatalf("left rail toggle: %v", err)
	}
	waitForShellTestUI(t, tt, "left rail discovery", func() bool {
		return app.leftRail.pageURL.Peek() != ""
	})
	if !app.gitPaneOpen.Peek() {
		t.Fatal("opening the left rail closed the Git dock")
	}
	if len(fake.callsOf("createblock")) != beforeRail {
		t.Fatal("left rail unexpectedly created a block")
	}
	if err := tt.Click("Hide left rail"); err != nil {
		t.Fatalf("left rail close: %v", err)
	}
	tt.Frame()
	if app.leftRailOpen.Peek() {
		t.Fatal("left rail toggle did not close the rail")
	}

	// Settings opens the existing settings surface without creating a block.
	if err := tt.Click("Settings"); err != nil {
		t.Fatalf("settings rail: %v", err)
	}
	tt.Frame()
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("settings rail did not open the settings dialog")
	}
	if len(fake.callsOf("createblock")) != beforeGit {
		t.Fatal("settings rail unexpectedly created a block")
	}
	app.closeSettingsDialog()
	tt.Frame()

	// New-block actions live in the add panel after the tabs; Help still
	// creates the native help block.
	openAddMenu(t, tt)
	tt.Hover("New block")
	tt.Frame()
	if err := tt.Click("Help"); err != nil {
		t.Fatalf("new help block from menu: %v", err)
	}
	waitCreates(6)
	if meta := decodeCreate(5); meta["view"] != "help" {
		t.Fatalf("help block meta = %v, want help", meta)
	}
}

func TestUnsavedWorkspaceMenuOffersOpenAndSave(t *testing.T) {
	var mu sync.Mutex
	var calls []workspaceServiceCall
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		mu.Lock()
		calls = append(calls, workspaceServiceCall{
			service: service, method: method,
			args: append([]json.RawMessage(nil), args...),
		})
		mu.Unlock()
		return nil, nil
	}
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	snap.Workspace.Name = ""
	app.Snapshot.Set(snap)
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Workspace", Active: true}})
	tt := ui.NewTester(app.View, 1000, 600)
	defer tt.Close()
	tt.Frame()

	if err := tt.RightClick("Workspace: Workspace"); err != nil {
		t.Fatalf("right-click unsaved workspace: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"Open workspace", "Save workspace", "New workspace", "Rename workspace", "Delete workspace"} {
		if !tt.HasText(want) {
			t.Fatalf("unsaved workspace menu missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Save workspace"); err != nil {
		t.Fatalf("save workspace: %v", err)
	}
	waitForShellTest(t, "UpdateWorkspace save call", func() bool {
		mu.Lock()
		defer mu.Unlock()
		for _, call := range calls {
			if call.method == "UpdateWorkspace" {
				return true
			}
		}
		return false
	})
	mu.Lock()
	defer mu.Unlock()
	for _, call := range calls {
		if call.method != "UpdateWorkspace" {
			continue
		}
		if len(call.args) < 5 || decodeServiceString(t, call.args[0]) != "ws-1" {
			t.Fatalf("save UpdateWorkspace args = %v", call.args)
		}
		var applyDefaults bool
		if err := json.Unmarshal(call.args[4], &applyDefaults); err != nil {
			t.Fatalf("decode save flag %s: %v", string(call.args[4]), err)
		}
		if !applyDefaults {
			t.Fatalf("save UpdateWorkspace applyDefaults = false")
		}
		return
	}
	t.Fatal("workspace save did not call UpdateWorkspace")
}
