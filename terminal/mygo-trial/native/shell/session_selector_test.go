// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func sessionFixture(jobID, state, blockID string) wavesrv.TerminalSession {
	return wavesrv.TerminalSession{
		JobID:           jobID,
		Kind:            "shell",
		Connection:      "ssh://box",
		Cmd:             "/bin/bash",
		Cwd:             "/srv/app",
		AttachedBlockID: blockID,
		ManagerStatus:   state,
		Connected:       true,
		StartTs:         1000,
	}
}

func TestTerminalSessionRowMappingStates(t *testing.T) {
	cases := []struct {
		name    string
		session wavesrv.TerminalSession
		want    terminalSessionState
		tone    theme.Tone
	}{
		{"running", wavesrv.TerminalSession{ManagerStatus: "running"}, sessionStateRunning, theme.ToneSuccess},
		{"attached", sessionFixture("j", "running", "block-9"), sessionStateAttached, theme.ToneAccent},
		{"stopped", sessionFixture("j", "done", "block-9"), sessionStateStopped, theme.ToneMuted},
		{"init", wavesrv.TerminalSession{ManagerStatus: "init"}, sessionStateRunning, theme.ToneSuccess},
	}
	for _, tc := range cases {
		if got := terminalSessionStateOf(tc.session); got != tc.want {
			t.Errorf("%s state = %q, want %q", tc.name, got, tc.want)
		}
		if got := sessionStateTone(tc.want); got != tc.tone {
			t.Errorf("%s tone = %q, want %q", tc.name, got, tc.tone)
		}
	}
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	if got := app.sessionStateLabel(sessionStateAttached); got != "Attached" {
		t.Errorf("en attached label = %q", got)
	}
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	if got := app.sessionStateLabel(sessionStateStopped); got != "已停止" {
		t.Errorf("zh stopped label = %q", got)
	}
	if got := app.sessionKindLabel("task"); got != "任务" {
		t.Errorf("zh task kind = %q", got)
	}
	if got := app.sessionKindLabel("custom-kind"); got != "custom-kind" {
		t.Errorf("unknown kind = %q, want raw kind", got)
	}
	if got := app.sessionConnectionLabel(""); got != "本机" {
		t.Errorf("local connection label = %q", got)
	}
	if got := app.sessionConnectionLabel("ssh://other"); got != "ssh://other" {
		t.Errorf("remote connection label = %q", got)
	}
}

func TestTerminalSessionSummaryAndOrdering(t *testing.T) {
	got := sessionCommandSummary(wavesrv.TerminalSession{Cmd: "/bin/zsh", CmdArgs: []string{"-l", "", " -i "}})
	if got != "/bin/zsh -l -i" {
		t.Fatalf("summary = %q", got)
	}
	if got := sessionCommandSummary(wavesrv.TerminalSession{CmdArgs: []string{"make", "all"}}); got != "make all" {
		t.Fatalf("args-only summary = %q", got)
	}
	if got := sessionCommandSummary(wavesrv.TerminalSession{}); got != "" {
		t.Fatalf("empty summary = %q", got)
	}
	if got := shortSessionBlockID("block-123456789"); got != "block-12" {
		t.Fatalf("short block = %q", got)
	}
	if got := shortSessionBlockID("b1"); got != "b1" {
		t.Fatalf("short block = %q", got)
	}

	rows := sortedTerminalSessions([]wavesrv.TerminalSession{
		{JobID: "a", StartTs: 10},
		{JobID: "c", StartTs: 30},
		{JobID: "b", StartTs: 10},
	})
	if rows[0].JobID != "c" || rows[1].JobID != "b" || rows[2].JobID != "a" {
		t.Fatalf("sorted = %+v", rows)
	}
	if !equalTerminalSessions(rows, rows) {
		t.Fatal("identical rows must compare equal")
	}
	changed := append([]wavesrv.TerminalSession(nil), rows...)
	changed[0].Connected = false
	changed[0].StartTs = 1
	if equalTerminalSessions(rows, changed) {
		t.Fatal("changed rows must not compare equal")
	}
}

