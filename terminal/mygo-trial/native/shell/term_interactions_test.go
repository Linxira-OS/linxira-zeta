// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func seedTermConfigForTest(app *App, rpc *wavesrv.RPC, settings map[string]any, connections map[string]map[string]any) {
	state := app.termConfigState()
	state.mu.Lock()
	state.loaded = true
	state.attemptedRPC = rpc
	state.lastRPC = rpc
	state.settings = settings
	state.connections = connections
	state.mu.Unlock()
}

func findTermKeybind(binds []term.Keybind, mods ui.Modifiers, key ui.Key) *term.Keybind {
	for i := range binds {
		if binds[i].Mods == mods && binds[i].Key == key {
			return &binds[i]
		}
	}
	return nil
}

func TestTerminalInteractionResolution(t *testing.T) {
	if resolveTermCtrlVPaste("darwin", nil) {
		t.Error("macOS must not map Ctrl+V to paste")
	}
	if !resolveTermCtrlVPaste("windows", nil) {
		t.Error("Windows Ctrl+V paste should default on")
	}
	if resolveTermCtrlVPaste("linux", nil) {
		t.Error("Linux Ctrl+V paste should default off")
	}
	if !resolveTermCtrlVPaste("linux", map[string]any{"app:ctrlvpaste": true}) {
		t.Error("app:ctrlvpaste=true should enable Linux Ctrl+V paste")
	}
	if resolveTermCtrlVPaste("windows", map[string]any{"app:ctrlvpaste": false}) {
		t.Error("app:ctrlvpaste=false should disable Windows Ctrl+V paste")
	}

	windows := resolveTerminalKeybinds("windows", nil)
	for _, want := range []struct {
		mods        ui.Modifiers
		key         ui.Key
		action      term.Action
		performable bool
	}{
		{ui.Ctrl | ui.Shift, ui.KeyC, term.ActionCopy, false},
		{ui.Ctrl | ui.Shift, ui.KeyV, term.ActionPaste, false},
		{ui.Ctrl, ui.KeyV, term.ActionPaste, true},
		{ui.Ctrl, ui.KeyC, term.ActionCopy, true},
		{ui.Ctrl, ui.KeyK, term.ActionClearScreen, true},
	} {
		got := findTermKeybind(windows, want.mods, want.key)
		if got == nil || got.Action != want.action || got.Performable != want.performable {
			t.Errorf("windows bind %v+%v = %+v, want action=%v performable=%v", want.mods, want.key, got, want.action, want.performable)
		}
	}
	if got := findTermKeybind(windows, ui.Super, ui.KeyC); got != nil {
		t.Errorf("windows unexpectedly bound Super+C: %+v", got)
	}

	off := resolveTerminalKeybinds("windows", map[string]any{"app:ctrlvpaste": false})
	if got := findTermKeybind(off, ui.Ctrl, ui.KeyV); got == nil || got.Action != term.ActionNone {
		t.Fatalf("app:ctrlvpaste=false Windows bind = %+v, want ActionNone to unbind default", got)
	}

	darwin := resolveTerminalKeybinds("darwin", nil)
	for _, want := range []struct {
		mods        ui.Modifiers
		key         ui.Key
		action      term.Action
		performable bool
	}{
		{ui.Super, ui.KeyC, term.ActionCopy, false},
		{ui.Super, ui.KeyV, term.ActionPaste, false},
		{ui.Super, ui.KeyK, term.ActionClearScreen, true},
		{ui.Ctrl | ui.Shift, ui.KeyC, term.ActionCopy, false},
		{ui.Ctrl | ui.Shift, ui.KeyV, term.ActionPaste, false},
	} {
		got := findTermKeybind(darwin, want.mods, want.key)
		if got == nil || got.Action != want.action || got.Performable != want.performable {
			t.Errorf("darwin bind %v+%v = %+v, want action=%v performable=%v", want.mods, want.key, got, want.action, want.performable)
		}
	}

	linux := resolveTerminalKeybinds("linux", nil)
	if got := findTermKeybind(linux, ui.Ctrl, ui.KeyK); got == nil || got.Action != term.ActionClearScreen || !got.Performable {
		t.Fatalf("linux clear bind = %+v", got)
	}
	if got := findTermKeybind(linux, ui.Ctrl, ui.KeyV); got != nil {
		t.Fatalf("linux default keybinds unexpectedly bind Ctrl+V: %+v", got)
	}

	settings := map[string]any{"term:shiftenternewline": false}
	if resolveTermShiftEnterNewline(settings, nil, nil) {
		t.Error("global term:shiftenternewline=false was ignored")
	}
	metaBlock := &wavesrv.Block{Meta: map[string]any{"view": "term", "term:shiftenternewline": true}}
	if !resolveTermShiftEnterNewline(settings, nil, metaBlock) {
		t.Error("block meta term:shiftenternewline=true did not override global false")
	}
	conns := map[string]map[string]any{
		"ssh://box": {"term:shiftenternewline": true},
	}
	remote := &wavesrv.Block{Meta: map[string]any{"view": "term", "connection": "ssh://box"}}
	if !resolveTermShiftEnterNewline(settings, conns, remote) {
		t.Error("connection term:shiftenternewline=true did not override global false")
	}
	metaFalse := &wavesrv.Block{Meta: map[string]any{
		"view": "term", "connection": "ssh://box", "term:shiftenternewline": false,
	}}
	if resolveTermShiftEnterNewline(map[string]any{"term:shiftenternewline": true}, conns, metaFalse) {
		t.Error("block meta term:shiftenternewline=false did not override connection/global")
	}
	if !resolveTermShiftEnterNewline(nil, nil, remote) {
		t.Error("default term:shiftenternewline should be true")
	}
	if !terminalShiftEnterNewline(ui.Shift, ui.KeyEnter, true) {
		t.Error("Shift+Enter should be detected when enabled")
	}
	if terminalShiftEnterNewline(0, ui.KeyEnter, true) || terminalShiftEnterNewline(ui.Shift, ui.KeyEnter, false) {
		t.Error("terminalShiftEnterNewline matched the wrong key/state")
	}

	if resolveTermCopyOnSelect(nil) {
		t.Error("copy-on-select should default off")
	}
	if !resolveTermCopyOnSelect(map[string]any{"term:copyonselect": true}) {
		t.Error("term:copyonselect=true was ignored")
	}

	local := &wavesrv.Block{Meta: map[string]any{"view": "term", "controller": "shell"}}
	if eligible, _ := resolveTermDurable(nil, nil, local); eligible {
		t.Error("local terminal must not be durable-eligible")
	}
	wsl := &wavesrv.Block{Meta: map[string]any{"view": "term", "controller": "shell", "connection": "wsl://Ubuntu"}}
	if eligible, _ := resolveTermDurable(nil, nil, wsl); eligible {
		t.Error("WSL terminal must not be durable-eligible")
	}
	remoteDurable := &wavesrv.Block{Meta: map[string]any{
		"view": "term", "controller": "shell", "connection": "ssh://box", "term:durable": false,
	}}
	if eligible, configured := resolveTermDurable(nil, nil, remoteDurable); !eligible || configured {
		t.Errorf("remote term:durable=false = eligible=%v configured=%v", eligible, configured)
	}
	if eligible, configured := resolveTermDurable(nil, nil, &wavesrv.Block{Meta: map[string]any{
		"view": "term", "controller": "shell", "connection": "ssh://box",
	}}); !eligible || !configured {
		t.Errorf("remote default durable = eligible=%v configured=%v, want true/true", eligible, configured)
	}
	jobBlock := &wavesrv.Block{JobID: "job-1", Meta: map[string]any{"view": "term", "controller": "shell"}}
	if eligible, configured := resolveTermDurable(nil, nil, jobBlock); !eligible || !configured {
		t.Errorf("job-backed block durable = eligible=%v configured=%v, want true/true", eligible, configured)
	}
}

