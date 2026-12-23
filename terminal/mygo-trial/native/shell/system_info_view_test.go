// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
)

// sysinfo16InstallPerfSnapshot seeds the sampler snapshot/history without
// starting the background sampler goroutine.
func sysinfo16InstallPerfSnapshot(app *App, snap sysmon.Snapshot, ready bool) {
	app.perfMu.Lock()
	app.perfStarted = true
	app.perfReady = ready
	app.perfSnapshot = snap.Clone()
	app.perfMu.Unlock()
	history := app.performanceHistory()
	history.Reset()
	if ready && snap.TS > 0 {
		history.AppendSnapshot(snap)
	}
}

func sysinfo16CleanupApp(app *App) {
	if app != nil {
		app.Close()
		cleanupPerformanceStates(app)
	}
}

// sysinfo16MarkWelcomeSeen writes shell-ui.json before the first view build so the
// shared first-run welcome dialog does not cover page interactions in tests.
func sysinfo16MarkWelcomeSeen(t *testing.T, dir string) {
	t.Helper()
	if err := writeShellPrefs(filepath.Join(dir, "shell-ui.json"), shellPrefs{WelcomeSeen: true}); err != nil {
		t.Fatalf("seed shell prefs: %v", err)
	}
}

func sysinfo16TestSnapshot(fixed time.Time) sysmon.Snapshot {
	return sysmon.Snapshot{
		TS: fixed.Add(-2 * time.Hour).UnixMilli(),
		CPU: sysmon.CPUMetrics{
			Usage: 25, HasUsage: true, Cores: []float64{10, 40},
			Load1: 0.5, Load5: 0.4, Load15: 0.3, HasLoad: true,
		},
		Memory: sysmon.MemoryMetrics{TotalGB: 16, UsedGB: 4, AvailableGB: 12, Has: true},
		GPUs: []sysmon.GPU{{
			Name: "Test GPU", Usage: 42, HasUsage: true,
			VRAMUsed: 2.5, VRAMTotal: 8, HasVRAM: true,
			TempC: 55, HasTemp: true, FanRPM: 1200, HasFan: true,
		}},
		Fans: []sysmon.FanMetric{{Name: "cpu_fan", RPM: 900}},
		Processes: []sysmon.ProcessInfo{{
			PID: 4242, PPID: 1, Name: "zeta-test", State: "R", Threads: 7,
			CPU: 1.5, HasCPU: true, RSSMB: 42.5, HasRSS: true,
		}},
	}
}

func TestSystemInfoViewRendersHostMetricsHistoryAndCalendar(t *testing.T) {
	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	snap := sysinfo16TestSnapshot(fixed)
	sysinfo16InstallPerfSnapshot(app, snap, true)
	history := app.performanceHistory()
	history.Reset()
	for i := range 5 {
		point := sysinfo16TestSnapshot(fixed)
		point.TS = fixed.Add(-time.Duration(10-i) * time.Second).UnixMilli()
		point.CPU.Usage = float64(10 + i*5)
		point.Memory.UsedGB = float64(2 + i)
		history.AppendSnapshot(point)
	}
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})

	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"System Info", "Live host, CPU, memory, GPU and clock metrics",
		"25%", "4.0 / 16.0 GB", "Test GPU", "42%", "2.5 / 8.0 GB",
		"1200 RPM", "55°C", "Core 0", "10%", "Load average",
		"Host", "Hostname", "Operating system", "Architecture",
		"Go process memory", "Goroutines",
		"CPU history", "Memory history",
		"Date & time", "December 2026", "Tuesday, December 22, 2026",
		"Show seconds",
	} {
		if !tt.HasText(want) {
			t.Errorf("System Info missing %q; texts=%v", want, tt.Texts())
		}
	}
	if tt.HasText("Memory (RSS)") || tt.HasText("zeta-test") {
		t.Fatalf("System Info must not merge the Resource Manager process table: %v", tt.Texts())
	}
	if !tt.HasExactText("14:05") {
		t.Fatalf("clock should hide seconds by default: %v", tt.Texts())
	}
	if tt.HasExactText("14:05:09") {
		t.Fatalf("seconds shown while preference is off: %v", tt.Texts())
	}
	if tt.HasText("History unavailable") || tt.HasText("Collecting history…") {
		t.Fatalf("history graph should render real seeded sample: %v", tt.Texts())
	}
}

