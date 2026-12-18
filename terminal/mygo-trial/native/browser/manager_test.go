// SPDX-License-Identifier: Apache-2.0

package browser

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestTabHandleAndCDPTargetEnrichment(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "target-other", Type: "page", URL: "https://other.test/"},
			{ID: "target-a", Type: "page", URL: "https://a.test/page"},
		})
	}))
	defer srv.Close()

	m := NewManager(nil, "")
	m.SetCDPEndpoint(srv.URL)
	infos := []TabInfo{
		{BlockID: "block-1", TabID: "tab-1", URL: "https://a.test/page"},
	}
	out := m.enrichTabs(context.Background(), "block-1", infos)
	if len(out) != 1 {
		t.Fatalf("infos = %+v", out)
	}
	if out[0].TargetID != "target-a" {
		t.Errorf("TargetID = %q, want target-a", out[0].TargetID)
	}
	if out[0].WebContentsID <= 0 {
		t.Errorf("WebContentsID = %d, want positive stable handle", out[0].WebContentsID)
	}
	if again := tabWebContentsID("block-1", "tab-1"); again != out[0].WebContentsID {
		t.Errorf("tabWebContentsID not stable: %d != %d", again, out[0].WebContentsID)
	}

	// A single available page target is paired even when its URL has not
	// settled yet.
	single := NewManager(nil, "")
	single.SetCDPEndpoint(srv.URL)
	out = single.enrichTabs(context.Background(), "block-1", []TabInfo{
		{BlockID: "block-1", TabID: "tab-2", URL: "about:blank"},
	})
	// The server has two targets, so no ambiguous fallback should be chosen.
	if out[0].TargetID != "" {
		t.Errorf("ambiguous targets should not be assigned: %+v", out[0])
	}
}

func TestCDPTargetURLNormalization(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "target-norm", Type: "page", URL: "https://Example.test/page/"},
		})
	}))
	defer srv.Close()

	m := NewManager(nil, "")
	m.SetCDPEndpoint(srv.URL)
	out := m.enrichTabs(context.Background(), "block-1", []TabInfo{
		{BlockID: "block-1", TabID: "tab-1", URL: "https://example.test/page#section"},
	})
	if out[0].TargetID != "target-norm" {
		t.Fatalf("normalized target match = %+v", out[0])
	}
	m.SetCDPEndpoint("not-a-url")
	if got := m.cdpTargets(context.Background()); len(got) != 0 {
		t.Fatalf("malformed endpoint yielded targets: %+v", got)
	}
}

func TestNoCDPEndpointLeavesTargetEmpty(t *testing.T) {
	m := NewManager(nil, "")
	out := m.enrichTabs(context.Background(), "block-1", []TabInfo{
		{BlockID: "block-1", TabID: "tab-1", URL: "https://example.com/"},
	})
	if out[0].TargetID != "" {
		t.Fatalf("TargetID without endpoint = %q", out[0].TargetID)
	}
	if out[0].WebContentsID <= 0 {
		t.Fatalf("positive handle missing: %+v", out[0])
	}
}

func TestNewBlockStateInitializesLoadingMap(t *testing.T) {
	m := NewManager(nil, t.TempDir())
	st := m.newBlockState("block-1", "https://example.com/")
	if st.loadingByID == nil {
		t.Fatal("loadingByID map must be initialized")
	}
	st.loadingByID["tab-1"] = true
	st.loadingByID["tab-1"] = false
}

func TestBrowserChromeRendersWithSharedWidgets(t *testing.T) {
	m := NewManager(nil, t.TempDir())
	tt := ui.NewTester(func() {
		m.ViewURL("block-1", "https://example.com/docs")
	}, 640, 420)
	if !tt.HasText("example.com") {
		t.Fatalf("browser tab title missing: %v", tt.Texts())
	}
	for _, label := range []string{"Back", "Forward", "Reload / stop"} {
		if _, ok := tt.Find(label); !ok {
			t.Errorf("browser chrome control %q missing", label)
		}
	}
}

func TestBrowserTabDragReorderAndMenu(t *testing.T) {
	m := NewManager(nil, t.TempDir())
	st := m.ensureBlockURLMain("block-1", "https://one.test/")
	added := st.model.Add("https://two.test/", TabAddOptions{})
	if added == nil {
		t.Fatal("add second tab")
	}
	tabs := st.model.Tabs()
	oneTitle, twoTitle := "One", "Two"
	st.model.Update(tabs[0].ID, TabPatch{Title: &oneTitle})
	st.model.Update(tabs[1].ID, TabPatch{Title: &twoTitle})
	st.publish()
	tt := ui.NewTester(func() {
		m.ViewURL("block-1", "https://one.test/")
	}, 640, 420)
	one, ok1 := tt.Find("One")
	two, ok2 := tt.Find("Two")
	if !ok1 || !ok2 {
		t.Fatalf("browser tabs missing: one=%v two=%v texts=%v", ok1, ok2, tt.Texts())
	}
	tt.Drag(two.Center(), ui.Point{X: one.X + 2, Y: one.Y + one.H/2})
	tt.Frame()
	got := st.model.Tabs()
	if len(got) != 2 || got[0].Title != "Two" || got[1].Title != "One" {
		t.Fatalf("reordered browser tabs = %+v", got)
	}
	if err := tt.RightClick("One"); err != nil {
		t.Fatalf("right-click browser tab: %v", err)
	}
	menu := tt.Menu()
	wantMenu := []string{"Close tab", "Close other tabs", "-", "New tab"}
	if len(menu) != len(wantMenu) {
		t.Fatalf("browser tab menu = %v, want %v", menu, wantMenu)
	}
	for i := range wantMenu {
		if menu[i] != wantMenu[i] {
			t.Fatalf("browser tab menu = %v, want %v", menu, wantMenu)
		}
	}
	if err := tt.ChooseMenuItem("Close other tabs"); err != nil {
		t.Fatalf("close other browser tabs: %v", err)
	}
	tt.Frame()
	if got := st.model.Tabs(); len(got) != 1 || got[0].Title != "One" {
		t.Fatalf("tabs after close-other-tabs = %+v", got)
	}
}