func recordCallOrder(fake *shellRPCFake, startCommand string, wanted ...string) []string {
	set := make(map[string]bool, len(wanted))
	for _, cmd := range wanted {
		set[cmd] = true
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	started := false
	var order []string
	for _, call := range fake.calls {
		if !started {
			if call.Command != startCommand {
				continue
			}
			started = true
		}
		if set[call.Command] {
			order = append(order, call.Command)
		}
	}
	return order
}

func decodeSetMetaPayload(t *testing.T, fake *shellRPCFake) (string, map[string]any) {
	t.Helper()
	calls := fake.callsOf("setmeta")
	if len(calls) == 0 {
		t.Fatal("no setmeta call recorded")
	}
	var payload struct {
		ORef string         `json:"oref"`
		Meta map[string]any `json:"meta"`
	}
	if err := json.Unmarshal(calls[len(calls)-1].Data, &payload); err != nil {
		t.Fatalf("decode setmeta: %v", err)
	}
	return payload.ORef, payload.Meta
}

func TestTerminalConnectionSelectorAndStatus(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	settings := map[string]any{}
	connections := map[string]map[string]any{
		"ssh://box": {"display:order": float64(2)},
		"alpha":     {"display:order": float64(1)},
		"hidden":    {"display:hidden": true},
	}
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": settings, "connections": connections}, nil
		default:
			return nil, nil
		}
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, settings, connections)

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if !tt.HasText("Local") || !tt.HasText("Standard session") {
		t.Fatalf("local terminal status missing: %v", tt.Texts())
	}
	waitForShellRPCIdle(t, fake)
	resyncBefore := len(fake.callsOf("controllerresync"))

	tt.Key(ui.Cmd, ui.KeyG)
	tt.Frame()
	if !tt.HasText("Connection") {
		t.Fatalf("Cmd+G did not open connection dialog: %v", tt.Texts())
	}
	if tt.HasText("hidden") {
		t.Fatalf("hidden connection was listed: %v", tt.Texts())
	}
	if !tt.HasText("alpha") || !tt.HasText("ssh://box") {
		t.Fatalf("configured connections missing from dialog: %v", tt.Texts())
	}
	if err := tt.Click("ssh://box"); err != nil {
		t.Fatalf("choose ssh connection: %v", err)
	}
	waitForShellTest(t, "connection restart RPCs", func() bool {
		return len(fake.callsOf("setmeta")) > 0 &&
			len(fake.callsOf("controllerdestroy")) > 0 &&
			len(fake.callsOf("controllerresync")) > resyncBefore
	})
	oref, meta := decodeSetMetaPayload(t, fake)
	if oref != "block:block-1" || meta["connection"] != "ssh://box" {
		t.Fatalf("setmeta payload oref=%q meta=%v", oref, meta)
	}
	order := recordCallOrder(fake, "setmeta", "setmeta", "controllerdestroy", "controllerresync")
	if len(order) != 3 || order[0] != "setmeta" || order[1] != "controllerdestroy" || order[2] != "controllerresync" {
		t.Fatalf("connection switch order = %v", order)
	}
	var resync struct {
		TabID   string `json:"tabid"`
		BlockID string `json:"blockid"`
	}
	if err := json.Unmarshal(fake.callsOf("controllerresync")[0].Data, &resync); err != nil {
		t.Fatalf("decode resync: %v", err)
	}
	if resync.TabID != "tab-1" || resync.BlockID != "block-1" {
		t.Fatalf("resync payload = %+v", resync)
	}

	remote := testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell",
		"connection": "ssh://box", "term:durable": false,
	})
	app.Snapshot.Set(remote)
	tt.Frame()
	if !tt.HasText("ssh://box") || !tt.HasText("Standard session") {
		t.Fatalf("remote terminal status missing: %v", tt.Texts())
	}
	app.handleBlockJobStatusEvent(wavesrv.WaveEvent{
		Event: "block:jobstatus",
		Data: map[string]any{
			"blockid": "block-1", "jobid": "job-1", "status": "connected",
		},
	})
	waitForShellTestUI(t, tt, "job status label", func() bool {
		return tt.HasText("Durable session (attached)")
	})

	// Clicking the connection button in the status bar opens the picker too.
	if err := tt.Click("ssh://box"); err != nil {
		t.Fatalf("click connection button: %v", err)
	}
	tt.Frame()
	if !app.connectionDialogSignal("block-1").Peek() {
		t.Fatal("connection button did not open connection dialog")
	}
}