func TestLayoutLocationForBlockFindsLeafAndPaneChild(t *testing.T) {
	snap := testSnapshot("term", map[string]any{"view": "term", "controller": "shell"})
	snap.Layout.RootNode = &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "leaf-a", Data: &wavesrv.LayoutData{BlockID: "pane-1"}},
			{ID: "leaf-b", Data: &wavesrv.LayoutData{BlockID: "block-2"}},
		},
	}
	snap.Blocks["pane-1"] = &wavesrv.Block{
		OID: "pane-1", Meta: map[string]any{"view": "pane"}, SubBlockIDs: []string{"block-1"},
	}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "term"}}
	if leaf, paneID := layoutLocationForBlock(snap, "block-1"); leaf == nil || leaf.ID != "leaf-a" || paneID != "pane-1" {
		t.Fatalf("pane child = %+v / %q", leaf, paneID)
	}
	if leaf, paneID := layoutLocationForBlock(snap, "block-2"); leaf == nil || leaf.ID != "leaf-b" || paneID != "" {
		t.Fatalf("failed = %+v / %q", leaf, paneID)
	}
	if leaf, _ := layoutLocationForBlock(snap, "block-missing"); leaf != nil {
		t.Fatalf("unknown block = %+v", leaf)
	}
}

// sessionSelectorApp builds an app with one terminal block rendered behind the
// selector, plus a fake backend that serves the session list and job commands.
func sessionSelectorApp(t *testing.T, rows []map[string]any, serviceErr error) (*App, *shellRPCFake, *ui.Tester) {
	t.Helper()
	t.Setenv("MYGO_GHOSTTY_VT", t.TempDir()+"/missing-ghostty-vt.dll")
	addCalls := []string{}
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": map[string]any{}, "connections": map[string]any{"ssh://box": map[string]any{}}}, nil
		case "blockinfo":
			return map[string]any{"blockid": "block-1", "tabid": "tab-1", "workspaceid": "ws-1"}, nil
		case "jobcontrollerexitjob", "jobcontrollerdetachjob", "jobcontrollerdeletejob",
			"jobcontrollerreconnectjob", "controllerdestroy", "controllerresync":
			addCalls = append(addCalls, cmd)
			return nil, nil
		}
		return nil, nil
	})
	app := NewApp(client)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, map[string]any{}, map[string]map[string]any{"ssh://box": {}})
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "job" || method != "ListTerminalSessions" {
			return nil, errUnexpectedService(service, method)
		}
		if serviceErr != nil {
			return nil, serviceErr
		}
		return rows, nil
	}
	fake.mu.Unlock()
	snap := testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell",
		"connection": "ssh://box", "term:durable": true,
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	t.Cleanup(tt.Close)
	t.Cleanup(app.Close)
	return app, fake, tt
}

func errUnexpectedService(service, method string) error {
	return &unexpectedServiceError{service: service, method: method}
}

type unexpectedServiceError struct{ service, method string }

func (e *unexpectedServiceError) Error() string {
	return "unexpected service " + e.service + "." + e.method
}

