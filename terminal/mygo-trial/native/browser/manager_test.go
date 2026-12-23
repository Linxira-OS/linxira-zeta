// SPDX-License-Identifier: Apache-2.0

package browser

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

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
	single.cdpPollTimeout = 100 * time.Millisecond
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

func newCDPTestManager(t *testing.T, handler http.HandlerFunc) *Manager {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	m := NewManager(nil, t.TempDir())
	m.SetCDPEndpoint(srv.URL)
	m.cdpPollInterval = time.Millisecond
	m.cdpPollTimeout = 100 * time.Millisecond
	return m
}

func TestDelayedCDPTargetIsPolledOnListAndOpen(t *testing.T) {
	var listCalls atomic.Int32
	m := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		if listCalls.Add(1) < 3 {
			_ = json.NewEncoder(w).Encode([]cdpTarget{})
			return
		}
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "target-delayed", Type: "page", URL: "https://delayed.test/page"},
		})
	})
	m.cdpPollTimeout = 500 * time.Millisecond
	m.ensureBlockURLMain("block-1", "https://delayed.test/page")
	out := m.ListTabs("block-1")
	if len(out) != 1 || out[0].TargetID != "target-delayed" {
		t.Fatalf("delayed ListTabs target = %+v (calls=%d)", out, listCalls.Load())
	}
	if listCalls.Load() < 3 {
		t.Fatalf("ListTabs did not poll delayed target: calls=%d", listCalls.Load())
	}

	var openCalls atomic.Int32
	openMgr := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		if openCalls.Add(1) < 3 {
			_ = json.NewEncoder(w).Encode([]cdpTarget{})
			return
		}
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "target-open", Type: "page", URL: "https://open.test/"},
		})
	})
	openMgr.cdpPollTimeout = 500 * time.Millisecond
	// OpenTab enriches the newly created tab with enrichTabs (bounded polling).
	out = openMgr.enrichTabs(context.Background(), "block-open", []TabInfo{
		{BlockID: "block-open", TabID: "tab-open", URL: "https://open.test/"},
	})
	if len(out) != 1 || out[0].TargetID != "target-open" {
		t.Fatalf("delayed open target = %+v (calls=%d)", out, openCalls.Load())
	}
}

func TestDuplicateURLTargetsAreDeterministicAndClaimed(t *testing.T) {
	var mu sync.Mutex
	targets := []cdpTarget{
		{ID: "target-b", Type: "page", URL: "https://dup.test/"},
		{ID: "target-c", Type: "page", URL: "https://dup.test/"},
		{ID: "target-a", Type: "page", URL: "https://dup.test/"},
	}
	m := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/json/list" {
			http.NotFound(w, r)
			return
		}
		mu.Lock()
		list := append([]cdpTarget(nil), targets...)
		mu.Unlock()
		_ = json.NewEncoder(w).Encode(list)
	})
	m.cdpPollTimeout = 100 * time.Millisecond
	st := m.ensureBlockURLMain("block-1", "https://dup.test/")
	if added := st.model.Add("https://dup.test/", TabAddOptions{}); added == nil {
		t.Fatal("add duplicate tab")
	}
	out := m.ListTabs("block-1")
	if len(out) != 2 {
		t.Fatalf("duplicate tabs = %+v", out)
	}
	if out[0].TargetID != "target-a" || out[1].TargetID != "target-b" {
		t.Fatalf("duplicate URL assignment = %q %q, want target-a target-b", out[0].TargetID, out[1].TargetID)
	}

	mu.Lock()
	targets = []cdpTarget{targets[2], targets[0], targets[1]}
	mu.Unlock()
	again := m.ListTabs("block-1")
	if again[0].TargetID != out[0].TargetID || again[1].TargetID != out[1].TargetID {
		t.Fatalf("assignment drifted after target reorder: %+v -> %+v", out, again)
	}

	m.ensureBlockURLMain("block-2", "https://dup.test/")
	other := m.ListTabs("block-2")
	if len(other) != 1 || other[0].TargetID != "target-c" {
		t.Fatalf("second block stole or missed target: %+v", other)
	}
}

