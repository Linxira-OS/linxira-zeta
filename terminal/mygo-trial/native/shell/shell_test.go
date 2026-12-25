// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
	"golang.org/x/net/websocket"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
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
	for _, want := range []string{"Main", "Work", "Scratch"} {
		if !tt.HasText(want) {
			t.Errorf("native shell missing %q; texts=%v", want, tt.Texts())
		}
	}
	if _, ok := tt.Find("Workspace: Main"); !ok {
		t.Errorf("workspace menu button missing; texts=%v", tt.Texts())
	}
	for _, rail := range []string{"Terminal", "Files", "Web", "System Info", "Resource Manager", "Git", "Settings"} {
		if _, ok := tt.Find(rail); !ok {
			t.Errorf("right rail entry %q missing; texts=%v", rail, tt.Texts())
		}
	}
	if tt.HasText("notes") || tt.HasExactText("block") {
		t.Errorf("generic placeholder leaked internal kind label: %v", tt.Texts())
	}
	if !tt.HasText("This view is not available in the native host yet.") {
		t.Errorf("generic placeholder copy missing: %v", tt.Texts())
	}
	app.Close()
}

func TestSplitControlLabelsLocalized(t *testing.T) {
	cases := []struct {
		key     i18n.Key
		english string
		chinese string
	}{
		{i18n.ChromeSplitUp, "Split Up", "向上拆分"},
		{i18n.ChromeSplitDown, "Split Down", "向下拆分"},
		{i18n.ChromeSplitLeft, "Split Left", "向左拆分"},
		{i18n.ChromeSplitRight, "Split Right", "向右拆分"},
	}
	for _, tc := range cases {
		if got := i18n.T(i18n.LocaleEnglish, tc.key); got != tc.english {
			t.Errorf("English %s = %q, want %q", tc.key, got, tc.english)
		}
		if got := i18n.T(i18n.LocaleChinese, tc.key); got != tc.chinese {
			t.Errorf("Chinese %s = %q, want %q", tc.key, got, tc.chinese)
		}
	}
}

func TestDefaultTabNamesReflectFocusedBlock(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	snap := testSnapshot("sysinfo", nil)
	if got := app.displayTabName(TabEntry{ID: "tab-1", Name: "T1"}, snap); got != "System Info" {
		t.Fatalf("active T1 label = %q, want System Info", got)
	}
	if got := app.displayTabName(TabEntry{ID: "tab-2", Name: "T2"}, snap); got != "Terminal 2" {
		t.Fatalf("inactive T2 label = %q, want Terminal 2", got)
	}
	if got := app.displayTabName(TabEntry{ID: "tab-1", Name: "Work"}, snap); got != "Work" {
		t.Fatalf("custom tab name changed to %q", got)
	}
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	if got := app.displayTabName(TabEntry{ID: "tab-1", Name: "T1"}, snap); got != "系统信息" {
		t.Fatalf("localized active T1 label = %q, want 系统信息", got)
	}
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

type shellRPCCall struct {
	Command string
	Data    json.RawMessage
}

type shellRPCFake struct {
	mu             sync.Mutex
	calls          []shellRPCCall
	handler        func(cmd string, raw json.RawMessage) (any, error)
	serviceHandler func(service, method string, args []json.RawMessage) (any, error)
	fileHandler    http.HandlerFunc
}

// setFileHandler serves the app's `/wave/file` terminal stream from the same
// fake server that carries its RPC websocket, so a test can count or pace
// stream polls.
func (f *shellRPCFake) setFileHandler(h http.HandlerFunc) {
	f.mu.Lock()
	f.fileHandler = h
	f.mu.Unlock()
}

func (f *shellRPCFake) callsOf(command string) []shellRPCCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []shellRPCCall
	for _, call := range f.calls {
		if call.Command == command {
			out = append(out, call)
		}
	}
	return out
}

func (f *shellRPCFake) callCommands() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]string, 0, len(f.calls))
	for _, call := range f.calls {
		out = append(out, call.Command)
	}
	return out
}