func TestTerminalDurableToggleAndActionsMenu(t *testing.T) {
	t.Setenv("MYGO_GHOSTTY_VT", filepath.Join(t.TempDir(), "missing-ghostty-vt.dll"))
	settings := map[string]any{}
	connections := map[string]map[string]any{"ssh://box": {}}
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{"settings": settings, "connections": connections}, nil
		default:
			return nil, nil
		}
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, settings, connections)

	snap := testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell",
		"connection": "ssh://box", "term:durable": false,
	})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if !tt.HasText("Terminal actions") {
		t.Fatalf("terminal actions button missing: %v", tt.Texts())
	}
	waitForShellRPCIdle(t, fake)
	resyncBefore := len(fake.callsOf("controllerresync"))

	if err := tt.RightClick("Standard session"); err != nil {
		t.Fatalf("right-click terminal status: %v", err)
	}
	menu := tt.Menu()
	for _, want := range []string{"Switch connection…", "Paste", "Clear terminal", "Restart terminal", "Restart as durable session"} {
		found := false
		for _, item := range menu {
			if item == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("terminal context menu = %v, missing %q", menu, want)
		}
	}
	if err := tt.ChooseMenuItem("Restart as durable session"); err != nil {
		t.Fatalf("choose durable restart: %v", err)
	}
	waitForShellTest(t, "durable restart RPCs", func() bool {
		return len(fake.callsOf("setmeta")) > 0 &&
			len(fake.callsOf("controllerdestroy")) > 0 &&
			len(fake.callsOf("controllerresync")) > resyncBefore
	})
	oref, meta := decodeSetMetaPayload(t, fake)
	if oref != "block:block-1" || meta["term:durable"] != true {
		t.Fatalf("durable setmeta oref=%q meta=%v", oref, meta)
	}
	order := recordCallOrder(fake, "setmeta", "setmeta", "controllerdestroy", "controllerresync")
	if len(order) != 3 || order[0] != "setmeta" || order[1] != "controllerdestroy" || order[2] != "controllerresync" {
		t.Fatalf("durable restart order = %v", order)
	}
}

