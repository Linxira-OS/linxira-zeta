package shell

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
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

// TestTerminalBlockViewportFitsChrome covers the live-trial defect where the
// terminal view overflowed by the status bar and hairline and the transcript
// appeared to scroll a row on each key: the VT view must stay inside the room
// the fixed chrome leaves, at the bottom of the block.
func TestTerminalBlockViewportFitsChrome(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	const width, height = 900, 520
	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		ui.Column().Style(blockStyle).Children(func() {
			ui.Column().Style(blockContentStyle, s.Align(s.Stretch), s.Overflow(s.Clip)).Children(func() {
				ui.Row().Style(
					s.Width(s.Fill), s.Height(theme.PaneBarHeight), s.Padding(0, theme.SpaceSM),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
					s.Background(theme.ToolbarBg), s.NoShrink(true),
					s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
				).Label("status-bar")
				ui.Column().Style(terminalViewportStyle).Children(func() {
					ui.Column().Style(terminalViewSlotStyle).Children(func() {
						ui.Box().Label("vt-view").Style(s.Width(s.Fill), s.Height(s.Fill))
					})
				})
			})
		})
	}, width, height)
	defer tt.Close()
	tt.Frame()
	bar, ok := tt.Find("status-bar")
	if !ok {
		t.Fatal("status bar missing")
	}
	view, ok := tt.Find("vt-view")
	if !ok {
		t.Fatal("terminal view missing")
	}
	if view.Y < bar.Y+bar.H {
		t.Fatalf("terminal view overlaps the status bar: view %+v, bar %+v", view, bar)
	}
	if view.Y+view.H > height+0.5 {
		t.Fatalf("terminal view overflows the block by %v: %+v", view.Y+view.H-height, view)
	}
	if view.Y+view.H < height-0.5 {
		t.Fatalf("terminal view leaves %v unused rows: %+v", height-(view.Y+view.H), view)
	}
}
