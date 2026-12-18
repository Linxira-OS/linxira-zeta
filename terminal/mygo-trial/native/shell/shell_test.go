// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func testSnapshot(view string, meta map[string]any) *wavesrv.Snapshot {
	if meta == nil {
		meta = map[string]any{}
	}
	meta["view"] = view
	return &wavesrv.Snapshot{
		WorkspaceID: "ws-1", TabID: "tab-1", WindowID: "win-1",
		Window:    &wavesrv.Window{OID: "win-1", WorkspaceID: "ws-1"},
		Workspace: &wavesrv.Workspace{OID: "ws-1", Name: "Main", TabIDs: []string{"tab-1"}, ActiveTabID: "tab-1"},
		Tab:       &wavesrv.Tab{OID: "tab-1", Name: "Work", BlockIDs: []string{"block-1"}},
		Layout: &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10,
			Children: []*wavesrv.LayoutNode{{ID: "leaf", FlexDirection: "row", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}}},
		}},
		Blocks: map[string]*wavesrv.Block{
			"block-1": {OID: "block-1", Meta: meta},
		},
	}
}

func TestNativeShellRendersWorkspaceAndBlocks(t *testing.T) {
	app := NewApp(nil)
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	for _, want := range []string{"Zeta Terminal", "Main", "Work", "Scratch"} {
		if !tt.HasText(want) {
			t.Errorf("native shell missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasExactText("notes") || tt.HasExactText("block") {
		t.Errorf("generic placeholder leaked internal kind label: %v", tt.Texts())
	}
	if !tt.HasText("This view is not available in the native host yet.") {
		t.Errorf("generic placeholder copy missing: %v", tt.Texts())
	}
	app.Close()
}

func TestNativeShellPreviewBlock(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "note.md")
	if err := os.WriteFile(path, []byte("# Preview\n\nNative **markdown** body."), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	app.HomeDir = dir
	snap := testSnapshot("preview", map[string]any{"file": path, "title": "note.md"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	if !tt.HasText("Native") || !tt.HasText("markdown") {
		t.Fatalf("preview not rendered: %v", tt.Texts())
	}
	if !tt.HasExactText("note.md") {
		t.Fatalf("preview breadcrumb missing file name: %v", tt.Texts())
	}
	if _, ok := tt.Find("Parent folder"); !ok {
		t.Fatal("file preview parent-folder action missing")
	}
	app.Close()
}

func TestNativeShellDirectoryPreview(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "readme.md"), []byte("# readme"), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	app.HomeDir = dir
	snap := testSnapshot("preview", map[string]any{"file": dir, "title": filepath.Base(dir)})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	if tt.HasText("Cannot preview") {
		t.Fatalf("directory fell into unsupported preview: %v", tt.Texts())
	}
	if !tt.HasText("readme.md") {
		t.Fatalf("directory entries missing: %v", tt.Texts())
	}
	if _, ok := tt.Find("Parent folder"); !ok {
		t.Fatal("directory preview parent-folder action missing")
	}
	app.Close()
}

func TestAutomationCommandValidation(t *testing.T) {
	app := NewApp(nil)
	ctx := context.Background()
	cases := []struct {
		command string
		body    string
		want    string
	}{
		{"webselector", `{}`, "blockid, tabid and selector are required"},
		{"webtablist", `{}`, "blockid is required"},
		{"webtabopen", `{}`, "blockid is required"},
		{"webtabclose", `{"blockid":"b"}`, "blockid and tabid are required"},
		{"webtabactivate", `{"blockid":"b"}`, "blockid and tabid are required"},
		{"webtabpersist", `{"blockid":"b"}`, "blockid and tabid are required"},
		{"unknown", `{}`, `command "unknown" not implemented`},
	}
	for _, tc := range cases {
		_, err := app.handleWSHCommand(ctx, tc.command, json.RawMessage(tc.body))
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: err = %v, want %q", tc.command, err, tc.want)
		}
	}
	_, err := app.handleWSHCommand(ctx, "webtablist", json.RawMessage(`{"blockid":"b1"}`))
	if err == nil || !strings.Contains(err.Error(), "browser manager is not ready") {
		t.Errorf("no-window webtablist: err = %v", err)
	}
}

func TestBuildSettingsModel(t *testing.T) {
	var got map[string]string
	model, kinds := buildSettingsModel(map[string]any{
		"agent:renderer": "tsp",
		"flag":           true,
		"max":            float64(12),
		"skip":           map[string]any{},
	}, func(vals map[string]string) { got = vals })
	if !kinds["flag"] || kinds["agent:renderer"] {
		t.Fatalf("kinds = %v", kinds)
	}
	if vals := model.Values(); vals["agent:renderer"] != "tsp" || vals["flag"] != "true" || vals["max"] != "12" {
		t.Fatalf("values = %v", vals)
	}
	if _, ok := model.Values()["skip"]; ok {
		t.Fatal("non-scalar setting should be omitted")
	}
	model.Save()
	if got == nil || got["agent:renderer"] != "tsp" || got["flag"] != "true" {
		t.Fatalf("saved = %v", got)
	}
}

func TestActiveTSPSurfaceAndSnapshotEqual(t *testing.T) {
	snap := tsp.HostSnapshot{
		Active: true, ActiveSurfaceID: "s2", Revision: 3,
		Surfaces: []tsp.Surface{
			{ID: "s1", Kept: true},
			{ID: "s2"},
			{ID: "s3"},
		},
	}
	got := activeTSPSurface(snap)
	if got == nil || got.ID != "s2" {
		t.Fatalf("active surface = %+v", got)
	}
	snap.ActiveSurfaceID = "s1"
	snap.Detached = map[string]string{"s2": "pane-2"}
	if got := activeTSPSurface(snap); got == nil || got.ID != "s3" {
		t.Fatalf("fallback surface = %+v", got)
	}
	snap.Active = false
	if got := activeTSPSurface(snap); got != nil {
		t.Fatalf("inactive snapshot returned %+v", got)
	}
	if !hostSnapshotEqual(tsp.HostSnapshot{Revision: 1}, tsp.HostSnapshot{Revision: 1}) ||
		hostSnapshotEqual(tsp.HostSnapshot{Revision: 1}, tsp.HostSnapshot{Revision: 2}) {
		t.Fatal("hostSnapshotEqual mismatch")
	}
}

func TestApplyLayoutActionsStarterAndSplits(t *testing.T) {
	idx0, idx1 := []int{0}, []int{1}
	state := &wavesrv.LayoutState{PendingActions: []wavesrv.LayoutAction{
		{ActionType: "clear"},
		{ActionType: "insertatindex", BlockID: "pane-1", IndexArr: &idx0, Focused: true},
		{ActionType: "insertatindex", BlockID: "pane-2", IndexArr: &idx1},
	}}
	applyLayoutActions(state, state.PendingActions)
	if state.RootNode == nil || len(state.RootNode.Children) != 2 {
		t.Fatalf("starter layout root = %+v", state.RootNode)
	}
	if findNodeByBlockID(state.RootNode, "pane-1") == nil || findNodeByBlockID(state.RootNode, "pane-2") == nil {
		t.Fatalf("starter leaves missing: %+v", state.RootNode)
	}
	if state.PendingActions != nil || state.FocusedNodeID == "" {
		t.Fatalf("state not finalized: %+v", state)
	}

	// Split the first leaf horizontally: same-direction parent must splice.
	target := findNodeByBlockID(state.RootNode, "pane-1")
	if target == nil {
		t.Fatal("missing pane-1")
	}
	parent := findParentByID(state.RootNode, target.ID)
	before := len(parent.Children)
	state.PendingActions = []wavesrv.LayoutAction{{
		ActionType: "splithorizontal", BlockID: "pane-3", TargetBlockID: "pane-1", Position: "after", Focused: true,
	}}
	applyLayoutActions(state, state.PendingActions)
	if got := findNodeByBlockID(state.RootNode, "pane-3"); got == nil {
		t.Fatal("split target missing")
	}
	if parent != nil && len(parent.Children) < before {
		t.Fatal("split removed children")
	}

	// Replace and delete round-trip.
	state.PendingActions = []wavesrv.LayoutAction{{
		ActionType: "replace", BlockID: "pane-4", TargetBlockID: "pane-2", Focused: true,
	}}
	applyLayoutActions(state, state.PendingActions)
	if findNodeByBlockID(state.RootNode, "pane-2") != nil || findNodeByBlockID(state.RootNode, "pane-4") == nil {
		t.Fatalf("replace failed: %+v", state.RootNode)
	}
	state.PendingActions = []wavesrv.LayoutAction{{ActionType: "delete", BlockID: "pane-4"}}
	applyLayoutActions(state, state.PendingActions)
	if findNodeByBlockID(state.RootNode, "pane-4") != nil {
		t.Fatalf("delete failed: %+v", state.RootNode)
	}
}

func TestShouldBootstrapStarterOnlyOnFreshEmptyClient(t *testing.T) {
	emptySnap := &wavesrv.Snapshot{Tab: &wavesrv.Tab{}, Layout: &wavesrv.LayoutState{}}
	if !shouldBootstrapStarter(wavesrv.InitialView{}, emptySnap) {
		t.Fatal("fresh empty client should bootstrap starter layout")
	}
	if shouldBootstrapStarter(wavesrv.InitialView{TosAgreed: 1}, emptySnap) {
		t.Fatal("agreed client must not re-bootstrap starter layout")
	}
	withBlocks := &wavesrv.Snapshot{Tab: &wavesrv.Tab{BlockIDs: []string{"b1"}}, Layout: &wavesrv.LayoutState{}}
	if shouldBootstrapStarter(wavesrv.InitialView{}, withBlocks) {
		t.Fatal("tab with blocks must not bootstrap starter layout")
	}
	pending := &wavesrv.Snapshot{Tab: &wavesrv.Tab{}, Layout: &wavesrv.LayoutState{
		PendingActions: []wavesrv.LayoutAction{{ActionType: "insert", BlockID: "b1"}},
	}}
	if shouldBootstrapStarter(wavesrv.InitialView{}, pending) {
		t.Fatal("layout with pending actions must not bootstrap starter layout")
	}
}

func TestNativeShellRendersSideBySideLayout(t *testing.T) {
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	// Replace the single-leaf layout with a two-pane row root.
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "sysinfo", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	left, ok1 := tt.Find("LeftPane")
	right, ok2 := tt.Find("RightPane")
	if !ok1 || !ok2 {
		t.Fatalf("panes missing: left=%v right=%v texts=%v", ok1, ok2, tt.Texts())
	}
	if left.X == right.X || left.W < 100 || right.W < 100 {
		t.Fatalf("panes not side by side: left=%+v right=%+v", left, right)
	}
	app.Close()
}

func TestNativeShellRendersSideBySidePanes(t *testing.T) {
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "pane-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "pane-2"}},
		},
	}}
	snap.Blocks = map[string]*wavesrv.Block{
		"pane-1":  {OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "child-1"}, SubBlockIDs: []string{"child-1"}},
		"pane-2":  {OID: "pane-2", Meta: map[string]any{"view": "pane", "pane:active": "child-2"}, SubBlockIDs: []string{"child-2"}},
		"child-1": {OID: "child-1", Meta: map[string]any{"view": "notes", "title": "LeftPane"}},
		"child-2": {OID: "child-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}},
	}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	left, ok1 := tt.Find("LeftPane")
	right, ok2 := tt.Find("RightPane")
	if !ok1 || !ok2 {
		t.Fatalf("panes missing: left=%v right=%v texts=%v", ok1, ok2, tt.Texts())
	}
	if left.X == right.X || left.W < 100 || right.W < 100 {
		t.Fatalf("panes not side by side: left=%+v right=%+v", left, right)
	}
	app.Close()
}

func TestNativeShellNarrowSplit(t *testing.T) {
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "sysinfo", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 600, 400)
	left, ok1 := tt.Find("LeftPane")
	right, ok2 := tt.Find("RightPane")
	if !ok1 || !ok2 {
		t.Fatalf("panes missing: left=%v right=%v texts=%v", ok1, ok2, tt.Texts())
	}
	if left.X == right.X || left.W < 20 || right.W < 20 {
		t.Fatalf("panes not side by side at narrow width: left=%+v right=%+v", left, right)
	}
	app.Close()
}

func TestNativeShellWideHeaderDoesNotStarveSibling(t *testing.T) {
	longTitle := strings.Repeat("W", 200)
	snap := testSnapshot("notes", map[string]any{"title": longTitle})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "sysinfo", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 600, 400)
	right, ok := tt.Find("RightPane")
	if !ok || right.W < 20 {
		t.Fatalf("right pane starved by wide header: ok=%v right=%+v", ok, right)
	}
	app.Close()
}
