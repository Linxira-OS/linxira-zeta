// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestAggregateResourceTreesParentChildDedupAndStaleRoots(t *testing.T) {
	procs := []sysmon.ProcessInfo{
		rm16Proc(100, 1, "shell", 2, true, 10, true, 1, "S"),
		rm16Proc(101, 100, "child", 3, true, 20, true, 1, "S"),
		rm16Proc(102, 101, "grandchild", 1, true, 5, true, 1, "S"),
		rm16Proc(200, 1, "other-shell", 4, true, 30, true, 1, "S"),
		rm16Proc(300, 999, "unrelated", 9, true, 100, true, 1, "S"),
	}
	agg := aggregateResourceTrees([]int{100, 200, 101}, procs)
	if agg.MatchedRoots != 3 || len(agg.MissingRoots) != 0 {
		t.Fatalf("roots = matched %d missing %v", agg.MatchedRoots, agg.MissingRoots)
	}
	if got := rm16ProcessNames(agg.Rows); strings.Join(got, ",") != "shell,other-shell,child,grandchild" {
		t.Fatalf("rows = %v", got)
	}
	if len(agg.Rows) != 4 || agg.CPU != 10 || agg.RSSMB != 65 {
		t.Fatalf("aggregate = rows %d cpu %v rss %v", len(agg.Rows), agg.CPU, agg.RSSMB)
	}
	if !agg.HasCPU || !agg.HasRSS || agg.PartialCPU || agg.PartialRSS {
		t.Fatalf("flags = %+v", agg)
	}

	stale := aggregateResourceTrees([]int{999, 100}, procs)
	if len(stale.MissingRoots) != 1 || stale.MissingRoots[0] != 999 {
		t.Fatalf("stale roots = %v", stale.MissingRoots)
	}
	if len(stale.Rows) != 3 || stale.MatchedRoots != 1 {
		t.Fatalf("stale aggregate = %+v", stale)
	}
}

func TestAggregateResourceTreesSurvivesCyclesAndPartialReadings(t *testing.T) {
	cycle := []sysmon.ProcessInfo{
		rm16Proc(100, 101, "a", 1, true, 10, true, 1, "S"),
		rm16Proc(101, 100, "b", 2, true, 20, true, 1, "S"),
		rm16Proc(102, 102, "self", 0, false, 0, false, 1, "S"),
	}
	agg := aggregateResourceTrees([]int{100}, cycle)
	if len(agg.Rows) != 2 || agg.CPU != 3 || agg.RSSMB != 30 {
		t.Fatalf("mutual cycle = %+v", agg)
	}
	self := aggregateResourceTrees([]int{102, 102}, cycle)
	if len(self.Rows) != 1 || len(self.Roots) != 1 {
		t.Fatalf("self cycle/duplicate root = %+v", self)
	}

	partial := aggregateResourceTrees([]int{100}, []sysmon.ProcessInfo{
		rm16Proc(100, 1, "shell", 0, false, 10, true, 1, "S"),
		rm16Proc(101, 100, "child", 2, true, 0, false, 1, "S"),
	})
	if !partial.HasCPU || !partial.PartialCPU || !partial.HasRSS || !partial.PartialRSS {
		t.Fatalf("partial flags = %+v", partial)
	}
	if partial.CPU != 2 || partial.RSSMB != 10 {
		t.Fatalf("partial totals = %+v", partial)
	}
}

