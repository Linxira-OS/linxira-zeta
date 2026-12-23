// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
)

func TestDetachTabToNewWindowCallsHostHook(t *testing.T) {
	fake, client, _ := newShellRPCFake(t, nil)
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "workspace" || method != "MoveTabToNewWindow" {
			return nil, errors.New("unexpected service call " + service + "." + method)
		}
		return map[string]any{
			"windowid": "win-2", "workspaceid": "ws-2", "tabid": "tab-1",
			"sourceempty": false,
		}, nil
	}
	app := NewApp(client)
	defer app.Close()
	app.Snapshot.Set(testSnapshot("notes", nil))
	var gotWindow string
	var gotX, gotY int
	opened := make(chan struct{}, 1)
	app.Hooks.OpenWindow = func(windowID string, x, y int) {
		gotWindow, gotX, gotY = windowID, x, y
		opened <- struct{}{}
	}
	app.detachTabToNewWindow("tab-1", 120, 140)
	select {
	case <-opened:
	case <-time.After(2 * time.Second):
		t.Fatal("OpenWindow hook was not called")
	}
	if gotWindow != "win-2" || gotX != 120 || gotY != 140 {
		t.Fatalf("OpenWindow = %q (%d,%d), want win-2 (120,140)", gotWindow, gotX, gotY)
	}
}

func TestDetachLastTabDestroysEmptySourceWindow(t *testing.T) {
	fake, client, _ := newShellRPCFake(t, nil)
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "workspace" || method != "MoveTabToNewWindow" {
			return nil, errors.New("unexpected service call " + service + "." + method)
		}
		return map[string]any{
			"windowid": "win-2", "workspaceid": "ws-2", "tabid": "tab-1",
			"sourcewindowid": "win-1", "sourceempty": true,
		}, nil
	}
	app := NewApp(client)
	defer app.Close()
	app.Snapshot.Set(testSnapshot("notes", nil))
	opened := make(chan struct{}, 1)
	destroyed := make(chan struct{}, 1)
	app.Hooks.OpenWindow = func(string, int, int) { opened <- struct{}{} }
	app.Hooks.DestroyWindow = func() { destroyed <- struct{}{} }
	app.detachTabToNewWindow("tab-1", -1, -1)
	select {
	case <-opened:
	case <-time.After(2 * time.Second):
		t.Fatal("OpenWindow hook was not called")
	}
	select {
	case <-destroyed:
	case <-time.After(2 * time.Second):
		t.Fatal("DestroyWindow hook was not called for empty source")
	}
}

func TestDetachPaneChildToNewWindowCallsHostHook(t *testing.T) {
	fake, client, _ := newShellRPCFake(t, nil)
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "workspace" || method != "MoveSubBlockToNewWindow" {
			return nil, errors.New("unexpected service call " + service + "." + method)
		}
		return map[string]any{
			"windowid": "win-3", "workspaceid": "ws-3", "tabid": "tab-3",
			"blockid": "child-1", "paneid": "pane-1", "sourcetabid": "tab-1",
		}, nil
	}
	app := NewApp(client)
	defer app.Close()
	app.Snapshot.Set(testSnapshot("notes", nil))
	got := make(chan string, 1)
	app.Hooks.OpenWindow = func(windowID string, x, y int) { got <- windowID }
	app.detachPaneChildToNewWindow("pane-1", "child-1", 30, 40)
	select {
	case windowID := <-got:
		if windowID != "win-3" {
			t.Fatalf("window id = %q, want win-3", windowID)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("OpenWindow hook was not called")
	}
}

func TestDropPointOutsideWindowDetection(t *testing.T) {
	_, client, _ := newShellRPCFake(t, nil)
	app := NewApp(client)
	defer app.Close()
	app.Snapshot.Set(testSnapshot("notes", nil))
	tt := ui.NewTester(app.View, 800, 600)
	defer tt.Close()
	tt.Frame()
	if app.pointOutsideWindow(ui.Point{X: 10, Y: 10}) {
		t.Fatal("inside point reported outside")
	}
	if !app.pointOutsideWindow(ui.Point{X: -1, Y: 10}) || !app.pointOutsideWindow(ui.Point{X: 10, Y: 700}) {
		t.Fatal("outside points not detected")
	}
}