func newShellRPCFake(t *testing.T, handler func(cmd string, raw json.RawMessage) (any, error)) (*shellRPCFake, *wavesrv.Client, *wavesrv.RPC) {
	t.Helper()
	fake := &shellRPCFake{handler: handler}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/wave/service" {
			var req struct {
				Service string            `json:"service"`
				Method  string            `json:"method"`
				Args    []json.RawMessage `json:"args"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			fake.mu.Lock()
			h := fake.serviceHandler
			fake.mu.Unlock()
			reply := map[string]any{}
			if h == nil {
				reply["error"] = "unexpected service call"
			} else if data, err := h(req.Service, req.Method, req.Args); err != nil {
				reply["error"] = err.Error()
			} else {
				reply["success"] = true
				if data != nil {
					raw, err := json.Marshal(data)
					if err != nil {
						http.Error(w, err.Error(), http.StatusInternalServerError)
						return
					}
					reply["data"] = json.RawMessage(raw)
				}
			}
			_ = json.NewEncoder(w).Encode(reply)
			return
		}
		if r.URL.Path == "/wave/file" {
			fake.mu.Lock()
			h := fake.fileHandler
			fake.mu.Unlock()
			if h != nil {
				h(w, r)
				return
			}
			http.NotFound(w, r)
			return
		}
		if r.URL.Path != "/ws" {
			http.NotFound(w, r)
			return
		}
		websocket.Handler(func(ws *websocket.Conn) {
			defer ws.Close()
			for {
				var env struct {
					WSCommand string          `json:"wscommand"`
					Message   json.RawMessage `json:"message"`
				}
				if err := websocket.JSON.Receive(ws, &env); err != nil {
					return
				}
				var msg struct {
					Command string          `json:"command"`
					ReqID   string          `json:"reqid"`
					Data    json.RawMessage `json:"data"`
				}
				if err := json.Unmarshal(env.Message, &msg); err != nil {
					return
				}
				if msg.Command == "routeannounce" || msg.ReqID == "" {
					continue
				}
				fake.mu.Lock()
				fake.calls = append(fake.calls, shellRPCCall{Command: msg.Command, Data: append(json.RawMessage(nil), msg.Data...)})
				h := fake.handler
				fake.mu.Unlock()
				reply := map[string]any{
					"command": msg.Command, "resid": msg.ReqID, "source": "wavesrv",
				}
				var result any
				var err error
				if h != nil {
					result, err = h(msg.Command, msg.Data)
				}
				if err != nil {
					reply["error"] = err.Error()
				} else if result != nil {
					raw, err := json.Marshal(result)
					if err != nil {
						return
					}
					reply["data"] = json.RawMessage(raw)
				}
				rawReply, err := json.Marshal(reply)
				if err != nil {
					return
				}
				if err := websocket.JSON.Send(ws, map[string]any{
					"eventtype": "rpc", "data": json.RawMessage(rawReply),
				}); err != nil {
					return
				}
			}
		}).ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	client := wavesrv.NewClient(u, u, "key")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := client.Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatalf("dial fake rpc: %v", err)
	}
	t.Cleanup(func() { _ = rpc.Close() })
	return fake, client, rpc
}

func attachShellRPC(app *App, client *wavesrv.Client, rpc *wavesrv.RPC) {
	app.Client = client
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()
}

func waitForShellTest(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// waitForShellRPCIdle waits for a quiet window with no new fake RPCs, so a
// delayed mount-time controllerresync cannot be mistaken for a later action's
// call ordering.
func waitForShellRPCIdle(t *testing.T, fake *shellRPCFake) {
	t.Helper()
	last := -1
	stable := time.Now()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		n := len(fake.callCommands())
		if n == last && time.Since(stable) >= 150*time.Millisecond {
			return
		}
		if n != last {
			last = n
			stable = time.Now()
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("RPC calls never went idle (%d calls)", last)
}

func waitForShellTestUI(t *testing.T, tt *ui.Tester, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		tt.Frame()
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// openAddMenu rests the pointer on the + tab control until
// app:addmenuhoverdelay elapses and the block panel opens. A click on + now
// creates a tab, so tests that need the panel hover instead.
func openAddMenu(t *testing.T, tt *ui.Tester) {
	t.Helper()
	if err := tt.Hover("New tab"); err != nil {
		t.Fatalf("hover new-tab control: %v", err)
	}
	waitForShellTestUI(t, tt, "add menu", func() bool { return tt.HasText("New block") })
}

func TestSettingsDialogShowsHumanLabelsAndSaves(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{
				"settings": map[string]any{
					"app:language":             "en",
					"agent:renderer":           "tui",
					"app:defaultnewblock":      "term",
					"term:scrollback":          float64(3000),
					"term:disableinlineimages": true,
					"unknown:raw_key":          "hidden",
				},
				"version":   "1.2.3",
				"buildtime": "2026-12-01",
			}, nil
		case "setconfig":
			return nil, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	defer tt.Close()
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()

	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && len(st.initial) > 0
	})
	tt.Frame()
	for _, want := range []string{
		"Settings", "Terminal and Zeta Code preferences", "TERMINAL", "ZETA CODE",
		"General", "Language", "Start at login", "Close window to tray",
	} {
		if !tt.HasText(want) {
			t.Errorf("settings dialog missing %q; texts=%v", want, tt.Texts())
		}
	}
	for _, forbidden := range []string{"app:language", "term:scrollback", "term:disableinlineimages", "unknown:raw_key"} {
		if tt.HasText(forbidden) {
			t.Errorf("settings dialog leaked raw key %q; texts=%v", forbidden, tt.Texts())
		}
	}
	if err := tt.Click("Terminal"); err != nil {
		t.Fatalf("open terminal section: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"Default shell", "Scrollback lines", "Inline images", "Durable terminal sessions"} {
		if !tt.HasText(want) {
			t.Errorf("terminal section missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Agent"); err != nil {
		t.Fatalf("open Zeta agent section: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Agent rendering") {
		t.Fatalf("Zeta agent section missing Agent rendering: %v", tt.Texts())
	}
	st.values["app:language"].Set(i18n.LocaleChinese)
	st.values["term:scrollback"].Set("4096")
	st.values["agent:renderer"].Set("tsp")
	st.bools["term:disableinlineimages"].Set(true)
	tt.Frame()
	if err := tt.Click("Save settings"); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	waitForShellTestUI(t, tt, "setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	calls := fake.callsOf("setconfig")
	var updates map[string]any
	if err := json.Unmarshal(calls[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v (%s)", err, calls[0].Data)
	}
	if updates["app:language"] != "zh-CN" || updates["agent:renderer"] != "tsp" || updates["term:scrollback"] != float64(4096) {
		t.Fatalf("updates = %v", updates)
	}
	if updates["term:disableinlineimages"] != false {
		t.Fatalf("inverted inline images update = %v, want false", updates["term:disableinlineimages"])
	}
	if _, ok := updates["unknown:raw_key"]; ok {
		t.Fatalf("unknown raw key was overwritten: %v", updates)
	}
	if app.currentLocale() != i18n.LocaleChinese {
		t.Fatalf("locale after save = %q, want zh-CN", app.currentLocale())
	}
	tt.Frame()
	if !tt.HasText("设置") || !tt.HasText("终端与 Zeta Code 偏好设置") {
		t.Fatalf("settings UI did not switch to Chinese: %v", tt.Texts())
	}
	version, buildTime := app.versionInfo()
	if version != "1.2.3" || buildTime != "2026-12-01" {
		t.Fatalf("version info = %q %q", version, buildTime)
	}
}

func TestSettingsNativeTogglesUseHostHooks(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	autostart := false
	closeTray := true
	app.Hooks.Autostart = func() bool { return autostart }
	app.Hooks.SetAutostart = func(v bool) error { autostart = v; return nil }
	app.Hooks.CloseToTray = func() bool { return closeTray }
	app.Hooks.SetCloseToTray = func(v bool) error { closeTray = v; return nil }
	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{}
	st.initSignals()
	app.syncNativeSettingsSignals(st)
	if st.autostart.Peek() || !st.closeToTray.Peek() {
		t.Fatalf("default native toggles = autostart:%v closeToTray:%v", st.autostart.Peek(), st.closeToTray.Peek())
	}
	app.setStartAtLogin(st, true)
	app.setCloseToTray(st, false)
	if !autostart || closeTray {
		t.Fatalf("hook values = autostart:%v closeToTray:%v", autostart, closeTray)
	}
}

func TestSettingsModelsTabEditsAgentConfigFiles(t *testing.T) {
	agentDir := t.TempDir()
	t.Setenv(agentDirEnvKey, agentDir)
	envText := "# provider keys\nPROBE_KEY=" + testEnvValue + "\nEMPTY_KEY=\n"
	if err := os.WriteFile(filepath.Join(agentDir, ".env"), []byte(envText), 0o600); err != nil {
		t.Fatalf("seed .env: %v", err)
	}

	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig", "getglobalconfig":
			return map[string]any{"settings": map[string]any{}}, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	defer tt.Close()
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()

	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading
	})
	tt.Frame()
	if err := tt.Click("Models"); err != nil {
		t.Fatalf("open models section: %v", err)
	}
	waitForShellTestUI(t, tt, "agent config loaded", func() bool {
		return st.agentLoaded && !st.agentLoading
	})
	tt.Frame()
	for _, want := range []string{"models.yml", ".env", "Save files", "Reload", "user-level model configuration files"} {
		if !tt.HasText(want) {
			t.Errorf("models tab missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText(testEnvValue) {
		t.Fatalf(".env value was rendered: %v", tt.Texts())
	}

	// Switch to .env: keys show, values stay masked, the empty one is blank.
	if err := tt.Click(".env"); err != nil {
		t.Fatalf("open .env tab: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"PROBE_KEY=" + envValueMask, "EMPTY_KEY=", "Set"} {
		if !tt.HasText(want) {
			t.Errorf(".env tab missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText(testEnvValue) {
		t.Fatalf(".env tab leaked the value: %v", tt.Texts())
	}

	// Edit models.yml, fill the empty key, and save.
	st.agentTab.Set(agentConfigTabModels)
	st.modelsText.Set("models:\n  - id: local\n")
	tt.Frame()
	if err := tt.Click("Save files"); err != nil {
		t.Fatalf("save files: %v", err)
	}
	waitForShellTestUI(t, tt, "agent config saved", func() bool {
		return st.agentErr == "" && st.agentNotice != "" && !st.modelsDirty.Peek() && !st.envDirty.Peek()
	})
	modelsBytes, err := os.ReadFile(filepath.Join(agentDir, "models.yml"))
	if err != nil {
		t.Fatalf("read models.yml: %v", err)
	}
	if string(modelsBytes) != "models:\n  - id: local\n" {
		t.Fatalf("models.yml = %q", modelsBytes)
	}
	envBytes, err := os.ReadFile(filepath.Join(agentDir, ".env"))
	if err != nil {
		t.Fatalf("read .env: %v", err)
	}
	if string(envBytes) != envText {
		t.Fatalf(".env untouched save changed it: %q, want %q", envBytes, envText)
	}
}

func TestSettingsDialogFallbackFromShortcut(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Key(ui.Cmd, ui.KeyComma)
	tt.Frame()
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("Cmd+, did not open the settings dialog")
	}
	waitForShellTestUI(t, tt, "settings dialog error", func() bool {
		st := app.settingsStates[settingsDialogStateKey]
		return st != nil && st.err != ""
	})
	tt.Frame()
	if !tt.HasText("Settings unavailable") || !tt.HasText("The Terminal service is not ready") {
		t.Fatalf("settings dialog error not shown: %v", tt.Texts())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("close settings dialog: %v", err)
	}
	tt.Frame()
	if app.settingsDialogOpen.Peek() {
		t.Fatal("settings dialog did not close")
	}
}

func TestAppLanguageFromFullConfigAndConfigEvent(t *testing.T) {
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "getfullconfig" {
			return map[string]any{
				"settings":  map[string]any{"app:language": "zh-CN", "agent:renderer": "tsp"},
				"version":   "9.9.9",
				"buildtime": "2026-12-21",
			}, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	reply, err := app.loadFullConfig(ctx, rpc)
	if err != nil {
		t.Fatalf("loadFullConfig: %v", err)
	}
	app.applyFullConfig(reply.Settings, reply.Version, reply.BuildTime)
	if got := app.currentLocale(); got != i18n.LocaleChinese {
		t.Fatalf("locale = %q, want zh-CN", got)
	}
	if version, buildTime := app.versionInfo(); version != "9.9.9" || buildTime != "2026-12-21" {
		t.Fatalf("version info = %q %q", version, buildTime)
	}
	app.applyFullConfig(map[string]any{"app:language": "fr"}, "", "")
	if got := app.currentLocale(); got != i18n.LocaleEnglish {
		t.Fatalf("unknown app:language fallback = %q, want en", got)
	}
	app.applyConfigEvent(wavesrv.WaveEvent{
		Event: "config",
		Data: map[string]any{"fullconfig": map[string]any{
			"settings": map[string]any{"app:language": "zh-CN"},
		}},
	})
	if got := app.currentLocale(); got != i18n.LocaleChinese {
		t.Fatalf("config event locale = %q, want zh-CN", got)
	}

	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	for _, want := range []string{"终端", "文件", "网页", "系统信息", "资源管理器", "设置", "原生宿主尚不支持此视图。"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese chrome missing %q; texts=%v", want, tt.Texts())
		}
	}
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	tt.Frame()
	for _, want := range []string{"Terminal", "Files", "Web", "System Info", "Resource Manager", "Settings", "This view is not available in the native host yet."} {
		if !tt.HasText(want) {
			t.Errorf("English chrome missing after reload %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestOpenSettingsAlwaysOpensDialog(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "left", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "right", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "settings-1"}},
		},
	}}
	snap.Blocks["settings-1"] = &wavesrv.Block{OID: "settings-1", Meta: map[string]any{"view": "waveconfig"}}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if err := tt.Click("Settings"); err != nil {
		t.Fatalf("click settings gear: %v", err)
	}
	tt.Frame()
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("openSettings did not open the unified settings dialog")
	}
}

func TestPerformanceBlockRendersRealSnapshot(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.perfMu.Lock()
	app.perfStarted = true
	app.perfReady = true
	app.perfSnapshot = sysmon.Snapshot{
		TS: 1700000000000,
		CPU: sysmon.CPUMetrics{
			Usage: 25, HasUsage: true, Cores: []float64{10, 40},
			Load1: 0.5, Load5: 0.4, Load15: 0.3, HasLoad: true,
		},
		Memory: sysmon.MemoryMetrics{TotalGB: 16, UsedGB: 4, AvailableGB: 12, Has: true},
		GPUs: []sysmon.GPU{{
			Name: "Test GPU", Usage: 42, HasUsage: true,
			VRAMUsed: 2.5, VRAMTotal: 8, HasVRAM: true,
			TempC: 55, HasTemp: true, FanRPM: 1200, HasFan: true,
		}},
		Fans: []sysmon.FanMetric{{Name: "cpu_fan", RPM: 900}},
		Processes: []sysmon.ProcessInfo{{
			PID: os.Getpid(), Name: "zeta-test", Threads: 7, CPU: 1.5, HasCPU: true, RSSMB: 42.5, HasRSS: true,
		}},
	}
	app.perfMu.Unlock()
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 900)
	defer tt.Close()
	tt.Frame()
	for _, want := range []string{
		"System Info", "Live host, CPU, memory, GPU and clock metrics", "25%",
		"4.0 / 16.0 GB", "Test GPU", "42%", "2.5 / 8.0 GB",
		"1200 RPM", "55°C", "Core 0", "10%",
	} {
		if !tt.HasText(want) {
			t.Errorf("system info view missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("zeta-test") {
		t.Errorf("system info view merged the process table: %v", tt.Texts())
	}
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	tt.Frame()
	for _, want := range []string{"系统信息", "实时主机、CPU、内存、GPU 与时钟指标", "内存", "风扇", "温度"} {
		if !tt.HasText(want) {
			t.Errorf("localized system info view missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestPreviewFallbackLocalized(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.HomeDir = t.TempDir()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	snap := testSnapshot("preview", map[string]any{
		"file": "/remote/project/file.txt", "connection": "ssh:box",
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	for _, want := range []string{"远程预览", "请在已连接的终端或 IDE 中打开远程文件。"} {
		if !tt.HasText(want) {
			t.Errorf("localized remote preview missing %q; texts=%v", want, tt.Texts())
		}
	}
	app.Snapshot.Set(testSnapshot("preview", map[string]any{"file": filepath.Join(t.TempDir(), "missing.txt")}))
	tt.Frame()
	if !tt.HasText("无法预览文件") {
		t.Fatalf("localized preview failure missing: %v", tt.Texts())
	}
}

func TestNewBlockActionsRespectDefaultNewBlock(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	app.applyFullConfig(map[string]any{"app:defaultnewblock": "web"}, "", "")
	dir := t.TempDir()
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch", "cmd:cwd": dir}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1100, 800)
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

	// The right-rail Web entry opens the native browser block.
	if err := tt.Click("Web"); err != nil {
		t.Fatalf("click web rail: %v", err)
	}
	waitForShellTestUI(t, tt, "browser createblock", func() bool { return len(fake.callsOf("createblock")) >= 1 })
	if meta := decodeCreate(0); meta["view"] != "web" {
		t.Fatalf("browser block meta = %v", meta)
	}

	// The right-rail Files entry opens a follow-cwd directory preview
	// rooted at workspaceDir().
	if err := tt.Click("Files"); err != nil {
		t.Fatalf("click files rail: %v", err)
	}
	waitForShellTestUI(t, tt, "preview createblock", func() bool { return len(fake.callsOf("createblock")) >= 2 })
	if meta := decodeCreate(1); meta["view"] != "preview" || meta["file"] != dir || meta["files:followcwd"] != true {
		t.Fatalf("preview block meta = %v, want file %q with files:followcwd", meta, dir)
	}

	// The default New Block action (Cmd+N) must honor app:defaultnewblock=web.
	tt.Key(ui.Cmd, ui.KeyN)
	waitForShellTestUI(t, tt, "default createblock", func() bool { return len(fake.callsOf("createblock")) >= 3 })
	if meta := decodeCreate(2); meta["view"] != "web" {
		t.Fatalf("default block meta = %v, want web", meta)
	}

	// The bottom Settings rail entry opens the unified settings dialog and
	// must not create a block.
	if err := tt.Click("Settings"); err != nil {
		t.Fatalf("click settings rail: %v", err)
	}
	tt.Frame()
	if !app.settingsDialogOpen.Peek() {
		t.Fatal("settings rail did not open the settings dialog")
	}
	if len(fake.callsOf("createblock")) != 3 {
		t.Fatalf("settings rail unexpectedly created a block: %d calls", len(fake.callsOf("createblock")))
	}
	app.closeSettingsDialog()
	tt.Frame()

	// New-block actions live in the add panel after the tabs; Help still
	// creates the native help block.
	openAddMenu(t, tt)
	tt.Hover("New block")
	tt.Frame()
	if err := tt.Click("Help"); err != nil {
		t.Fatalf("click new help block from menu: %v", err)
	}
	waitForShellTestUI(t, tt, "help createblock", func() bool { return len(fake.callsOf("createblock")) >= 4 })
	if meta := decodeCreate(3); meta["view"] != "help" {
		t.Fatalf("help block meta = %v, want help", meta)
	}
}

func TestSettingsSaveValidationAndError(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{
				"settings": map[string]any{"app:language": "en", "term:scrollback": float64(3000)},
			}, nil
		case "setconfig":
			return nil, errors.New("disk full")
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	st := newSettingsState()
	st.loading = false
	st.settings = map[string]any{"app:language": "en", "term:scrollback": float64(3000)}
	st.initSignals()
	st.values["term:scrollback"].Set("not-a-number")
	app.saveSettings(st)
	if st.saveErr != "Invalid number for Scrollback lines" {
		t.Fatalf("invalid number error = %q", st.saveErr)
	}
	if len(fake.callsOf("setconfig")) != 0 {
		t.Fatal("invalid number should not call setconfig")
	}
	st.values["term:scrollback"].Set("4096")
	app.saveSettings(st)
	waitForShellTest(t, "save error", func() bool { return st.saveErr != "" })
	if !strings.Contains(st.saveErr, "Could not save settings") || !strings.Contains(st.saveErr, "disk full") {
		t.Fatalf("save error = %q", st.saveErr)
	}
}
