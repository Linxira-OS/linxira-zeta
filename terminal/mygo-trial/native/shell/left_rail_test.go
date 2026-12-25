// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestParseServePageOutput(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
		bad  bool
	}{
		{
			name: "json result",
			raw:  `{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`,
			want: "http://127.0.0.1:43141/pages/resume/",
		},
		{
			name: "bare url",
			raw:  "http://127.0.0.1:43141/pages/resume/\n",
			want: "http://127.0.0.1:43141/pages/resume/",
		},
		{name: "empty output", raw: "  \n"},
		{name: "missing url", raw: `{"opened":false}`, bad: true},
		{name: "garbage", raw: "starting serve...", bad: true},
		{name: "relative url", raw: "/pages/resume/", bad: true},
	}
	for _, tc := range cases {
		got, err := parseServePageOutput([]byte(tc.raw))
		if tc.bad {
			if err == nil {
				t.Errorf("%s: expected an error, got %q", tc.name, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: unexpected error: %v", tc.name, err)
			continue
		}
		if got != tc.want {
			t.Errorf("%s = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestRailEmbedURL(t *testing.T) {
	canonical := "http://127.0.0.1:43141/pages/resume/"
	got, err := railEmbedURL(canonical + "?embed=full&hostOrigin=https%3A%2F%2Fevil.example")
	if err != nil {
		t.Fatalf("canonical rail URL: %v", err)
	}
	if want := canonical + "?embed=rail"; got != want {
		t.Fatalf("rail URL = %q, want %q", got, want)
	}

	for _, accepted := range []string{
		"http://localhost:43141/pages/resume/",
		"http://[::1]:43141/pages/resume/",
		"https://127.0.0.1/pages/resume/",
	} {
		embed, err := railEmbedURL(accepted)
		if err != nil {
			t.Errorf("loopback URL %q rejected: %v", accepted, err)
			continue
		}
		if embed == accepted {
			t.Errorf("loopback URL %q was not tagged for the rail", accepted)
		}
	}

	for _, rejected := range []string{
		"https://evil.example/pages/resume/",
		"http://10.0.0.5:43141/pages/resume/",
		"http://user:pass@127.0.0.1:43141/pages/resume/",
		"ftp://127.0.0.1/pages/resume/",
		"/pages/resume/",
	} {
		if got, err := railEmbedURL(rejected); err == nil {
			t.Errorf("non-loopback or non-HTTP URL %q accepted as %q", rejected, got)
		}
	}
}

func TestLeftRailNavigationAllowed(t *testing.T) {
	const origin = "http://127.0.0.1:43141"
	cases := []struct {
		name string
		url  string
		want bool
	}{
		{"resume page", origin + "/pages/resume/", true},
		{"pages root", origin + "/pages", true},
		{"other port", "http://127.0.0.1:43142/pages/resume/", false},
		{"hostname swap", "http://localhost:43141/pages/resume/", false},
		{"scheme swap", "https://127.0.0.1:43141/pages/resume/", false},
		{"outside pages", origin + "/api/server/identity", false},
		{"external", "https://evil.example/pages/resume/", false},
		{"empty origin", "", false},
	}
	for _, tc := range cases {
		if got := leftRailNavigationAllowed(origin, tc.url); got != tc.want {
			t.Errorf("%s: allowed(%q) = %v, want %v", tc.name, tc.url, got, tc.want)
		}
	}
	if leftRailNavigationAllowed("", origin+"/pages/resume/") {
		t.Fatal("navigation allowed without a discovered origin")
	}
}

func stubServePagesCLI(t *testing.T, out []byte, err error) {
	t.Helper()
	old := runServePagesCLI
	runServePagesCLI = func(context.Context) ([]byte, error) { return out, err }
	t.Cleanup(func() { runServePagesCLI = old })
}

func countExactText(tt *ui.Tester, want string) int {
	count := 0
	for _, text := range tt.Texts() {
		if text == want {
			count++
		}
	}
	return count
}

func newLeftRailTester(t *testing.T) (*App, *ui.Tester) {
	t.Helper()
	app := NewApp(nil)
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Second"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(func() {
		tt.Close()
		app.Close()
	})
	tt.Frame()
	return app, tt
}

func TestLeftRailDefaultClosedInTiled(t *testing.T) {
	app, tt := newLeftRailTester(t)
	if app.windowLayout() != layoutTiled {
		t.Fatalf("layout = %q, want tiled", app.windowLayout())
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("left rail is open at startup")
	}
	if tt.HasExactText("Navigator") || tt.HasExactText("Conversations") {
		t.Fatalf("closed rail painted sections: %v", tt.Texts())
	}
	if _, ok := tt.Find("Show left rail"); !ok {
		t.Fatalf("top chrome rail toggle missing: %v", tt.Texts())
	}
	if _, ok := tt.Find("New tab"); !ok {
		t.Fatalf("tiled top strip missing: %v", tt.Texts())
	}
}

func TestTiledRailShowsWorkspacesAndConversationsOnly(t *testing.T) {
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	app, tt := newLeftRailTester(t)

	if err := tt.Click("Show left rail"); err != nil {
		t.Fatalf("open left rail: %v", err)
	}
	waitForShellTestUI(t, tt, "left rail discovery", func() bool {
		return app.leftRail.pageURL.Peek() != ""
	})
	if !app.leftRailOpen.Peek() {
		t.Fatal("rail toggle did not open the rail")
	}
	if !tt.HasExactText("Workspace") || !tt.HasExactText("Conversations") {
		t.Fatalf("rail sections missing: %v", tt.Texts())
	}
	if tt.HasText("Terminal tabs") {
		t.Fatalf("tiled rail rendered the terminal list: %v", tt.Texts())
	}
	if _, ok := tt.Find("Agents"); ok {
		t.Fatalf("retired Agents dock still has a control: %v", tt.Texts())
	}
	if got := countExactText(tt, "Work"); got != 1 {
		t.Fatalf("terminal tab appears %d times, want only the top strip", got)
	}
	// The discovered rail page is embedded read-only through the loopback
	// embed URL. A Tester has no window, so the browser fallback stands in
	// for the native WebView.
	if got, want := app.leftRail.pageURL.Peek(), "http://127.0.0.1:43141/pages/resume/?embed=rail"; got != want {
		t.Fatalf("rail page URL = %q, want %q", got, want)
	}
	if got, want := app.leftRail.origin.Peek(), "http://127.0.0.1:43141"; got != want {
		t.Fatalf("rail origin = %q, want %q", got, want)
	}
	if app.leftRail.view != nil {
		t.Fatal("tester created a native WebView")
	}
	if !tt.HasText("Open in browser") {
		t.Fatalf("ready fallback missing: %v", tt.Texts())
	}
}

func TestLeftRailConversationStates(t *testing.T) {
	cases := []struct {
		name string
		out  []byte
		err  error
		want string
	}{
		{
			name: "cli error",
			err:  errors.New("Start zetacode serve, then retry / 请先启动 zetacode serve 后重试"),
			want: "Conversations are unavailable. Check that zetacode serve is running.",
		},
		{
			name: "empty output",
			out:  []byte("\n"),
			want: "Start zetacode serve to list conversations.",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			stubServePagesCLI(t, tc.out, tc.err)
			_, tt := newLeftRailTester(t)
			if err := tt.Click("Show left rail"); err != nil {
				t.Fatalf("open left rail: %v", err)
			}
			waitForShellTestUI(t, tt, tc.name, func() bool { return tt.HasText(tc.want) })
			if !tt.HasText("Retry") {
				t.Fatalf("%s state has no retry action: %v", tc.name, tt.Texts())
			}
			if tt.HasText("Start zetacode serve, then retry") {
				t.Fatal("raw CLI stderr leaked into the rail")
			}
		})
	}
}

type railServiceCall struct {
	service string
	method  string
	args    []json.RawMessage
}

func newSidebarRailApp(t *testing.T) (*App, *ui.Tester, func() []railServiceCall) {
	t.Helper()
	var mu sync.Mutex
	var calls []railServiceCall
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		mu.Lock()
		calls = append(calls, railServiceCall{service: service, method: method, args: append([]json.RawMessage(nil), args...)})
		mu.Unlock()
		if service == "workspace" && method == "CreateTab" {
			return "tab-3", nil
		}
		return nil, nil
	}
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	app := NewApp(client)
	attachShellRPC(app, client, rpc)
	app.applyFullConfig(map[string]any{"app:language": "en", "window:layout": layoutSidebar}, "", "")
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Second"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(func() {
		tt.Close()
		app.Close()
	})
	tt.Frame()
	return app, tt, func() []railServiceCall {
		mu.Lock()
		defer mu.Unlock()
		return append([]railServiceCall(nil), calls...)
	}
}

