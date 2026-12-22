package shell

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/egoist/mygo/ui"
)

func TestTerminalPaneDoesNotFillSibling(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	u, _ := url.Parse(srv.URL)
	app := NewApp(wavesrv.NewClient(u, u, "k"))
	app.HomeDir = t.TempDir()
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "sysinfo", "title": "RightPane"}}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 472, 312)
	right, ok := tt.Find("RightPane")
	if !ok || right.W < 20 {
		t.Fatalf("right pane missing/starved: ok=%v right=%+v", ok, right)
	}
	// The right rail shows the "Terminal" entry and the native terminal view
	// can expose its own "Terminal" accessibility label; the terminal block
	// must not add another generic kind/title header.
	terminalTexts := 0
	for _, text := range tt.Texts() {
		if strings.EqualFold(strings.TrimSpace(text), "terminal") {
			terminalTexts++
		}
	}
	if terminalTexts > 2 {
		t.Fatalf("terminal block leaked generic kind/title chrome: %q", tt.Texts())
	}
	app.Close()
}