func TestSystemInfoClockShowSecondsPersistenceAndCollapse(t *testing.T) {
	dir := t.TempDir()
	sysinfo16MarkWelcomeSeen(t, dir)
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	snap := sysinfo16TestSnapshot(fixed)
	wantUpdatedMinute := "Updated " + time.UnixMilli(snap.TS).Format("15:04")
	wantUpdatedSecond := "Updated " + time.UnixMilli(snap.TS).Format("15:04:05")

	newApp := func() (*App, *ui.Tester) {
		app := NewApp(nil)
		app.StorageDir = dir
		sysinfo16InstallPerfSnapshot(app, snap, true)
		app.Snapshot.Set(testSnapshot("sysinfo", nil))
		app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
		app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
		tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
		return app, tt
	}

	app, tt := newApp()
	defer sysinfo16CleanupApp(app)
	defer tt.Close()
	tt.Frame()
	if app.sysInfoState().showSeconds.Peek() {
		t.Fatal("show seconds must default to off")
	}
	if !tt.HasText("December 2026") {
		t.Fatalf("calendar not expanded by default: %v", tt.Texts())
	}
	if !tt.HasText(wantUpdatedMinute) {
		t.Fatalf("updated label missing minute precision: %v", tt.Texts())
	}
	if tt.HasText(wantUpdatedSecond) {
		t.Fatalf("updated label shows seconds while disabled: %v", tt.Texts())
	}
	// Collapse via header click.
	if err := tt.Click("Date & time"); err != nil {
		t.Fatalf("click calendar header: %v", err)
	}
	tt.Frame()
	if tt.HasText("December 2026") {
		t.Fatalf("calendar did not collapse: %v", tt.Texts())
	}
	if err := tt.Click("Date & time"); err != nil {
		t.Fatalf("click collapsed calendar header: %v", err)
	}
	tt.Frame()
	if !tt.HasText("December 2026") {
		t.Fatalf("calendar did not expand: %v", tt.Texts())
	}
	// Enable seconds and persist.
	if err := tt.Click("Show seconds"); err != nil {
		t.Fatalf("click show seconds: %v", err)
	}
	tt.Frame()
	if !app.sysInfoState().showSeconds.Peek() {
		t.Fatal("show seconds checkbox did not set the signal")
	}
	if !tt.HasExactText("14:05:09") {
		t.Fatalf("seconds not shown after enabling: %v", tt.Texts())
	}
	if !tt.HasText(wantUpdatedSecond) {
		t.Fatalf("updated label did not follow seconds preference: %v", tt.Texts())
	}
	prefsPath := filepath.Join(dir, "state", "sysinfo.json")
	data, err := os.ReadFile(prefsPath)
	if err != nil {
		t.Fatalf("read persisted sysinfo prefs %s: %v", prefsPath, err)
	}
	var prefs sysInfoPrefs
	if err := json.Unmarshal(data, &prefs); err != nil || !prefs.ShowSeconds {
		t.Fatalf("persisted sysinfo prefs = %s (err %v)", data, err)
	}
	tt.Close()

	// Reload in a fresh App profile view: seconds preference comes back.
	app2, tt2 := newApp()
	defer sysinfo16CleanupApp(app2)
	defer tt2.Close()
	tt2.Frame()
	if !app2.sysInfoState().showSeconds.Peek() {
		t.Fatal("show seconds preference was not reloaded on startup")
	}
	if !tt2.HasExactText("14:05:09") {
		t.Fatalf("reloaded view does not show seconds: %v", tt2.Texts())
	}
}

func TestSystemInfoClockTicksEverySecond(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	sysinfo16InstallPerfSnapshot(app, sysinfo16TestSnapshot(fixed), true)
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	t.Cleanup(tt.Close)
	tt.Frame()
	if err := tt.Click("Show seconds"); err != nil {
		t.Fatalf("enable seconds: %v", err)
	}
	tt.Frame()
	if !tt.HasExactText("14:05:09") {
		t.Fatalf("initial clock = %v", tt.Texts())
	}
	tt.Advance(time.Second)
	if !tt.HasExactText("14:05:10") {
		t.Fatalf("clock did not tick after one second: %v", tt.Texts())
	}
}