func TestSessionSelectorListsRowsAndActions(t *testing.T) {
	rows := []map[string]any{
		{"jobid": "job-new", "kind": "shell", "connection": "ssh://box", "cmd": "/bin/bash",
			"cwd": "/srv/app", "attachedblockid": "block-1", "managerstatus": "running",
			"connected": true, "startts": 2000},
		{"jobid": "job-old", "kind": "task", "connection": "local", "cmd": "/usr/bin/make",
			"managerstatus": "done", "startts": 1000},
	}
	app, fake, tt := sessionSelectorApp(t, rows, nil)
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "session rows", func() bool {
		return tt.HasText("Terminal sessions") && tt.HasText("Attached") && tt.HasText("Stopped")
	})
	for _, want := range []string{"Terminal sessions", "Durable shell jobs this terminal manages",
		"/bin/bash", "/srv/app", "ssh://box", "Attached", "/usr/bin/make", "Local", "Task"} {
		if !tt.HasText(want) {
			t.Errorf("selector missing %q; texts=%v", want, tt.Texts())
		}
	}
	// The page names the terminal's own sessions: no Zeta conversation copy
	// leaks into its title, subtitle or rows.
	pageCopy := []string{
		app.t(i18n.SessionSelectorTitle),
		app.t(i18n.SessionSelectorSubtitle),
		app.t(i18n.SessionSelectorEmptyTitle),
		app.t(i18n.SessionSelectorNewTerminal),
	}
	for _, text := range append(pageCopy, "/bin/bash", "/srv/app", "ssh://box", "Attached", "/usr/bin/make", "Local", "Task") {
		if strings.Contains(text, "Zeta") || strings.Contains(text, "Resume") || strings.Contains(text, "Conversation") {
			t.Errorf("selector copy leaked conversation wording: %q", text)
		}
	}
	// The page is above the rail and its status bar: the rail entry cannot be
	// clicked through the modal layer.
	if !tt.HasText("Git") {
		t.Fatalf("rail missing behind the page: %v", tt.Texts())
	}
	// Only the read-only job service is used: no agent/resume/history RPC.
	if len(fake.callsOf("agent")) != 0 {
		t.Fatalf("agent RPC issued: %v", fake.calls)
	}
	if _, ok := tt.Find("Terminate session"); !ok {
		t.Fatal("row terminate action missing")
	}
}

func TestSessionSelectorTerminateRemovesRowOnRefresh(t *testing.T) {
	rows := []map[string]any{
		{"jobid": "job-1", "kind": "shell", "connection": "ssh://box", "cmd": "/bin/bash",
			"attachedblockid": "block-1", "managerstatus": "running", "connected": true, "startts": 2000},
	}
	app, fake, tt := sessionSelectorApp(t, rows, nil)
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "session row", func() bool { return tt.HasText("/bin/bash") })

	if err := tt.Click("Terminate session"); err != nil {
		t.Fatalf("click terminate: %v", err)
	}
	waitForShellTestUI(t, tt, "confirm dialog", func() bool { return tt.HasText("Terminate session?") })
	if err := tt.Click("Terminate"); err != nil {
		t.Fatalf("confirm terminate: %v", err)
	}
	// The backend now reports no jobs, as deletion removed the record.
	fake.mu.Lock()
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		return []map[string]any{}, nil
	}
	fake.mu.Unlock()
	waitForShellTest(t, "terminate RPCs", func() bool {
		return len(fake.callsOf("jobcontrollerexitjob")) > 0 &&
			len(fake.callsOf("jobcontrollerdetachjob")) > 0 &&
			len(fake.callsOf("jobcontrollerdeletejob")) > 0
	})
	waitForShellTestUI(t, tt, "empty state after terminate", func() bool {
		return !tt.HasText("/bin/bash") && tt.HasText("No terminal sessions")
	})
}

func TestSessionSelectorEmptyAndErrorStates(t *testing.T) {
	app, _, tt := sessionSelectorApp(t, []map[string]any{}, nil)
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "empty state", func() bool { return tt.HasText("No terminal sessions") })
	if !tt.HasText("Durable shell jobs started on a remote connection show here.") {
		t.Errorf("empty body missing: %v", tt.Texts())
	}
	if err := tt.Click("Close terminal sessions"); err != nil {
		t.Fatalf("close empty selector: %v", err)
	}
	if app.sessionOpen.Peek() {
		t.Fatal("close button did not close the selector")
	}

	app2, _, tt2 := sessionSelectorApp(t, nil, &unexpectedServiceError{service: "job", method: "ListTerminalSessions"})
	app2.openSessionSelector()
	waitForShellTestUI(t, tt2, "error state", func() bool {
		return tt2.HasText("Could not load terminal sessions")
	})
	if !tt2.HasText("unexpected service job.ListTerminalSessions") {
		t.Errorf("real error text missing: %v", tt2.Texts())
	}
	if _, ok := tt2.Find("Retry"); !ok {
		t.Error("error state has no retry")
	}
}

