// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
)

func rm16TestSnap(procs ...sysmon.ProcessInfo) sysmon.Snapshot {
	return sysmon.Snapshot{
		TS:        1700000000000,
		CPU:       sysmon.CPUMetrics{Usage: 12, HasUsage: true},
		Memory:    sysmon.MemoryMetrics{TotalGB: 16, UsedGB: 4, AvailableGB: 12, Has: true},
		Processes: procs,
	}
}

func rm16Proc(pid, ppid int, name string, cpu float64, hasCPU bool, rss float64, hasRSS bool, threads int, state string) sysmon.ProcessInfo {
	return sysmon.ProcessInfo{
		PID: pid, PPID: ppid, Name: name, State: state, Threads: threads,
		CPU: cpu, HasCPU: hasCPU, RSSMB: rss, HasRSS: hasRSS,
	}
}

func rm16ProcessNames(rows []sysmon.ProcessInfo) []string {
	out := make([]string, len(rows))
	for i, row := range rows {
		out[i] = row.Name
	}
	return out
}

func TestRMFreezeReducerFreezesSnapshotAndSortOrder(t *testing.T) {
	latest := rm16TestSnap(rm16Proc(1, 0, "a", 10, true, 5, true, 1, "R"))
	order := rmOrder{Column: rmSortName, Ascending: true}
	state := rmReduceFreeze(rmFreezeState{}, true, latest, order)
	if !state.Frozen {
		t.Fatal("Ctrl held did not freeze")
	}
	if state.Order != order {
		t.Fatalf("frozen order = %+v, want %+v", state.Order, order)
	}
	if len(state.Snapshot.Processes) != 1 || state.Snapshot.Processes[0].Name != "a" {
		t.Fatalf("frozen snapshot = %+v", state.Snapshot)
	}
	// Mutating the caller snapshot must not change the frozen copy.
	latest.Processes[0].Name = "changed"
	if state.Snapshot.Processes[0].Name != "a" {
		t.Fatal("frozen snapshot shares slice with latest")
	}

	newer := rm16TestSnap(rm16Proc(2, 0, "b", 99, true, 50, true, 4, "S"))
	otherOrder := rmOrder{Column: rmSortCPU, Ascending: false}
	still := rmReduceFreeze(state, true, newer, otherOrder)
	if !still.Frozen || still.Order != order || still.Snapshot.Processes[0].Name != "a" {
		t.Fatalf("while Ctrl remains held state changed: %+v", still)
	}

	resumed := rmReduceFreeze(still, false, newer, otherOrder)
	if resumed.Frozen || len(resumed.Snapshot.Processes) != 0 {
		t.Fatalf("release did not clear freeze: %+v", resumed)
	}
	again := rmReduceFreeze(resumed, true, newer, otherOrder)
	if !again.Frozen || again.Snapshot.Processes[0].Name != "b" || again.Order != otherOrder {
		t.Fatalf("re-freeze did not capture latest: %+v", again)
	}
}

