// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func gridLayout() *wavesrv.LayoutNode {
	leaf := func(id, block string) *wavesrv.LayoutNode {
		return &wavesrv.LayoutNode{ID: id, FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: block}}
	}
	return &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{
				ID: "col-left", FlexDirection: "column", Size: 10,
				Children: []*wavesrv.LayoutNode{leaf("l1", "b-l1"), leaf("l2", "b-l2")},
			},
			{
				ID: "col-right", FlexDirection: "column", Size: 10,
				Children: []*wavesrv.LayoutNode{leaf("r1", "b-r1"), leaf("r2", "b-r2")},
			},
		},
	}
}

func TestPaneNeighborDirections(t *testing.T) {
	root := gridLayout()
	cases := []struct {
		from, direction, want string
	}{
		{"l1", paneDirectionRight, "r1"},
		{"r1", paneDirectionLeft, "l1"},
		{"l1", paneDirectionDown, "l2"},
		{"l2", paneDirectionUp, "l1"},
		{"r2", paneDirectionLeft, "l2"},
		{"l2", paneDirectionRight, "r2"},
		{"l1", paneDirectionLeft, ""},
		{"r1", paneDirectionUp, ""},
	}
	for _, tc := range cases {
		if got := paneNeighbor(root, tc.from, tc.direction); got != tc.want {
			t.Errorf("neighbor(%s, %s) = %q, want %q", tc.from, tc.direction, got, tc.want)
		}
	}
}

func TestFocusedLeafAndTermBlockMeta(t *testing.T) {
	snap := &wavesrv.Snapshot{
		Layout: &wavesrv.LayoutState{
			RootNode: &wavesrv.LayoutNode{
				ID: "root", FlexDirection: "row", Size: 10,
				Children: []*wavesrv.LayoutNode{{ID: "leaf-pane", Data: &wavesrv.LayoutData{BlockID: "pane-1"}}},
			},
			FocusedNodeID: "leaf-pane",
		},
		Blocks: map[string]*wavesrv.Block{
			"pane-1": {
				OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "term-b"},
				SubBlockIDs: []string{"term-a", "term-b"},
			},
			"term-a": {OID: "term-a", Meta: map[string]any{"view": "term", "cmd:cwd": "/old"}},
			"term-b": {
				OID:  "term-b",
				Meta: map[string]any{"view": "term", "controller": "shell", "cmd:cwd": "/work/project", "connection": "ssh://box"},
			},
		},
	}
	leaf := focusedLeafNode(snap, "")
	if leaf == nil || leaf.ID != "leaf-pane" {
		t.Fatalf("focused leaf = %+v", leaf)
	}
	if got := focusedActiveBlockID(snap, ""); got != "term-b" {
		t.Fatalf("focused active block = %q", got)
	}
	if got := focusedActiveBlockID(snap, "missing"); got != "term-b" {
		t.Fatalf("fallback active block = %q", got)
	}
	meta := newTermBlockMeta(snap, "")
	if meta["view"] != "term" || meta["controller"] != "shell" {
		t.Fatalf("new block meta = %+v", meta)
	}
	if meta["cmd:cwd"] != "/work/project" || meta["connection"] != "ssh://box" {
		t.Fatalf("new block meta did not inherit terminal context: %+v", meta)
	}
}

func TestSiblingAfterRemoval(t *testing.T) {
	pane := &wavesrv.Block{SubBlockIDs: []string{"a", "b", "c"}}
	if got := siblingAfterRemoval(pane, "a"); got != "b" {
		t.Fatalf("after a = %q", got)
	}
	if got := siblingAfterRemoval(pane, "b"); got != "c" {
		t.Fatalf("after b = %q", got)
	}
	if got := siblingAfterRemoval(pane, "c"); got != "b" {
		t.Fatalf("after c = %q", got)
	}
	if got := siblingAfterRemoval(&wavesrv.Block{SubBlockIDs: []string{"a"}}, "a"); got != "" {
		t.Fatalf("single tab = %q", got)
	}
}