func TestTopResourceProcessesSortsByCPUThenRSSAndCaps(t *testing.T) {
	procs := make([]sysmon.ProcessInfo, 0, 10)
	for i := range 10 {
		cpu := float64(i)
		hasCPU := i != 9
		procs = append(procs, sysmon.ProcessInfo{
			PID: 100 + i, Name: fmt.Sprintf("p%d", i),
			CPU: cpu, HasCPU: hasCPU,
			RSSMB: float64(100 - i), HasRSS: true,
		})
	}
	all := topResourceProcesses(procs, 0)
	if all[len(all)-1].HasCPU {
		t.Fatalf("row without CPU reading should sort last: %+v", all)
	}
	top := topResourceProcesses(procs, resourceTopProcessLimit)
	if len(top) != resourceTopProcessLimit {
		t.Fatalf("top len = %d", len(top))
	}
	for i := 1; i < len(top); i++ {
		if top[i-1].HasCPU != top[i].HasCPU {
			if !top[i-1].HasCPU {
				t.Fatalf("missing CPU reading sorted before a reported one: %+v", top)
			}
			continue
		}
		if top[i-1].HasCPU && top[i-1].CPU < top[i].CPU {
			t.Fatalf("CPU order = %+v", top)
		}
	}
}

func TestParseResourceLimitDrafts(t *testing.T) {
	cases := []struct {
		cpu, mem  string
		wantCPU   float64
		wantMem   int64
		wantError i18n.Key
	}{
		{"", "", 0, 0, ""},
		{"2", "1024", 2, 1024, ""},
		{"0.5", "0", 0.5, 0, ""},
		{"-1", "10", 0, 0, i18n.ResourceInvalidCPU},
		{"NaN", "10", 0, 0, i18n.ResourceInvalidCPU},
		{"1", "-5", 0, 0, i18n.ResourceInvalidMemory},
		{"1", "1.5", 0, 0, i18n.ResourceInvalidMemory},
		{"1", "nope", 0, 0, i18n.ResourceInvalidMemory},
	}
	for _, tc := range cases {
		cpu, mem, key := parseResourceLimitDrafts(tc.cpu, tc.mem)
		if cpu != tc.wantCPU || mem != tc.wantMem || key != tc.wantError {
			t.Errorf("parse(%q,%q) = %v,%v,%q; want %v,%v,%q",
				tc.cpu, tc.mem, cpu, mem, key, tc.wantCPU, tc.wantMem, tc.wantError)
		}
	}
}

func TestResourceErrorClassification(t *testing.T) {
	if !resourceRestartRequiredText("block.SetResourceLimits: resource limits require restarting the terminal") {
		t.Fatal("restart-required phrase not classified")
	}
	if resourceRestartRequiredText("hard resource limits are not supported on this platform") {
		t.Fatal("unsupported error classified as restart")
	}
	if !resourceUnsupportedText("block.SetResourceLimits: hard resource limits are not supported on macOS") {
		t.Fatal("unsupported phrase not classified")
	}
	if resourceUnsupportedText("resource limits require restarting the terminal") {
		t.Fatal("restart error classified as unsupported")
	}
}

func TestResourceLimitCapabilityByModePlatformAndConnection(t *testing.T) {
	empty := &wavesrv.ControllerStatusData{ResourceMode: ""}
	cases := []struct {
		goos  string
		mode  string
		local bool
		want  bool
	}{
		{"linux", "", true, true},
		{"windows", "", true, true},
		{"darwin", "", true, false},
		{"linux", "", false, false},
		{"windows", "", false, false},
		{"linux", "unsupported", true, false},
		{"darwin", "unsupported", true, false},
		{"linux", "systemd-scope", true, true},
		{"windows", "windows-job", true, true},
		{"linux", "some-future-mode", true, false},
	}
	for _, tc := range cases {
		status := empty
		if tc.mode != "" {
			status = &wavesrv.ControllerStatusData{ResourceMode: tc.mode}
		}
		if got := resourceLimitSupportedFor(tc.goos, status, tc.local); got != tc.want {
			t.Errorf("supported(%s,%q,local=%v) = %v, want %v", tc.goos, tc.mode, tc.local, got, tc.want)
		}
	}
	if resourceLimitSupportedFor("linux", nil, true) != true {
		t.Fatal("local Linux terminal without a status should be supported")
	}
	if resourceLimitSupportedFor("darwin", nil, true) != false {
		t.Fatal("macOS terminal without a status must be unsupported")
	}
}