func TestSessionSelectorEscClosesLayersOnly(t *testing.T) {
	rows := []map[string]any{
		{"jobid": "job-1", "kind": "shell", "connection": "ssh://box", "cmd": "/bin/bash",
			"attachedblockid": "block-1", "managerstatus": "running", "connected": true, "startts": 2000},
	}
	app, _, tt := sessionSelectorApp(t, rows, nil)
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "session row", func() bool { return tt.HasText("/bin/bash") })

	// The confirm dialog is above the page; Esc closes it first.
	if err := tt.Click("Terminate session"); err != nil {
		t.Fatalf("click terminate: %v", err)
	}
	waitForShellTestUI(t, tt, "confirm dialog", func() bool { return tt.HasText("Terminate session?") })
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if tt.HasText("Terminate session?") {
		t.Fatal("first Esc did not close the confirm dialog")
	}
	if !app.sessionOpen.Peek() || !tt.HasText("Terminal sessions") {
		t.Fatal("first Esc also closed the page")
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if app.sessionOpen.Peek() || tt.HasText("Terminal sessions") {
		t.Fatal("second Esc did not close the page")
	}
	// Neither Esc closed the terminal block behind the page or a TSP page.
	if block := app.currentSnapshot().Blocks["block-1"]; block == nil {
		t.Fatal("terminal block disappeared after Esc")
	}
	if !tt.HasText("Terminal") {
		t.Fatalf("terminal block chrome missing after Esc: %v", tt.Texts())
	}
}

func TestSessionSelectorNarrowWidthSnapshot(t *testing.T) {
	rows := []map[string]any{
		{"jobid": "job-very-long-identifier", "kind": "shell",
			"connection":      "ssh://a-very-long-connection-name.example.com",
			"cmd":             "/usr/local/bin/a-very-long-command-name --with-a-very-long-argument",
			"cwd":             "/home/someone/a/very/deeply/nested/project/directory/that/keeps/going",
			"attachedblockid": "block-1", "managerstatus": "running", "connected": true, "startts": 2000},
	}
	app, _, tt := sessionSelectorApp(t, rows, nil)
	tt.Resize(360, 640)
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "narrow selector", func() bool {
		return tt.HasText("Terminal sessions") && tt.HasText("Attached")
	})
	panel, ok := tt.Find("Terminal sessions")
	if !ok {
		t.Fatalf("panel missing: %v", tt.Texts())
	}
	if panel.X < 0 || panel.X+panel.W > 360 {
		t.Fatalf("panel clipped horizontally: %+v", panel)
	}
	closeRect, ok := tt.Find("Close terminal sessions")
	if !ok || closeRect.X < 0 || closeRect.X+closeRect.W > 360 {
		t.Fatalf("close control not reachable at 360px: %+v ok=%v", closeRect, ok)
	}
	if err := tt.Click("Close terminal sessions"); err != nil {
		t.Fatalf("close at 360px: %v", err)
	}
	// Long text is ellipsized rather than clipped: the row text must stay
	// inside the window.
	app.openSessionSelector()
	waitForShellTestUI(t, tt, "narrow row", func() bool { return tt.HasText("/bin/bash") || tt.HasText("Attached") })
	if text, ok := tt.Find("/usr/local/bin/a-very-long-command-name --with-a-very-long-argument"); ok {
		if text.X+text.W > 360 {
			t.Fatalf("long command clipped: %+v", text)
		}
	}
	// Light and dark both render the page.
	tt.SetDark(true)
	tt.Frame()
	if !tt.HasText("Terminal sessions") {
		t.Fatalf("dark theme lost the page: %v", tt.Texts())
	}
	tt.SetDark(false)
	tt.Frame()
	if !tt.HasText("Terminal sessions") {
		t.Fatalf("light theme lost the page: %v", tt.Texts())
	}
}

func TestSessionSelectorLocalization(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	if got := app.t(i18n.SessionSelectorTitle); got != "终端会话" {
		t.Fatalf("zh title = %q", got)
	}
	if got := app.tf(i18n.SessionSelectorCount, 2); got != "2 个会话" {
		t.Fatalf("zh count = %q", got)
	}
	if got := app.t(i18n.SessionSelectorEmptyTitle); got != "没有终端会话" {
		t.Fatalf("zh empty = %q", got)
	}
}