func TestSystemInfoCalendarHelpersAndLocalization(t *testing.T) {
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	if got := formatLocalDate(fixed, "en"); got != "Tuesday, December 22, 2026" {
		t.Fatalf("English date = %q", got)
	}
	if got := formatLocalDate(fixed, "zh-CN"); got != "2026年12月22日 星期二" {
		t.Fatalf("Chinese date = %q", got)
	}
	if got := formatMonthTitle(2026, time.December, "en"); got != "December 2026" {
		t.Fatalf("English month title = %q", got)
	}
	if got := formatMonthTitle(2026, time.December, "zh-CN"); got != "2026年12月" {
		t.Fatalf("Chinese month title = %q", got)
	}
	if got := formatLocalTime(fixed, false); got != "14:05" {
		t.Fatalf("time without seconds = %q", got)
	}
	if got := formatLocalTime(fixed, true); got != "14:05:09" {
		t.Fatalf("time with seconds = %q", got)
	}

	weeks := buildMonthCalendarCells(fixed, time.Sunday)
	if len(weeks) == 0 {
		t.Fatal("month calendar returned no weeks")
	}
	todayFound := false
	inMonthDays := 0
	for _, week := range weeks {
		if len(week) != 7 {
			t.Fatalf("week has %d days, want 7", len(week))
		}
		if week[0].Date.Weekday() != time.Sunday {
			t.Fatalf("week starts on %v, want Sunday", week[0].Date.Weekday())
		}
		for _, cell := range week {
			if cell.InMonth {
				inMonthDays++
			}
			if cell.Today {
				todayFound = true
				if cell.Day != 22 || !cell.InMonth {
					t.Fatalf("today cell = %+v", cell)
				}
			}
			if cell.InMonth && (cell.Date.Month() != time.December || cell.Date.Year() != 2026) {
				t.Fatalf("in-month cell has wrong date: %+v", cell)
			}
		}
	}
	if !todayFound || inMonthDays != 31 {
		t.Fatalf("calendar todayFound=%v inMonthDays=%d", todayFound, inMonthDays)
	}
	mondayWeeks := buildMonthCalendarCells(fixed, time.Monday)
	if mondayWeeks[0][0].Date.Weekday() != time.Monday {
		t.Fatalf("Monday grid starts on %v", mondayWeeks[0][0].Date.Weekday())
	}

	for m := time.January; m <= time.December; m++ {
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			if got := i18n.T(locale, i18n.SysinfoMonthKey(m)); got == "" || got == string(i18n.SysinfoMonthKey(m)) {
				t.Errorf("month %v not localized for %s: %q", m, locale, got)
			}
		}
	}
	for d := time.Sunday; d <= time.Saturday; d++ {
		for _, locale := range []string{i18n.LocaleEnglish, i18n.LocaleChinese} {
			if got := i18n.T(locale, i18n.SysinfoWeekdayKey(d)); got == "" || got == string(i18n.SysinfoWeekdayKey(d)) {
				t.Errorf("weekday %v not localized for %s: %q", d, locale, got)
			}
			if got := i18n.T(locale, i18n.SysinfoWeekdayShortKey(d)); got == "" || got == string(i18n.SysinfoWeekdayShortKey(d)) {
				t.Errorf("short weekday %v not localized for %s: %q", d, locale, got)
			}
		}
	}
}

func TestSystemInfoHistoryUnavailableAndWaitingStates(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")

	// Ready with no usable history shows the explicit unavailable label.
	sysinfo16InstallPerfSnapshot(app, sysmon.Snapshot{}, true)
	app.performanceHistory().Reset()
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1200, 1000)
	t.Cleanup(tt.Close)
	tt.Frame()
	if !tt.HasText("History unavailable") {
		t.Fatalf("missing history unavailable label: %v", tt.Texts())
	}
	if !tt.HasText("Unavailable") {
		t.Fatalf("missing explicit unavailable metric label: %v", tt.Texts())
	}

	// Not ready yet shows waiting copy.
	app.perfMu.Lock()
	app.perfReady = false
	app.perfMu.Unlock()
	app.bumpPerfRev()
	tt.Frame()
	if !tt.HasText("Collecting live system metrics…") {
		t.Fatalf("missing waiting label: %v", tt.Texts())
	}
	if !tt.HasText("Collecting history…") {
		t.Fatalf("missing waiting history label: %v", tt.Texts())
	}
}