func TestResourceLocalTerminalBlockRejectsRemoteAndWSL(t *testing.T) {
	cases := []struct {
		connection string
		want       bool
	}{
		{"", true},
		{"local", true},
		{"local:work", true},
		{"ssh://box", false},
		{"wsl://Ubuntu", false},
		{"docker://x", false},
	}
	for _, tc := range cases {
		meta := map[string]any{"view": "term"}
		if tc.connection != "" {
			meta["connection"] = tc.connection
		}
		block := &wavesrv.Block{Meta: meta}
		if got := resourceLocalTerminalBlock(block); got != tc.want {
			t.Errorf("local(%q) = %v, want %v", tc.connection, got, tc.want)
		}
	}
}

func TestResourceLimitSummaryHonestForEmptyAndUnsupported(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")

	unknown := &wavesrv.ControllerStatusData{BlockID: "b1", ResourceMode: "", ResourceCPUCores: 0, ResourceMemoryMB: 0}
	if got := app.resourceLimitSummary(unknown, false); got != "Not enforced" {
		t.Fatalf("remote empty mode summary = %q", got)
	}
	if resourceLimitPlatformSupported(runtime.GOOS) {
		if got := app.resourceLimitSummary(unknown, true); got != "Unlimited" {
			t.Fatalf("local empty mode summary = %q", got)
		}
	}
	unsupported := &wavesrv.ControllerStatusData{BlockID: "b1", ResourceMode: "unsupported", ResourceError: "SSH scopes are unsupported"}
	if got := app.resourceLimitSummary(unsupported, true); got != "Not enforced" {
		t.Fatalf("unsupported summary = %q", got)
	}
	unlimited := &wavesrv.ControllerStatusData{BlockID: "b1", ResourceMode: "systemd-scope"}
	if got := app.resourceLimitSummary(unlimited, true); got != "Unlimited · Unlimited" {
		t.Fatalf("unlimited summary = %q", got)
	}
	capped := &wavesrv.ControllerStatusData{BlockID: "b1", ResourceMode: "windows-job", ResourceCPUCores: 2, ResourceMemoryMB: 1024}
	if got := app.resourceLimitSummary(capped, true); got != "2 CPU · 1024 MB" {
		t.Fatalf("capped summary = %q", got)
	}
}

func TestPrimeResourceDraftsOnlyUsesReportedCaps(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")

	newState := func() *resourcePanelState {
		return &resourcePanelState{
			limitBlockID: "block-1",
			cpuDraft:     ui.NewSignal(""),
			memDraft:     ui.NewSignal(""),
		}
	}

	state := newState()
	app.storeResourceStatus("block-1", &wavesrv.ControllerStatusData{
		BlockID: "block-1", ResourceMode: "", ResourceCPUCores: 2, ResourceMemoryMB: 1024,
	}, nil)
	app.primeResourceDrafts(state)
	if state.cpuDraft.Peek() != "" || state.memDraft.Peek() != "" || !state.draftPrimed {
		t.Fatalf("unsupported remote empty mode wrote drafts: cpu=%q mem=%q primed=%v",
			state.cpuDraft.Peek(), state.memDraft.Peek(), state.draftPrimed)
	}
	if resourceLimitPlatformSupported(runtime.GOOS) {
		state = newState()
		state.limitLocal = true
		app.primeResourceDrafts(state)
		if state.cpuDraft.Peek() != "0" || state.memDraft.Peek() != "0" {
			t.Fatalf("local empty mode should prime unlimited drafts: cpu=%q mem=%q",
				state.cpuDraft.Peek(), state.memDraft.Peek())
		}
	}

	state = newState()
	app.storeResourceStatus("block-1", &wavesrv.ControllerStatusData{
		BlockID: "block-1", ResourceMode: "systemd-scope", ResourceCPUCores: 2.5, ResourceMemoryMB: 1536,
	}, nil)
	app.primeResourceDrafts(state)
	if state.cpuDraft.Peek() != "2.5" || state.memDraft.Peek() != "1536" {
		t.Fatalf("reported caps not primed: cpu=%q mem=%q",
			state.cpuDraft.Peek(), state.memDraft.Peek())
	}

	state = newState()
	state.cpuDraft.Set("7")
	state.draftTouched = true
	app.primeResourceDrafts(state)
	if state.cpuDraft.Peek() != "7" || state.memDraft.Peek() != "" {
		t.Fatalf("user draft overwritten: cpu=%q mem=%q",
			state.cpuDraft.Peek(), state.memDraft.Peek())
	}
}