func TestMagnifyToggleUpdatesLayoutAndFocusedPane(t *testing.T) {
	isnapshot := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	isnapshot.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	isnapshot.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(isnapshot)
	app.focusPane("n1")
	app.magnifyToggle()
	next := app.Snapshot.Peek()
	if next == isnapshot || next.Layout.MagnifiedNodeID != "n1" || next.Layout.FocusedNodeID != "n1" {
		t.Fatalf("magnified snapshot = %+v", next.Layout)
	}
	app.magnifyToggle()
	if got := app.Snapshot.Peek().Layout.MagnifiedNodeID; got != "" {
		t.Fatalf("magnify did not clear: %q", got)
	}
}

func TestNativePaneTabsExposeCloseAndAdd(t *testing.T) {
	snap := testSnapshot("pane", map[string]any{"pane:active": "child-1"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{{ID: "leaf", Data: &wavesrv.LayoutData{BlockID: "pane-1"}}},
	}}
	snap.Blocks = map[string]*wavesrv.Block{
		"pane-1": {
			OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "child-1"},
			SubBlockIDs: []string{"child-1", "child-2"},
		},
		"child-1": {OID: "child-1", Meta: map[string]any{"view": "notes", "title": "Left"}},
		"child-2": {OID: "child-2", Meta: map[string]any{"view": "notes", "title": "Right"}},
	}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	for _, label := range []string{"Left", "Right", "Close Left", "Close Right", "New pane tab"} {
		if _, ok := tt.Find(label); !ok {
			t.Errorf("pane control %q missing; texts=%v", label, tt.Texts())
		}
	}
	app.Close()
}

func TestPaneContextMenuOffersLayoutActions(t *testing.T) {
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	if err := tt.RightClick("LeftPane"); err != nil {
		t.Fatalf("right-click pane: %v", err)
	}
	for _, want := range []string{"Split Up", "Split Down", "Split Left", "Split Right", "Magnify Pane", "Close Pane"} {
		if !tt.HasText(want) {
			t.Fatalf("pane menu missing %q; texts=%v", want, tt.Texts())
		}
	}
	prevY := float32(-1)
	for _, label := range []string{"Split Up", "Split Down", "Split Left", "Split Right"} {
		rect, ok := tt.Find(label)
		if !ok {
			t.Fatalf("pane menu split %q missing: %v", label, tt.Texts())
		}
		if prevY >= 0 && rect.Y < prevY {
			t.Errorf("pane menu split %q out of order: y=%v below %v", label, rect.Y, prevY)
		}
		prevY = rect.Y
	}
	app.Close()
}

func TestPaneContextMenuSplitActions(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	defer tt.Close()
	tt.Frame()

	for _, tc := range []struct{ label, action string }{
		{"Split Up", "splitup"},
		{"Split Down", "splitdown"},
		{"Split Left", "splitleft"},
		{"Split Right", "splitright"},
	} {
		if err := tt.RightClick("LeftPane"); err != nil {
			t.Fatalf("right-click pane for %s: %v", tc.label, err)
		}
		if !tt.HasText(tc.label) {
			t.Fatalf("pane menu missing %q: %v", tc.label, tt.Texts())
		}
		before := len(fake.callsOf("createblock"))
		if err := tt.Click(tc.label); err != nil {
			t.Fatalf("choose %s: %v", tc.label, err)
		}
		waitForShellTest(t, tc.label+" createblock", func() bool {
			return len(fake.callsOf("createblock")) > before
		})
		payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[before].Data)
		if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != tc.action {
			t.Fatalf("menu %s split = tab %q block %q action %q, want tab-1 block-1 %q",
				tc.label, payload.TabID, payload.TargetBlockID, payload.TargetAction, tc.action)
		}
		tt.Frame()
	}
}

func TestMagnifyShortcutRendersOnlyFocusedLeaf(t *testing.T) {
	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app := NewApp(nil)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	if !tt.HasText("LeftPane") || !tt.HasText("RightPane") {
		t.Fatalf("initial panes missing: %v", tt.Texts())
	}
	tt.Key(ui.Cmd, ui.KeyM)
	tt.Frame()
	if got := app.Snapshot.Peek().Layout.MagnifiedNodeID; got != "n1" {
		t.Fatalf("Cmd+M did not magnify first leaf: %q", got)
	}
	if !tt.HasText("LeftPane") || tt.HasText("RightPane") {
		t.Fatalf("magnified render = %v", tt.Texts())
	}
	app.Close()
}

