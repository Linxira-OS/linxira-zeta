// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"testing"

	"github.com/egoist/mygo/ui"
)

func TestNormalizeWindowLayout(t *testing.T) {
	cases := map[string]string{
		"":          layoutTiled,
		"  ":        layoutTiled,
		"tiled":     layoutTiled,
		" TILED ":   layoutTiled,
		"sidebar":   layoutSidebar,
		" Sidebar ": layoutSidebar,
		"studio":    layoutStudio,
		"STUDIO":    layoutStudio,
		"floating":  layoutTiled,
		"dock":      layoutTiled,
		"bogus":     layoutTiled,
	}
	for raw, want := range cases {
		if got := normalizeWindowLayout(raw); got != want {
			t.Errorf("normalizeWindowLayout(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestWindowLayoutConfigDrivesShellState(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()

	if app.windowLayout() != layoutTiled || app.leftRailOpen.Peek() {
		t.Fatalf("default layout = %q railOpen=%v", app.windowLayout(), app.leftRailOpen.Peek())
	}
	for _, reserved := range []string{layoutFloating, layoutDock, "unknown"} {
		app.applyFullConfig(map[string]any{layoutSettingKey: reserved}, "", "")
		if app.windowLayout() != layoutTiled {
			t.Errorf("%s layout = %q, want tiled", reserved, app.windowLayout())
		}
		if app.leftRailOpen.Peek() {
			t.Errorf("%s layout opened the rail", reserved)
		}
	}

	app.applyFullConfig(map[string]any{layoutSettingKey: layoutSidebar}, "", "")
	if app.windowLayout() != layoutSidebar || !app.leftRailOpen.Peek() {
		t.Fatalf("sidebar layout = %q railOpen=%v, want open", app.windowLayout(), app.leftRailOpen.Peek())
	}
	app.applyFullConfig(map[string]any{layoutSettingKey: layoutStudio}, "", "")
	if app.windowLayout() != layoutStudio || !app.leftRailOpen.Peek() {
		t.Fatalf("studio layout = %q railOpen=%v, want open", app.windowLayout(), app.leftRailOpen.Peek())
	}
	app.applyFullConfig(map[string]any{layoutSettingKey: layoutTiled}, "", "")
	if app.windowLayout() != layoutTiled || app.leftRailOpen.Peek() {
		t.Fatalf("tiled layout = %q railOpen=%v, want closed", app.windowLayout(), app.leftRailOpen.Peek())
	}
}

func TestWindowLayoutSpecOptions(t *testing.T) {
	spec, ok := settingsSpecByKey[layoutSettingKey]
	if !ok {
		t.Fatal("window:layout is not in the native settings sheet")
	}
	if spec.Section != "general" {
		t.Fatalf("window:layout section = %q, want general", spec.Section)
	}
	var values []string
	for _, opt := range spec.Options {
		values = append(values, opt.Value)
	}
	if len(values) != 3 || values[0] != layoutTiled || values[1] != layoutSidebar || values[2] != layoutStudio {
		t.Fatalf("selectable layout values = %v", values)
	}
	var disabled []string
	for _, opt := range spec.DisabledOptions {
		disabled = append(disabled, opt.Value)
	}
	if len(disabled) != 2 || disabled[0] != layoutFloating || disabled[1] != layoutDock {
		t.Fatalf("reserved layout values = %v", disabled)
	}
	// A profile that already carries a reserved value displays the Tiled
	// fallback instead of inventing a third option.
	st := newSettingsState()
	st.settings = map[string]any{layoutSettingKey: layoutFloating}
	st.initSignals()
	if got := st.currentValue(spec); got != layoutTiled {
		t.Fatalf("floating profile displays %q, want tiled", got)
	}
}

func TestWindowLayoutSettingsSaveThroughWavesrv(t *testing.T) {
	stubServePagesCLI(t, []byte("\n"), nil)
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		switch cmd {
		case "getfullconfig":
			return map[string]any{
				"settings": map[string]any{
					"app:language":  "en",
					"window:layout": layoutTiled,
				},
				"version": "1.2.3",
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
	app.openSettingsDialog()
	var st *settingsState
	waitForShellTestUI(t, tt, "settings load", func() bool {
		st = app.settingsStates[settingsDialogStateKey]
		return st != nil && !st.loading && len(st.initial) > 0
	})
	tt.Frame()
	for _, want := range []string{
		"Window layout", "Tiled", "Sidebar", "Studio",
		"Floating (reserved)", "Dock (reserved)",
		"Floating and Dock are reserved and open as Tiled.",
	} {
		if !tt.HasText(want) {
			t.Errorf("layout setting missing %q; texts=%v", want, tt.Texts())
		}
	}
	st.values[layoutSettingKey].Set(layoutStudio)
	tt.Frame()
	if err := tt.Click("Save settings"); err != nil {
		t.Fatalf("save settings: %v", err)
	}
	waitForShellTestUI(t, tt, "setconfig", func() bool {
		return len(fake.callsOf("setconfig")) > 0
	})
	var updates map[string]any
	if err := json.Unmarshal(fake.callsOf("setconfig")[0].Data, &updates); err != nil {
		t.Fatalf("decode setconfig: %v", err)
	}
	if got := updates[layoutSettingKey]; got != layoutStudio {
		t.Fatalf("setconfig window:layout = %v, want studio", got)
	}
	if app.windowLayout() != layoutStudio {
		t.Fatalf("saved layout = %q, want studio", app.windowLayout())
	}
	if !app.leftRailOpen.Peek() {
		t.Fatal("saving Studio did not open the left rail")
	}
}