func TestSetResourceLimitsRPCWithFakeBackend(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	t.Cleanup(func() { _ = rpc.Close() })
	mode := "success"
	var gotBlock string
	var gotCPU float64
	var gotMem int64
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "block" || method != "SetResourceLimits" {
			return nil, fmt.Errorf("unexpected service %s.%s", service, method)
		}
		if len(args) != 3 {
			return nil, fmt.Errorf("args = %d", len(args))
		}
		if err := json.Unmarshal(args[0], &gotBlock); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(args[1], &gotCPU); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(args[2], &gotMem); err != nil {
			return nil, err
		}
		switch mode {
		case "restart":
			return nil, errors.New("block.SetResourceLimits: resource limits require restarting the terminal")
		case "unsupported":
			return nil, errors.New("block.SetResourceLimits: hard resource limits are not supported on macOS")
		}
		return map[string]any{
			"blockid": "block-1", "resourcemode": "windows-job",
			"resourcecpucores": 2.0, "resourcememorymb": 1024,
		}, nil
	}
	app := NewApp(client)
	defer app.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	success := app.setResourceLimitsRPC(ctx, "block-1", 2, 1024)
	if success.ErrText != "" || success.RestartRequired || success.Unsupported {
		t.Fatalf("success outcome = %+v", success)
	}
	if success.Status == nil || success.Status.ResourceMode != "windows-job" || success.Status.ResourceMemoryMB != 1024 {
		t.Fatalf("success status = %+v", success.Status)
	}
	if gotBlock != "block-1" || gotCPU != 2 || gotMem != 1024 {
		t.Fatalf("backend args = %q %v %v", gotBlock, gotCPU, gotMem)
	}

	mode = "restart"
	restart := app.setResourceLimitsRPC(ctx, "block-1", 1, 512)
	if !restart.RestartRequired || restart.Unsupported || restart.Status != nil {
		t.Fatalf("restart outcome = %+v", restart)
	}
	if !strings.Contains(restart.ErrText, resourceRestartErrorText) {
		t.Fatalf("restart error = %q", restart.ErrText)
	}

	mode = "unsupported"
	unsupported := app.setResourceLimitsRPC(ctx, "block-1", 1, 512)
	if !unsupported.Unsupported || unsupported.RestartRequired || unsupported.Status != nil {
		t.Fatalf("unsupported outcome = %+v", unsupported)
	}
	if !strings.Contains(unsupported.ErrText, resourceUnsupportedErrorText) {
		t.Fatalf("unsupported error = %q", unsupported.ErrText)
	}
}