func TestDefaultNewBlockViewMappingAndMeta(t *testing.T) {
	cases := map[string]string{
		"":              "term",
		"term":          "term",
		"terminal":      "term",
		"web":           "web",
		"browser":       "web",
		"preview":       "preview",
		"files":         "preview",
		"waveconfig":    "waveconfig",
		"settings":      "waveconfig",
		"sysinfo":       "sysinfo",
		"processviewer": "processviewer",
		"processes":     "processviewer",
		"help":          "help",
		"tips":          "tips",
		"launcher":      "term",
		"unknown":       "term",
	}
	for raw, want := range cases {
		if got := defaultNewBlockViewFor(raw); got != want {
			t.Errorf("defaultNewBlockViewFor(%q) = %q, want %q", raw, got, want)
		}
	}

	snap := &wavesrv.Snapshot{
		Layout: &wavesrv.LayoutState{
			RootNode: &wavesrv.LayoutNode{
				ID: "root", FlexDirection: "row", Size: 10,
				Children: []*wavesrv.LayoutNode{{ID: "leaf", Data: &wavesrv.LayoutData{BlockID: "term-1"}}},
			},
			FocusedNodeID: "leaf",
		},
		Blocks: map[string]*wavesrv.Block{
			"term-1": {
				OID:  "term-1",
				Meta: map[string]any{"view": "term", "controller": "shell", "cmd:cwd": "/work", "connection": "ssh://box"},
			},
		},
	}
	app := NewApp(nil)
	defer app.Close()
	app.HomeDir = t.TempDir()
	app.applyFullConfig(map[string]any{"app:defaultnewblock": "preview"}, "", "")
	meta := app.newDefaultBlockMeta(snap, "")
	if meta["view"] != "preview" || meta["file"] != app.HomeDir {
		t.Fatalf("preview default meta = %v", meta)
	}
	app.applyFullConfig(map[string]any{"app:defaultnewblock": "term"}, "", "")
	meta = app.newDefaultBlockMeta(snap, "")
	if meta["view"] != "term" || meta["controller"] != "shell" || meta["cmd:cwd"] != "/work" || meta["connection"] != "ssh://box" {
		t.Fatalf("terminal default meta = %v", meta)
	}
	app.applyFullConfig(map[string]any{"app:defaultnewblock": "launcher"}, "", "")
	meta = app.newDefaultBlockMeta(snap, "")
	if meta["view"] != "term" || meta["controller"] != "shell" {
		t.Fatalf("unknown default meta fallback = %v", meta)
	}
	if meta := app.blockMetaForView(snap, "", "waveconfig"); meta["view"] != "waveconfig" {
		t.Fatalf("settings meta = %v", meta)
	}
	if meta := app.blockMetaForView(snap, "", "sysinfo"); meta["view"] != "sysinfo" {
		t.Fatalf("sysinfo meta = %v", meta)
	}
	if meta := app.blockMetaForView(snap, "", "processviewer"); meta["view"] != "processviewer" {
		t.Fatalf("processviewer meta = %v, want processviewer", meta)
	}
	if meta := app.blockMetaForView(snap, "", "help"); meta["view"] != "help" {
		t.Fatalf("help meta = %v", meta)
	}
}

func TestWebBlockUsesConfiguredHomepageAndLocaleSearch(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{
		"app:language":      "zh-CN",
		"web:defaulturl":    "https://example.test/home",
		"web:defaultsearch": "https://www.google.com/search?q={query}",
	}, "", "")
	meta := app.blockMetaForView(nil, "", "web")
	if meta["view"] != "web" || meta["url"] != "https://example.test/home" {
		t.Fatalf("web block meta = %+v", meta)
	}
	if got := app.browserSearchTemplate(); !strings.Contains(got, "bing.com") {
		t.Fatalf("Chinese default search = %q, want Bing", got)
	}
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	if got := app.browserSearchTemplate(); !strings.Contains(got, "google.com") {
		t.Fatalf("English default search = %q, want Google", got)
	}
	app.applyFullConfig(map[string]any{"web:defaultsearch": "https://search.example/?q={query}"}, "", "")
	if got := app.browserSearchTemplate(); got != "https://search.example/?q={query}" {
		t.Fatalf("custom search template = %q", got)
	}
}
