// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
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

func TestAgentsRailNavigationAllowed(t *testing.T) {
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
		if got := agentsRailNavigationAllowed(origin, tc.url); got != tc.want {
			t.Errorf("%s: allowed(%q) = %v, want %v", tc.name, tc.url, got, tc.want)
		}
	}
	if agentsRailNavigationAllowed("", origin+"/pages/resume/") {
		t.Fatal("navigation allowed without a discovered origin")
	}
}

func stubServePagesCLI(t *testing.T, out []byte, err error) {
	t.Helper()
	old := runServePagesCLI
	runServePagesCLI = func(context.Context) ([]byte, error) { return out, err }
	t.Cleanup(func() { runServePagesCLI = old })
}

func newAgentsRailTester(t *testing.T) (*App, *ui.Tester) {
	t.Helper()
	app := NewApp(nil)
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(func() {
		tt.Close()
		app.Close()
	})
	tt.Frame()
	return app, tt
}

func TestAgentsRailCLIErrorShowsLocalizedState(t *testing.T) {
	stubServePagesCLI(t, nil, errors.New("Start zetacode serve, then retry / 请先启动 zetacode serve 后重试"))
	app, tt := newAgentsRailTester(t)

	if err := tt.Click("Agents"); err != nil {
		t.Fatalf("agents rail: %v", err)
	}
	waitForShellTestUI(t, tt, "agents error state", func() bool {
		return tt.HasText("Agents are unavailable. Check that zetacode serve is running.")
	})
	if !app.agentsPaneOpen.Peek() {
		t.Fatal("Agents rail did not open the dock")
	}
	if !tt.HasText("Retry") {
		t.Fatalf("error state has no retry action: %v", tt.Texts())
	}
	if tt.HasText("Start zetacode serve, then retry") {
		t.Fatal("raw CLI stderr leaked into the dock")
	}
}

func TestAgentsRailEmptyOutputShowsStartServe(t *testing.T) {
	stubServePagesCLI(t, []byte("\n"), nil)
	_, tt := newAgentsRailTester(t)

	if err := tt.Click("Agents"); err != nil {
		t.Fatalf("agents rail: %v", err)
	}
	waitForShellTestUI(t, tt, "agents start-serve state", func() bool {
		return tt.HasText("Start zetacode serve to use Agents.")
	})
	if !tt.HasText("Retry") {
		t.Fatalf("start-serve state has no retry action: %v", tt.Texts())
	}
}

func TestAgentsRailDiscoveryOpensDockWithoutBlock(t *testing.T) {
	stubServePagesCLI(t, []byte(`{"url":"http://127.0.0.1:43141/pages/resume/","opened":false}`), nil)
	app, tt := newAgentsRailTester(t)

	if err := tt.Click("Agents"); err != nil {
		t.Fatalf("agents rail: %v", err)
	}
	waitForShellTestUI(t, tt, "agents page discovery", func() bool {
		return app.agentsRail.pageURL.Peek() != ""
	})

	if got, want := app.agentsRail.pageURL.Peek(), "http://127.0.0.1:43141/pages/resume/?embed=rail"; got != want {
		t.Fatalf("agents page URL = %q, want %q", got, want)
	}
	if got, want := app.agentsRail.origin.Peek(), "http://127.0.0.1:43141"; got != want {
		t.Fatalf("agents origin = %q, want %q", got, want)
	}
	// A Tester has no window, so the dock shows the browser fallback instead
	// of creating a live WebView.
	if app.agentsRail.view != nil {
		t.Fatal("tester created a native WebView")
	}
	tt.Frame()
	if !tt.HasText("Open in browser") {
		t.Fatalf("ready fallback missing: %v", tt.Texts())
	}

	if err := tt.Click("Agents"); err != nil {
		t.Fatalf("agents rail close: %v", err)
	}
	tt.Frame()
	if app.agentsPaneOpen.Peek() {
		t.Fatal("second Agents click did not close the dock")
	}
}