func TestResourceHoverPanelOpensAndUnsupportedDisablesApply(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	t.Cleanup(func() { _ = rpc.Close() })
	var mu sync.Mutex
	getCalls, setCalls := 0, 0
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		mu.Lock()
		defer mu.Unlock()
		if service != "block" {
			return nil, fmt.Errorf("unexpected service %s.%s", service, method)
		}
		switch method {
		case "GetControllerStatus":
			getCalls++
			return map[string]any{
				"blockid": "child-term", "shellprocpid": 100,
				"resourcemode":  "unsupported",
				"resourceerror": "hard resource limits are not supported on macOS",
			}, nil
		case "SetResourceLimits":
			setCalls++
			return nil, nil
		}
		return nil, fmt.Errorf("unexpected service %s.%s", service, method)
	}

	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("pane", map[string]any{"pane:active": "child-notes"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{{ID: "leaf", Data: &wavesrv.LayoutData{BlockID: "pane-1"}}},
	}}
	snap.Blocks = map[string]*wavesrv.Block{
		"pane-1": {
			OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "child-notes"},
			SubBlockIDs: []string{"child-term", "child-notes"},
		},
		"child-term":  {OID: "child-term", Meta: map[string]any{"view": "term", "title": "Shell"}},
		"child-notes": {OID: "child-notes", Meta: map[string]any{"view": "notes", "title": "Scratch"}},
	}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{
		TS: 1700000000000,
		Processes: []sysmon.ProcessInfo{
			rm16Proc(100, 1, "zeta-shell", 2, true, 10, true, 1, "S"),
			rm16Proc(101, 100, "builder", 3, true, 20, true, 1, "S"),
		},
	}, true)

	tt := ui.NewTester(app.View, 1000, 700)
	t.Cleanup(tt.Close)
	tt.Frame()
	if tt.HasText("Resource usage — Work") {
		t.Fatalf("resource panel visible before hover: %v", tt.Texts())
	}
	app.Client = client
	if err := tt.Hover("Work"); err != nil {
		t.Fatalf("hover tab: %v", err)
	}
	waitForShellTestUI(t, tt, "resource status", func() bool {
		return app.resourceControllerSnapshot("child-term").Loaded
	})
	tt.Frame()
	for _, want := range []string{
		"Resource usage — Work", "Unsupported",
		"Hard limits are not supported: hard resource limits are not supported on macOS",
		"Top processes", "zeta-shell", "builder", "2 processes",
	} {
		if !tt.HasText(want) {
			t.Errorf("resource panel missing %q; texts=%v", want, tt.Texts())
		}
	}
	if _, ok := tt.Find("Apply"); !ok {
		t.Fatalf("Apply button missing: %v", tt.Texts())
	}
	// The unsupported mode disables Apply: a click must not reach the
	// SetResourceLimits path even though the button is on screen.
	if err := tt.Click("Apply"); err == nil {
		tt.Frame()
	}
	mu.Lock()
	gotGets, gotSets := getCalls, setCalls
	mu.Unlock()
	if gotGets == 0 {
		t.Fatal("controller status was never polled")
	}
	if gotSets != 0 {
		t.Fatalf("unsupported Apply reached backend %d times", gotSets)
	}
	// Leaving the hover surface closes the popover and stops its poller.
	state := app.resourcePanels["tab:tab-1"]
	tt.MoveTo(ui.Point{X: 800, Y: 680})
	waitForShellTestUI(t, tt, "popover close", func() bool {
		return state != nil && !state.open.Peek()
	})
	waitForShellTestUI(t, tt, "resource poller stop", func() bool {
		app.resourceMu.Lock()
		defer app.resourceMu.Unlock()
		return !app.resourcePolling
	})
}