func TestSidebarRailOwnsTerminalTabs(t *testing.T) {
	app, tt, calls := newSidebarRailApp(t)
	if app.windowLayout() != layoutSidebar || !app.leftRailOpen.Peek() {
		t.Fatalf("sidebar layout = %q railOpen=%v", app.windowLayout(), app.leftRailOpen.Peek())
	}
	if _, ok := tt.Find("New tab"); ok {
		t.Fatalf("sidebar kept the top terminal strip: %v", tt.Texts())
	}
	if !tt.HasExactText("Workspace") || !tt.HasExactText("Conversations") {
		t.Fatalf("sidebar rail sections missing: %v", tt.Texts())
	}
	if !tt.HasExactText("Terminal tabs") {
		t.Fatalf("sidebar rail terminal section missing: %v", tt.Texts())
	}
	if got := countExactText(tt, "Work"); got != 1 {
		t.Fatalf("terminal tab appears %d times, want only the rail row", got)
	}

	if err := tt.Click("Second"); err != nil {
		t.Fatalf("activate rail tab: %v", err)
	}
	waitForShellTest(t, "rail SetActiveTab", func() bool {
		for _, call := range calls() {
			if call.service == "workspace" && call.method == "SetActiveTab" {
				return true
			}
		}
		return false
	})
	setActive := func() *railServiceCall {
		for _, call := range calls() {
			if call.service == "workspace" && call.method == "SetActiveTab" {
				return &call
			}
		}
		return nil
	}()
	if setActive == nil || len(setActive.args) < 2 {
		t.Fatalf("SetActiveTab call missing: %+v", calls())
	}
	if got := decodeServiceString(t, setActive.args[1]); got != "tab-2" {
		t.Fatalf("SetActiveTab tab = %q, want tab-2", got)
	}

	if err := tt.Click("New terminal tab"); err != nil {
		t.Fatalf("rail new tab: %v", err)
	}
	waitForShellTest(t, "rail CreateTab", func() bool {
		for _, call := range calls() {
			if call.service == "workspace" && call.method == "CreateTab" {
				return true
			}
		}
		return false
	})

	if err := tt.Click("Close Second"); err != nil {
		t.Fatalf("rail close tab: %v", err)
	}
	waitForShellTest(t, "rail CloseTab", func() bool {
		for _, call := range calls() {
			if call.service == "workspace" && call.method == "CloseTab" {
				return true
			}
		}
		return false
	})
	var closeCall *railServiceCall
	for _, call := range calls() {
		if call.service == "workspace" && call.method == "CloseTab" {
			call := call
			closeCall = &call
			break
		}
	}
	if closeCall == nil || len(closeCall.args) < 2 {
		t.Fatalf("CloseTab call missing: %+v", calls())
	}
	if got := decodeServiceString(t, closeCall.args[1]); got != "tab-2" {
		t.Fatalf("CloseTab tab = %q, want tab-2", got)
	}
}