func TestSystemInfoLocalizedChinese(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	sysinfo16InstallPerfSnapshot(app, sysinfo16TestSnapshot(fixed), true)
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"系统信息", "主机", "日期与时间", "2026年12月", "2026年12月22日 星期二",
		"显示秒", "CPU 历史", "内存历史", "主机名", "操作系统", "Goroutine 数量",
	} {
		if !tt.HasText(want) {
			t.Errorf("Chinese System Info missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestSystemInfoContextMenusAreCleanAndThemed(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	sysinfo16InstallPerfSnapshot(app, sysinfo16TestSnapshot(fixed), true)
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	t.Cleanup(tt.Close)
	tt.Frame()

	if err := tt.RightClick("CPU"); err != nil {
		t.Fatalf("right-click system info surface: %v", err)
	}
	menu := tt.Menu()
	if len(menu) < 4 || menu[0] != "Refresh" || menu[1] != "Show unavailable GPU sensors" || menu[2] != "-" || menu[3] != "Copy values" {
		t.Fatalf("system info menu = %v", menu)
	}
	if err := tt.ChooseMenuItem("Copy values"); err != nil {
		t.Fatalf("copy values: %v", err)
	}
	clip := tt.Clipboard()
	for _, want := range []string{"System Info", "Test GPU", "CPU: 25%", "Memory: 4.0 / 16.0 GB"} {
		if !strings.Contains(clip, want) {
			t.Errorf("copied values missing %q:\n%s", want, clip)
		}
	}

	if err := tt.RightClick("December 2026"); err != nil {
		t.Fatalf("right-click calendar: %v", err)
	}
	calMenu := tt.Menu()
	if len(calMenu) < 4 || calMenu[0] != "Collapse calendar" || calMenu[1] != "Show seconds" || calMenu[2] != "-" || calMenu[3] != "Copy date & time" {
		t.Fatalf("calendar menu = %v", calMenu)
	}
	if err := tt.ChooseMenuItem("Collapse calendar"); err != nil {
		t.Fatalf("collapse from menu: %v", err)
	}
	tt.Frame()
	if tt.HasText("December 2026") {
		t.Fatalf("calendar menu did not collapse calendar: %v", tt.Texts())
	}

	// Drawn menus in-window must contain the same clean actions.
	tt.SetSystemMenus(false)
	if err := tt.RightClick("CPU"); err != nil {
		t.Fatalf("right-click drawn menu: %v", err)
	}
	if !tt.HasText("Refresh") || !tt.HasText("Copy values") {
		t.Fatalf("drawn menu missing actions: %v", tt.Texts())
	}
	tt.Key(0, ui.KeyEscape)
	tt.Frame()
}

func TestSystemInfoSwitchesCoreAndThreadViews(t *testing.T) {
	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	snap := sysinfo16TestSnapshot(fixed)
	snap.CPU.Cores = []float64{10, 30, 20, 40}
	snap.CPU.CoreMap = []int{0, 1, 0, 1}
	snap.CPU.PhysicalCores = 2
	snap.CPU.SMT = true
	snap.CPU.TopologyKnown = true
	sysinfo16InstallPerfSnapshot(app, snap, true)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	defer tt.Close()
	tt.Frame()

	for _, want := range []string{"Cores", "Threads", "Core 0", "Core 1", "15%", "35%"} {
		if !tt.HasText(want) {
			t.Fatalf("core view missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Threads"); err != nil {
		t.Fatalf("switch to threads: %v", err)
	}
	tt.Frame()
	for _, want := range []string{"Thread 0", "Thread 1", "Thread 2", "Thread 3", "10%", "30%"} {
		if !tt.HasText(want) {
			t.Fatalf("thread view missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestSystemInfoHidesUnavailableGpuSensorsByDefault(t *testing.T) {
	app := NewApp(nil)
	app.StorageDir = t.TempDir()
	sysinfo16MarkWelcomeSeen(t, app.StorageDir)
	t.Cleanup(func() { sysinfo16CleanupApp(app) })
	fixed := time.Date(2026, 12, 22, 14, 5, 9, 0, time.Local)
	snap := sysinfo16TestSnapshot(fixed)
	snap.GPUs = []sysmon.GPU{{Name: "Integrated GPU", Usage: 12, HasUsage: true, VRAMUsed: 1, VRAMTotal: 8, HasVRAM: true}}
	snap.Fans = nil
	sysinfo16InstallPerfSnapshot(app, snap, true)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "", "")
	app.Snapshot.Set(testSnapshot("sysinfo", nil))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTesterWith(app.View, 1200, 1000, ui.TesterOptions{Now: fixed})
	defer tt.Close()
	tt.Frame()
	if tt.HasExactText("Fan") || tt.HasExactText("Temperature") {
		t.Fatalf("unavailable GPU sensors should be hidden: %v", tt.Texts())
	}
	if err := tt.RightClick("CPU"); err != nil {
		t.Fatalf("right-click system info surface: %v", err)
	}
	if err := tt.ChooseMenuItem("Show unavailable GPU sensors"); err != nil {
		t.Fatalf("enable unavailable sensors: %v", err)
	}
	tt.Frame()
	if !tt.HasExactText("Fan") || !tt.HasExactText("Temperature") {
		t.Fatalf("enabled unavailable sensors missing: %v", tt.Texts())
	}
}