func TestForeignAndUnclaimedTargetsAreNotAssigned(t *testing.T) {
	m := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "foreign-page", Type: "page", URL: "https://foreign.test/"},
		})
	})
	m.cdpPollTimeout = 100 * time.Millisecond
	m.ensureBlockURLMain("block-1", "https://ours.test/page")
	if out := m.ListTabs("block-1"); len(out) != 1 || out[0].TargetID != "" {
		t.Fatalf("foreign concrete target was assigned: %+v", out)
	}

	nonPage := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "worker", Type: "service_worker", URL: "https://ours.test/page"},
			{ID: "browser", Type: "browser", URL: "https://ours.test/page"},
			{ID: "devtools", Type: "page", URL: "devtools://devtools/bundled/inspector.html"},
		})
	})
	nonPage.cdpPollTimeout = 100 * time.Millisecond
	nonPage.ensureBlockURLMain("block-1", "https://ours.test/page")
	if out := nonPage.ListTabs("block-1"); len(out) != 1 || out[0].TargetID != "" {
		t.Fatalf("non-page/foreign scheme target was assigned: %+v", out)
	}

	unsettled := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "blank-target", Type: "page", URL: "about:blank"},
		})
	})
	unsettled.cdpPollTimeout = 100 * time.Millisecond
	unsettled.ensureBlockURLMain("block-1", "https://ours.test/page")
	if out := unsettled.ListTabs("block-1"); len(out) != 1 || out[0].TargetID != "blank-target" {
		t.Fatalf("single unsettled target was not paired: %+v", out)
	}
}

func TestLinuxNoCDPEndpointFallbackStaysImmediate(t *testing.T) {
	m := NewManager(nil, t.TempDir())
	m.cdpPollInterval = time.Millisecond
	m.cdpPollTimeout = 5 * time.Second
	m.ensureBlockURLMain("block-1", "https://example.com/")
	start := time.Now()
	out := m.ListTabs("block-1")
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("no endpoint waited for polling: %v", elapsed)
	}
	if len(out) != 1 || out[0].TargetID != "" || out[0].WebContentsID <= 0 {
		t.Fatalf("no-endpoint tab info = %+v", out)
	}
	m.SetCDPEndpoint("not-a-url")
	if out := m.ListTabs("block-1"); len(out) != 1 || out[0].TargetID != "" {
		t.Fatalf("malformed endpoint tab info = %+v", out)
	}
}

func TestConcurrentListTabsClaimsDistinctTargets(t *testing.T) {
	m := newCDPTestManager(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]cdpTarget{
			{ID: "target-2", Type: "page", URL: "https://race.test/"},
			{ID: "target-1", Type: "page", URL: "https://race.test/"},
		})
	})
	m.cdpPollTimeout = 100 * time.Millisecond
	m.ensureBlockURLMain("block-1", "https://race.test/")
	m.ensureBlockURLMain("block-2", "https://race.test/")
	results := make([][]TabInfo, 2)
	var wg sync.WaitGroup
	for i := range 2 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i] = m.ListTabs([]string{"block-1", "block-2"}[i])
		}(i)
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, result := range results {
		if len(result) != 1 || result[0].TargetID == "" {
			t.Fatalf("concurrent result = %+v", result)
		}
		if seen[result[0].TargetID] {
			t.Fatalf("duplicate target claim across blocks: %+v", results)
		}
		seen[result[0].TargetID] = true
	}
}

func TestBlankPersistedBrowserTabSeedsConfiguredHomepage(t *testing.T) {
	dir := t.TempDir()
	blockID := "block-1"
	path := filepath.Join(dir, "browser-tabs-"+safeName(blockID)+".json")
	if err := os.WriteFile(path, []byte(`{"tabs":[{"id":"tab-blank","url":"about:blank"}],"activeTabId":"tab-blank"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	m := NewManager(nil, dir)
	st := m.newBlockStateWithSearch(blockID, "https://home.test/", "https://www.bing.com/search?q={query}")
	snap := st.model.Snapshot()
	if len(snap.Tabs) != 1 || snap.Tabs[0].URL != "https://home.test/" {
		t.Fatalf("blank persisted tab was not seeded with homepage: %+v", snap)
	}
	if !strings.Contains(st.searchTemplate, "bing.com") {
		t.Fatalf("search template = %q", st.searchTemplate)
	}
}