func TestSidebarClosingRailFallsBackToTiled(t *testing.T) {
	app, tt, _ := newSidebarRailApp(t)
	if err := tt.Click("Hide left rail"); err != nil {
		t.Fatalf("close sidebar rail: %v", err)
	}
	tt.Frame()
	if app.leftRailOpen.Peek() {
		t.Fatal("rail did not close")
	}
	if app.effectiveLayout() != layoutTiled {
		t.Fatalf("effective layout = %q, want tiled fallback", app.effectiveLayout())
	}
	if _, ok := tt.Find("New tab"); !ok {
		t.Fatalf("tiled top strip did not return: %v", tt.Texts())
	}
	if got := countExactText(tt, "Work"); got != 1 {
		t.Fatalf("Work appears %d times in the restored top strip", got)
	}
	if got := countExactText(tt, "Second"); got != 1 {
		t.Fatalf("Second appears %d times in the restored top strip", got)
	}
	if tt.HasText("Terminal tabs") {
		t.Fatalf("fallback rail still rendered: %v", tt.Texts())
	}
}

func TestStudioStageAndWiderRail(t *testing.T) {
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	app, tt := newLeftRailTester(t)

	app.applyFullConfig(map[string]any{"app:language": "en", "window:layout": layoutStudio}, "", "")
	tt.Frame()
	if app.windowLayout() != layoutStudio || !app.leftRailOpen.Peek() {
		t.Fatalf("studio layout = %q railOpen=%v", app.windowLayout(), app.leftRailOpen.Peek())
	}
	if !tt.HasExactText("Studio") {
		t.Fatalf("studio stage label missing: %v", tt.Texts())
	}
	if _, ok := tt.Find("New tab"); ok {
		t.Fatalf("studio kept the top terminal strip: %v", tt.Texts())
	}
	if !tt.HasExactText("Terminal tabs") || !tt.HasExactText("Conversations") {
		t.Fatalf("studio rail sections missing: %v", tt.Texts())
	}
	rail, ok := tt.Find("Left rail")
	if !ok {
		t.Fatalf("studio rail missing: %v", tt.Texts())
	}
	if want := float32(leftRailWidthStudio); rail.W < want-1 || rail.W > want+1 {
		t.Fatalf("studio rail width = %v, want %v", rail.W, want)
	}

	app.applyFullConfig(map[string]any{"app:language": "en", "window:layout": layoutSidebar}, "", "")
	tt.Frame()
	if tt.HasExactText("Studio") {
		t.Fatalf("sidebar still shows the studio stage: %v", tt.Texts())
	}
	rail, ok = tt.Find("Left rail")
	if !ok {
		t.Fatalf("sidebar rail missing: %v", tt.Texts())
	}
	if want := float32(leftRailWidthTiled); rail.W < want-1 || rail.W > want+1 {
		t.Fatalf("sidebar rail width = %v, want %v", rail.W, want)
	}

	app.applyFullConfig(map[string]any{"app:language": "en", "window:layout": layoutTiled}, "", "")
	tt.Frame()
	if app.leftRailOpen.Peek() {
		t.Fatal("switching back to tiled left the rail open")
	}
	if _, ok := tt.Find("New tab"); !ok {
		t.Fatalf("tiled top strip missing after round trip: %v", tt.Texts())
	}
}