func TestGlobalRefocusDisableCtrlShiftArrowsAndSplitChord(t *testing.T) {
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

	snap := testSnapshot("notes", map[string]any{"title": "LeftPane"})
	snap.Layout = &wavesrv.LayoutState{
		RootNode: &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10,
			Children: []*wavesrv.LayoutNode{
				{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
				{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
			},
		},
		FocusedNodeID: "n1",
	}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()

	// Cmd/Ctrl+I refocuses the layout's focused leaf when local focus is unset.
	tt.Key(ui.Cmd, ui.KeyI)
	tt.Frame()
	if got := app.focusedNode.Peek(); got != "n1" {
		t.Fatalf("Cmd+I focused node = %q, want n1", got)
	}

	// Ctrl+Shift+Arrow moves focus in the layout by default.
	tt.Key(ui.Ctrl|ui.Shift, ui.KeyRight)
	tt.Frame()
	if got := app.focusedNode.Peek(); got != "n2" {
		t.Fatalf("Ctrl+Shift+Right focused node = %q, want n2", got)
	}
	app.applyFullConfig(map[string]any{"app:disablectrlshiftarrows": true}, "", "")
	tt.Key(ui.Ctrl|ui.Shift, ui.KeyLeft)
	tt.Frame()
	if got := app.focusedNode.Peek(); got != "n2" {
		t.Fatalf("disabled Ctrl+Shift+Left moved focus to %q, want n2", got)
	}
	app.applyFullConfig(map[string]any{"app:disablectrlshiftarrows": false}, "", "")
	tt.Key(ui.Ctrl|ui.Shift, ui.KeyLeft)
	tt.Frame()
	if got := app.focusedNode.Peek(); got != "n1" {
		t.Fatalf("re-enabled Ctrl+Shift+Left focused node = %q, want n1", got)
	}

	// Ctrl+Shift+S chord then arrows splits before/after.
	chordActions := []struct {
		key  ui.Key
		want string
	}{
		{ui.KeyRight, "splitright"},
		{ui.KeyLeft, "splitleft"},
		{ui.KeyUp, "splitup"},
		{ui.KeyDown, "splitdown"},
	}
	for i, tc := range chordActions {
		tt.Key(ui.Ctrl|ui.Shift, ui.KeyS)
		tt.Frame()
		if !app.chordActive() {
			t.Fatal("Ctrl+Shift+S did not arm split chord")
		}
		tt.Key(0, tc.key)
		tt.Frame()
		if app.chordActive() {
			t.Fatal("split chord did not clear after arrow key")
		}
		waitForShellTest(t, "chord createblock", func() bool {
			return len(fake.callsOf("createblock")) >= i+1
		})
		var payload struct {
			TargetBlockID string `json:"targetblockid"`
			TargetAction  string `json:"targetaction"`
		}
		if err := json.Unmarshal(fake.callsOf("createblock")[i].Data, &payload); err != nil {
			t.Fatalf("decode createblock: %v", err)
		}
		if payload.TargetBlockID != "block-1" || payload.TargetAction != tc.want {
			t.Fatalf("chord %d createblock = %+v, want target block-1 action %s", i, payload, tc.want)
		}
	}

	// The chord expires safely without splitting.
	countBefore := len(fake.callsOf("createblock"))
	tt.Key(ui.Ctrl|ui.Shift, ui.KeyS)
	tt.Frame()
	tt.Advance(chordTimeout + 100*time.Millisecond)
	if app.chordActive() {
		t.Fatal("split chord stayed armed after timeout")
	}
	tt.Key(0, ui.KeyRight)
	tt.Frame()
	time.Sleep(20 * time.Millisecond)
	if got := len(fake.callsOf("createblock")); got != countBefore {
		t.Fatalf("expired chord split the pane: createblock count %d -> %d", countBefore, got)
	}
}

func TestTerminalKeyHandlerHonorsSettingsAndChord(t *testing.T) {
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot("term", map[string]any{
		"title": "Terminal", "view": "term", "controller": "shell", "connection": "ssh://box",
	})
	snap.Layout = &wavesrv.LayoutState{
		RootNode: &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10,
			Children: []*wavesrv.LayoutNode{
				{ID: "n1", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
				{ID: "n2", FlexDirection: "column", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-2"}},
			},
		},
		FocusedNodeID: "n1",
	}
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes", "title": "RightPane"}}
	app.Snapshot.Set(snap)
	block := snap.Blocks["block-1"]

	app.applyFullConfig(map[string]any{"app:disablectrlshiftarrows": true}, "", "")
	if app.handleTerminalKey(block, nil, ui.Ctrl|ui.Shift, ui.KeyRight) {
		t.Fatal("terminal key handler consumed disabled Ctrl+Shift+Right")
	}
	if got := app.focusedNode.Peek(); got != "" {
		t.Fatalf("disabled terminal focus shortcut moved focus to %q", got)
	}
	app.applyFullConfig(map[string]any{"app:disablectrlshiftarrows": false}, "", "")
	if !app.handleTerminalKey(block, nil, ui.Ctrl|ui.Shift, ui.KeyRight) {
		t.Fatal("terminal key handler did not consume Ctrl+Shift+Right")
	}
	if got := app.focusedNode.Peek(); got != "n2" {
		t.Fatalf("terminal focus shortcut focused %q, want n2", got)
	}

	// Invalid second chord key clears the chord, is consumed, and does not split.
	app.beginSplitChord()
	if !app.handleTerminalKey(block, nil, 0, ui.KeyA) {
		t.Fatal("invalid chord key was not consumed")
	}
	if app.chordActive() {
		t.Fatal("invalid chord key left chord active")
	}
	if app.handleTerminalKey(block, nil, 0, ui.KeyRight) {
		// Plain arrow after a cleared chord should fall through to the program.
		t.Fatal("plain arrow consumed after chord was cleared")
	}

	// Cmd/Ctrl+G on a focused terminal opens the connection picker.
	if !app.handleTerminalKey(block, nil, ui.Cmd, ui.KeyG) {
		t.Fatal("terminal key handler did not consume Cmd/Ctrl+G")
	}
	if !app.connectionDialogSignal("block-1").Peek() {
		t.Fatal("Cmd/Ctrl+G did not open connection picker from terminal focus")
	}
}

func TestWindowMenuRefocusAndConnectionEntries(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	menu := app.buildMenu()
	view := findMenuItem(menu.Items(), "View")
	if view == nil {
		t.Fatal("View menu missing")
	}
	for _, want := range []struct {
		label       string
		accelerator string
	}{
		{"Refocus Block", "CmdOrCtrl+I"},
		{"Switch Connection…", "CmdOrCtrl+G"},
	} {
		item := findMenuItem(view.Submenu, want.label)
		if item == nil {
			t.Fatalf("View menu missing %q", want.label)
		}
		if item.Accelerator != want.accelerator {
			t.Fatalf("%s accelerator = %q, want %q", want.label, item.Accelerator, want.accelerator)
		}
	}
}

func TestTermBlockOptionsTrackCopyOnSelectAndConnection(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	block := &wavesrv.Block{OID: "block-1", Meta: map[string]any{"view": "term", "controller": "shell"}}
	app.recordTermBlockOptions(block.OID, resolveTermBlockOptions(nil, nil, block))
	if app.termBlockOptionsStale(block.OID, resolveTermBlockOptions(nil, nil, block)) {
		t.Error("unchanged terminal options reported stale")
	}
	if !app.termBlockOptionsStale(block.OID, resolveTermBlockOptions(map[string]any{"term:copyonselect": true}, nil, block)) {
		t.Error("term:copyonselect change did not mark terminal options stale")
	}
	connBlock := &wavesrv.Block{OID: "block-1", Meta: map[string]any{
		"view": "term", "controller": "shell", "connection": "ssh://box",
	}}
	if !app.termBlockOptionsStale(block.OID, resolveTermBlockOptions(nil, nil, connBlock)) {
		t.Error("connection change did not mark terminal options stale")
	}
}

func TestBlockJobStatusEventParsing(t *testing.T) {
	status, ok := parseBlockJobStatusEvent(map[string]any{
		"blockid": "block-1", "jobid": "job-1", "status": "disconnected", "donereason": "gone",
	})
	if !ok || status.BlockID != "block-1" || status.JobID != "job-1" || status.Status != "disconnected" || status.DoneReason != "gone" {
		t.Fatalf("parsed job status = %+v ok=%v", status, ok)
	}
	if _, ok := parseBlockJobStatusEvent(map[string]any{}); ok {
		t.Fatal("empty job status payload parsed")
	}
	app := NewApp(nil)
	defer app.Close()
	app.handleBlockJobStatusEvent(wavesrv.WaveEvent{
		Event: "block:jobstatus",
		Data:  map[string]any{"blockid": "block-1", "jobid": "j", "status": "connected"},
	})
	if got := app.blockJobStatus("block-1"); got == nil || got.Status != "connected" {
		t.Fatalf("stored job status = %+v", got)
	}
	label, _ := terminalStatusLabel("en", nil, nil, &wavesrv.Block{
		Meta: map[string]any{"view": "term", "controller": "shell", "connection": "ssh://box"},
	}, app.blockJobStatus("block-1"))
	if label != "Durable session (attached)" {
		t.Fatalf("status label = %q", label)
	}
	label, _ = terminalStatusLabel("zh-CN", nil, nil, &wavesrv.Block{
		Meta: map[string]any{"view": "term", "controller": "shell"},
	}, nil)
	if label != "标准会话" {
		t.Fatalf("zh status label = %q", label)
	}
}