func TestResourceHoverPanelOpensForPaneTab(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	t.Cleanup(func() { _ = rpc.Close() })
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service != "block" || method != "GetControllerStatus" {
			return nil, fmt.Errorf("unexpected service %s.%s", service, method)
		}
		return map[string]any{
			"blockid": "child-1", "shellprocpid": 100,
			"resourcemode": "windows-job", "resourcecpucores": 1.0, "resourcememorymb": 512,
		}, nil
	}

	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("pane", map[string]any{"pane:active": "child-2"})
	snap.Layout = &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{{ID: "leaf", Data: &wavesrv.LayoutData{BlockID: "pane-1"}}},
	}}
	snap.Blocks = map[string]*wavesrv.Block{
		"pane-1": {
			OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "child-2"},
			SubBlockIDs: []string{"child-1", "child-2"},
		},
		"child-1": {OID: "child-1", Meta: map[string]any{"view": "term", "title": "Pane Shell"}},
		"child-2": {OID: "child-2", Meta: map[string]any{"view": "notes", "title": "Pane Other"}},
	}
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{
		TS:        1700000000000,
		Processes: []sysmon.ProcessInfo{rm16Proc(100, 1, "pane-shell", 5, true, 8, true, 1, "S")},
	}, true)

	tt := ui.NewTester(app.View, 1000, 700)
	t.Cleanup(tt.Close)
	tt.Frame()
	app.Client = client
	if err := tt.Hover("Pane Shell"); err != nil {
		t.Fatalf("hover pane tab: %v", err)
	}
	waitForShellTestUI(t, tt, "pane resource status", func() bool {
		return app.resourceControllerSnapshot("child-1").Loaded
	})
	tt.Frame()
	for _, want := range []string{
		"Resource usage — Pane Shell", "Terminal process tree in this pane tab",
		"Windows Job Object", "Applies to: Pane Shell", "1 CPU · 512 MB", "pane-shell",
	} {
		if !tt.HasText(want) {
			t.Errorf("pane resource panel missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestResourceHoverPanelLoadsInactiveBigTab(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(string, json.RawMessage) (any, error) { return nil, nil })
	t.Cleanup(func() { _ = rpc.Close() })
	fake.serviceHandler = func(service, method string, args []json.RawMessage) (any, error) {
		if service == "block" && method == "GetControllerStatus" {
			return map[string]any{
				"blockid": "inactive-term", "shellprocpid": 500,
				"resourcemode": "systemd-scope", "resourcecpucores": 1.0, "resourcememorymb": 256,
			}, nil
		}
		if service != "object" || method != "GetObject" || len(args) != 1 {
			return nil, fmt.Errorf("unexpected service %s.%s", service, method)
		}
		var oref string
		if err := json.Unmarshal(args[0], &oref); err != nil {
			return nil, err
		}
		switch oref {
		case "tab:tab-2":
			return map[string]any{
				"oid": "tab-2", "name": "Other", "layoutstate": "layout-2",
				"blockids": []string{"inactive-term"},
			}, nil
		case "layout:layout-2":
			return map[string]any{
				"oid": "layout-2", "rootnode": map[string]any{
					"id": "root", "flexDirection": "row", "size": 10,
					"children": []map[string]any{{
						"id": "leaf", "flexDirection": "row", "size": 10,
						"data": map[string]any{"blockId": "inactive-term"},
					}},
				},
			}, nil
		case "block:inactive-term":
			return map[string]any{
				"oid":  "inactive-term",
				"meta": map[string]any{"view": "term", "title": "Deferred Shell"},
			}, nil
		}
		return nil, fmt.Errorf("unexpected object %q", oref)
	}

	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(app.Close)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snap := testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}, {ID: "tab-2", Name: "Other"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{
		TS:        1700000000000,
		Processes: []sysmon.ProcessInfo{rm16Proc(500, 1, "deferred-shell", 1, true, 4, true, 1, "S")},
	}, true)

	tt := ui.NewTester(app.View, 1000, 700)
	t.Cleanup(tt.Close)
	tt.Frame()
	app.Client = client
	if err := tt.Hover("Other"); err != nil {
		t.Fatalf("hover inactive tab: %v", err)
	}
	waitForShellTestUI(t, tt, "inactive tab resources", func() bool {
		state := app.resourcePanels["tab:tab-2"]
		return state != nil && state.inactiveLoaded && !state.inactiveLoading &&
			app.resourceControllerSnapshot("inactive-term").Loaded
	})
	tt.Frame()
	for _, want := range []string{
		"Resource usage — Other", "Applies to: Deferred Shell",
		"systemd user scope", "1 CPU · 256 MB", "deferred-shell",
	} {
		if !tt.HasText(want) {
			t.Errorf("inactive tab resource panel missing %q; texts=%v", want, tt.Texts())
		}
	}
}