func TestLeftRailLocalizedSections(t *testing.T) {
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	app, tt := newLeftRailTester(t)
	app.applyFullConfig(map[string]any{"app:language": "zh-CN", "window:layout": layoutSidebar}, "", "")
	tt.Frame()
	for _, want := range []string{"导航", "工作区", "终端标签页", "会话", "隐藏左侧栏"} {
		if !tt.HasExactText(want) {
			t.Errorf("localized rail text %q missing: %v", want, tt.Texts())
		}
	}
	if tt.HasExactText("Terminal tabs") {
		t.Fatalf("English rail label leaked into zh-CN: %v", tt.Texts())
	}
}

func TestHostRailCommandTogglesLeftRail(t *testing.T) {
	stubServePagesCLI(t, []byte("\n"), nil)
	app := NewApp(nil)
	defer app.Close()
	if app.leftRailOpen.Peek() {
		t.Fatal("rail starts open")
	}
	if !app.hostRailCommand("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "left"}) {
		t.Fatal("rail.toggle with side=left was not handled")
	}
	if !app.leftRailOpen.Peek() {
		t.Fatal("host rail command did not open the rail")
	}
	if !app.hostRailCommand("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "left", "open": false}) {
		t.Fatal("rail.toggle with open=false was not handled")
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("open=false did not close the rail")
	}
	if app.hostRailCommand("sidebar.toggle", map[string]any{"cmd": "sidebar.toggle"}) {
		t.Fatal("unknown host command was reported as handled")
	}
	if app.hostRailCommand("rail.toggle", map[string]any{"cmd": "rail.toggle", "side": "right"}) {
		t.Fatal("rail.toggle for the right side was handled")
	}
	if app.leftRailOpen.Peek() {
		t.Fatal("rejected host commands changed the rail")
	}
}