func TestRMBuildRowsFilterAndSort(t *testing.T) {
	snap := rm16TestSnap(
		rm16Proc(10, 1, "Alpha", 5, true, 20, true, 2, "R"),
		rm16Proc(20, 1, "beta", 25, true, 10, true, 1, "S"),
		rm16Proc(30, 10, "Gamma", 0, false, 0, false, 3, ""),
	)
	names := func(rows []sysmon.ProcessInfo) string { return strings.Join(rm16ProcessNames(rows), ",") }

	if got := names(rmBuildRows(snap, "ALPHA", rmOrder{Column: rmSortPID, Ascending: true})); got != "Alpha" {
		t.Errorf("name filter = %q", got)
	}
	if got := names(rmBuildRows(snap, "30", rmOrder{Column: rmSortPID, Ascending: true})); got != "Gamma" {
		t.Errorf("PID filter = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortName, Ascending: true})); got != "Alpha,beta,Gamma" {
		t.Errorf("name ascending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortName, Ascending: false})); got != "Gamma,beta,Alpha" {
		t.Errorf("name descending = %q", got)
	}
	// Missing CPU readings sort last in both directions.
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortCPU, Ascending: false})); got != "beta,Alpha,Gamma" {
		t.Errorf("CPU descending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortCPU, Ascending: true})); got != "Alpha,beta,Gamma" {
		t.Errorf("CPU ascending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortMemory, Ascending: false})); got != "Alpha,beta,Gamma" {
		t.Errorf("memory descending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortPID, Ascending: false})); got != "Gamma,beta,Alpha" {
		t.Errorf("PID descending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortThreads, Ascending: true})); got != "beta,Alpha,Gamma" {
		t.Errorf("threads ascending = %q", got)
	}
	if got := names(rmBuildRows(snap, "", rmOrder{Column: rmSortPPID, Ascending: true})); got != "Alpha,beta,Gamma" {
		t.Errorf("PPID ascending = %q", got)
	}
}

func TestRMProcessStateLabelLocalized(t *testing.T) {
	cases := []struct {
		state, locale, want string
	}{
		{"R", i18n.LocaleEnglish, "Running"},
		{"S", i18n.LocaleEnglish, "Sleeping"},
		{"D", i18n.LocaleEnglish, "Disk sleep"},
		{"Z", i18n.LocaleEnglish, "Zombie"},
		{"T", i18n.LocaleEnglish, "Stopped"},
		{"t", i18n.LocaleEnglish, "Tracing stop"},
		{"I", i18n.LocaleEnglish, "Idle"},
		{"", i18n.LocaleEnglish, "Unavailable"},
		{"", i18n.LocaleChinese, "不可用"},
		{"R", i18n.LocaleChinese, "运行中"},
		{"Q", i18n.LocaleEnglish, "Q"},
	}
	for _, tc := range cases {
		if got := processStateLabel(tc.state, tc.locale); got != tc.want {
			t.Errorf("processStateLabel(%q, %s) = %q, want %q", tc.state, tc.locale, got, tc.want)
		}
	}
	line := formatProcessRow(rm16Proc(42, 7, "proc", 1.5, true, 10.5, true, 3, "R"), i18n.LocaleEnglish)
	if line != "42\t7\tproc\t1.5%\t10.5 MB\t3\tRunning" {
		t.Fatalf("formatProcessRow = %q", line)
	}
}

func TestResourceManagerRendersSortsFiltersAndScrollsFullList(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")

	procs := make([]sysmon.ProcessInfo, 0, 151)
	for i := range 150 {
		procs = append(procs, rm16Proc(1000+i, 1, fmt.Sprintf("proc-%03d", i), 1, true, float64(i), true, 1, "S"))
	}
	procs = append(procs, rm16Proc(5000, 1, "needle", 99, true, 12.5, true, 4, "R"))
	sysinfo16InstallPerfSnapshot(app, rm16TestSnap(procs...), true)
	// The processviewer view renders Resource Manager, separate from System Info.
	app.Snapshot.Set(testSnapshot("processviewer", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	tt := ui.NewTester(app.View, 1200, 900)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"Resource Manager", "PID", "PPID", "Name", "CPU %", "Memory (RSS)", "Threads", "State",
		"needle", "99.0%", "12.5 MB", "Running",
	} {
		if !tt.HasText(want) {
			t.Errorf("Resource Manager missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("CPU history") || tt.HasText("Date & time") {
		t.Fatalf("Resource Manager must not merge System Info: %v", tt.Texts())
	}
	rm := app.rmState()
	if len(rm.rows.Peek()) != 151 {
		t.Fatalf("rows = %d, want full 151 (no silent truncation)", len(rm.rows.Peek()))
	}
	if rm.rows.Peek()[0].Name != "needle" {
		t.Fatalf("default CPU descending first row = %q", rm.rows.Peek()[0].Name)
	}

	// Click Name header: first ascending, then descending with indicator.
	if err := tt.Click("Name"); err != nil {
		t.Fatalf("click Name header: %v", err)
	}
	tt.Frame()
	if rm.sortColumn.Peek() != string(rmSortName) || !rm.sortAscending.Peek() {
		t.Fatalf("after first Name click sort = %s asc=%v", rm.sortColumn.Peek(), rm.sortAscending.Peek())
	}
	if rows := rm.rows.Peek(); len(rows) == 0 || rows[0].Name != "needle" {
		t.Fatalf("name ascending rows start %+v", rows[:min(2, len(rows))])
	}
	if !tt.HasText("▲") {
		t.Fatalf("ascending sort indicator missing: %v", tt.Texts())
	}
	if err := tt.Click("Name"); err != nil {
		t.Fatalf("click Name header again: %v", err)
	}
	tt.Frame()
	if rm.sortAscending.Peek() {
		t.Fatal("second Name click did not reverse sort")
	}
	if rows := rm.rows.Peek(); len(rows) == 0 || rows[0].Name != "proc-149" {
		t.Fatalf("name descending first row = %+v", rows[:min(2, len(rows))])
	}
	if !tt.HasText("▼") || !tt.HasText("proc-149") {
		t.Fatalf("descending top row/indicator missing: %v", tt.Texts())
	}

	// Search field filters by name/PID.
	if err := tt.Focus("Filter processes"); err != nil {
		t.Fatalf("focus filter: %v", err)
	}
	tt.Type("needle")
	tt.Frame()
	if app.perfQuery.Peek() != "needle" {
		t.Fatalf("filter query = %q", app.perfQuery.Peek())
	}
	if got := len(rm.rows.Peek()); got != 1 || rm.rows.Peek()[0].Name != "needle" {
		t.Fatalf("filtered rows = %d %+v", got, rm.rows.Peek())
	}
	if tt.HasText("proc-000") {
		t.Fatalf("filtered list still shows non-matching row: %v", tt.Texts())
	}
	if !tt.HasText("Showing 1 of 151 processes") {
		t.Fatalf("filtered summary missing: %v", tt.Texts())
	}
	app.perfQuery.Set("")
	tt.Frame()
	if got := len(rm.rows.Peek()); got != 151 {
		t.Fatalf("clearing filter rows = %d", got)
	}

	// Scroll to the end of the full list; the last row must be reachable.
	rm.sortColumn.Set(string(rmSortName))
	rm.sortAscending.Set(true)
	tt.Frame()
	point := ui.Point{X: 600, Y: 500}
	tt.MoveTo(point)
	for range 60 {
		if tt.HasText("proc-149") {
			break
		}
		tt.Scroll(point, 0, 500)
	}
	if !tt.HasText("proc-149") {
		t.Fatalf("scrolled full list never reached proc-149: %v", tt.Texts())
	}
}

func TestResourceManagerCtrlPauseFreezesSnapshotAndSort(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	snapA := rm16TestSnap(
		rm16Proc(100, 1, "alpha", 10, true, 10, true, 1, "R"),
		rm16Proc(200, 1, "beta", 5, true, 5, true, 1, "S"),
	)
	sysinfo16InstallPerfSnapshot(app, snapA, true)
	app.Snapshot.Set(testSnapshot("processviewer", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	rm := app.rmState()
	if got := strings.Join(rm16ProcessNames(rm.rows.Peek()), ","); got != "alpha,beta" {
		t.Fatalf("initial rows = %q", got)
	}

	// Hold Ctrl: snapshot and current sort order freeze.
	tt.HoldModifiers(ui.Ctrl)
	tt.Frame()
	if !rm.paused.Peek() {
		t.Fatal("holding Ctrl did not pause Resource Manager")
	}
	if !tt.HasText("Paused — release Ctrl to resume") {
		t.Fatalf("visible paused indicator missing: %v", tt.Texts())
	}
	if rm.sortColumn.Peek() != string(rmSortCPU) || rm.sortAscending.Peek() {
		t.Fatalf("frozen sort order = %s asc=%v", rm.sortColumn.Peek(), rm.sortAscending.Peek())
	}

	snapB := rm16TestSnap(
		rm16Proc(300, 1, "gamma", 99, true, 40, true, 3, "R"),
		rm16Proc(400, 1, "delta", 1, true, 2, true, 1, "S"),
	)
	sysinfo16InstallPerfSnapshot(app, snapB, true)
	app.bumpPerfRev()
	tt.Frame()
	if got := strings.Join(rm16ProcessNames(rm.rows.Peek()), ","); got != "alpha,beta" {
		t.Fatalf("paused rows changed with new samples: %q", got)
	}
	if tt.HasText("gamma") {
		t.Fatalf("paused table showed new sample: %v", tt.Texts())
	}
	// Clicking a header while paused must not re-sort.
	if err := tt.Click("Name"); err != nil {
		t.Fatalf("click Name while paused: %v", err)
	}
	tt.Frame()
	if rm.sortColumn.Peek() != string(rmSortCPU) || rm.sortAscending.Peek() {
		t.Fatalf("sort changed while paused: %s asc=%v", rm.sortColumn.Peek(), rm.sortAscending.Peek())
	}
	if got := strings.Join(rm16ProcessNames(rm.rows.Peek()), ","); got != "alpha,beta" {
		t.Fatalf("rows re-sorted while paused: %q", got)
	}

	// Release Ctrl: latest snapshot resumes under the same sort order.
	tt.HoldModifiers(0)
	tt.Frame()
	if rm.paused.Peek() {
		t.Fatal("releasing Ctrl did not resume")
	}
	if tt.HasText("Paused — release Ctrl to resume") {
		t.Fatalf("paused indicator stayed after release: %v", tt.Texts())
	}
	if got := strings.Join(rm16ProcessNames(rm.rows.Peek()), ","); got != "gamma,delta" {
		t.Fatalf("resumed rows = %q", got)
	}
	if !tt.HasText("gamma") {
		t.Fatalf("resumed table missing latest row: %v", tt.Texts())
	}
}

type rm16PermissionError struct{}

func (rm16PermissionError) Error() string        { return "access denied" }
func (rm16PermissionError) Unwrap() error        { return fs.ErrPermission }
func (rm16PermissionError) Is(target error) bool { return target == fs.ErrPermission }

func TestResourceManagerContextMenuAndKillElevationFlow(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	selfPID := os.Getpid()
	sysinfo16InstallPerfSnapshot(app, rm16TestSnap(
		rm16Proc(4321, 1, "targetproc", 50, true, 30, true, 5, "R"),
		rm16Proc(selfPID, 1, "selfproc", 10, true, 20, true, 2, "R"),
	), true)
	app.Snapshot.Set(testSnapshot("processviewer", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()

	// Row context menu: clean actions, copy PID/name.
	if err := tt.RightClick("targetproc"); err != nil {
		t.Fatalf("right-click process row: %v", err)
	}
	menu := tt.Menu()
	wantMenu := []string{"End process", "-", "Copy PID", "Copy name", "Copy row"}
	if strings.Join(menu, "|") != strings.Join(wantMenu, "|") {
		t.Fatalf("row menu = %v, want %v", menu, wantMenu)
	}
	if err := tt.ChooseMenuItem("Copy PID"); err != nil {
		t.Fatalf("copy PID: %v", err)
	}
	if got := tt.Clipboard(); got != "4321" {
		t.Fatalf("clipboard PID = %q", got)
	}
	if err := tt.RightClick("targetproc"); err != nil {
		t.Fatalf("right-click process row again: %v", err)
	}
	if err := tt.ChooseMenuItem("Copy name"); err != nil {
		t.Fatalf("copy name: %v", err)
	}
	if got := tt.Clipboard(); got != "targetproc" {
		t.Fatalf("clipboard name = %q", got)
	}

	// Current Zeta Terminal process cannot be ended from the row menu.
	if err := tt.RightClick("selfproc"); err != nil {
		t.Fatalf("right-click current process row: %v", err)
	}
	sysMenu := tt.SystemMenu()
	if sysMenu == nil || len(sysMenu.Items) == 0 {
		t.Fatal("missing current process row menu")
	}
	if sysMenu.Items[0].Label != "End process" || sysMenu.Items[0].Enabled {
		t.Fatalf("current process End item = %+v, want disabled", sysMenu.Items[0])
	}
	tt.CloseMenu()

	// Override the process/elevation launchers: no UAC/polkit prompt in tests.
	oldKill, oldElevate := performKillProcess, performElevatedKill
	t.Cleanup(func() {
		performKillProcess, performElevatedKill = oldKill, oldElevate
	})
	performKillProcess = func(pid int) error {
		if pid != 4321 {
			t.Errorf("kill PID = %d, want 4321", pid)
		}
		return rm16PermissionError{}
	}
	var elevated elevationCommand
	performElevatedKill = func(cmd elevationCommand) error {
		elevated = cmd
		return nil
	}

	if err := tt.RightClick("targetproc"); err != nil {
		t.Fatalf("right-click target row: %v", err)
	}
	if err := tt.ChooseMenuItem("End process"); err != nil {
		t.Fatalf("choose End process: %v", err)
	}
	tt.Frame()
	if !tt.HasText("End process?") || !tt.HasText("End targetproc (PID 4321)?") {
		t.Fatalf("kill confirmation missing: %v", tt.Texts())
	}
	if err := tt.Click("End process"); err != nil {
		t.Fatalf("confirm end process: %v", err)
	}
	st := app.killFlowState()
	sysinfo16WaitFor(t, "elevation confirmation", func() bool {
		tt.Frame()
		return st.phase.Peek() == killPhaseElevate
	})
	expected, err := buildElevationCommand(runtime.GOOS, 4321, pkexecAvailable())
	if err != nil {
		t.Fatalf("build expected elevation command: %v", err)
	}
	for _, want := range []string{
		"Administrator permission required",
		"Ending targetproc (PID 4321) requires elevated permissions.",
		expected.Display(),
		"Only this command runs elevated. Zeta Terminal stays unprivileged and never stores credentials.",
		"Request elevation",
	} {
		if !tt.HasText(want) {
			t.Errorf("elevation confirmation missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Request elevation"); err != nil {
		t.Fatalf("request elevation: %v", err)
	}
	sysinfo16WaitFor(t, "elevated kill completion", func() bool {
		tt.Frame()
		return app.killPID.Peek() == 0
	})
	if elevated.File != expected.File || elevated.ArgString() != expected.ArgString() {
		t.Fatalf("elevated command = %+v (%q), want %+v (%q)", elevated, elevated.Display(), expected, expected.Display())
	}
	if tt.HasText("Administrator permission required") {
		t.Fatalf("elevation dialog stayed open: %v", tt.Texts())
	}
}

func TestResourceManagerElevationFailureVisiblyReported(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	sysinfo16InstallPerfSnapshot(app, rm16TestSnap(rm16Proc(77, 1, "p", 1, true, 1, true, 1, "R")), true)
	app.Snapshot.Set(testSnapshot("processviewer", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()

	oldKill, oldElevate := performKillProcess, performElevatedKill
	t.Cleanup(func() {
		performKillProcess, performElevatedKill = oldKill, oldElevate
	})
	performKillProcess = func(pid int) error { return rm16PermissionError{} }
	performElevatedKill = func(cmd elevationCommand) error { return errors.New("prompt cancelled") }

	app.openKillProcessDialog(sysmon.ProcessInfo{PID: 77, Name: "p"})
	tt.Frame()
	if err := tt.Click("End process"); err != nil {
		t.Fatalf("confirm end: %v", err)
	}
	st := app.killFlowState()
	sysinfo16WaitFor(t, "elevation prompt", func() bool {
		tt.Frame()
		return st.phase.Peek() == killPhaseElevate
	})
	if err := tt.Click("Request elevation"); err != nil {
		t.Fatalf("request elevation: %v", err)
	}
	sysinfo16WaitFor(t, "elevation failure message", func() bool {
		tt.Frame()
		return app.killErr.Peek() != ""
	})
	tt.Frame()
	if !tt.HasText("Could not request elevation: prompt cancelled") {
		t.Fatalf("elevation failure not visible: %v", tt.Texts())
	}
	if st.phase.Peek() != killPhaseElevate {
		t.Fatalf("phase after failure = %q, want elevate", st.phase.Peek())
	}
}

func sysinfo16WaitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}
