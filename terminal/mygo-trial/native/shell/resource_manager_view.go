// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

type rmSortColumn string

const (
	rmSortPID     rmSortColumn = "pid"
	rmSortPPID    rmSortColumn = "ppid"
	rmSortName    rmSortColumn = "name"
	rmSortCPU     rmSortColumn = "cpu"
	rmSortMemory  rmSortColumn = "memory"
	rmSortThreads rmSortColumn = "threads"
	rmSortState   rmSortColumn = "state"
)

type rmOrder struct {
	Column    rmSortColumn
	Ascending bool
}

// rmFreezeState is the pure Ctrl-pause state: while paused it keeps the
// snapshot and sort order from the moment Ctrl went down. Releasing Ctrl
// clears it so the latest snapshot resumes.
type rmFreezeState struct {
	Frozen   bool
	Snapshot sysmon.Snapshot
	Order    rmOrder
}

// rmReduceFreeze is the pure freeze reducer tested directly.
func rmReduceFreeze(state rmFreezeState, ctrlHeld bool, latest sysmon.Snapshot, order rmOrder) rmFreezeState {
	if !ctrlHeld {
		if state.Frozen {
			return rmFreezeState{}
		}
		return state
	}
	if state.Frozen {
		return state
	}
	return rmFreezeState{
		Frozen:   true,
		Snapshot: latest.Clone(),
		Order:    order,
	}
}

func rmCmpInt(a, b int) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	default:
		return 0
	}
}

func rmCmpFloat(a, b float64) int {
	if math.IsNaN(a) {
		if math.IsNaN(b) {
			return 0
		}
		return 1
	}
	if math.IsNaN(b) {
		return -1
	}
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	default:
		return 0
	}
}

func rmLessProcess(a, b sysmon.ProcessInfo, order rmOrder) bool {
	// Missing CPU/memory readings sort after available ones in both
	// directions so unavailable rows never crowd the top.
	if order.Column == rmSortCPU && a.HasCPU != b.HasCPU {
		return a.HasCPU
	}
	if order.Column == rmSortMemory && a.HasRSS != b.HasRSS {
		return a.HasRSS
	}
	cmp := 0
	switch order.Column {
	case rmSortPID:
		cmp = rmCmpInt(a.PID, b.PID)
	case rmSortPPID:
		cmp = rmCmpInt(a.PPID, b.PPID)
	case rmSortName:
		cmp = strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
		if cmp == 0 {
			cmp = strings.Compare(a.Name, b.Name)
		}
	case rmSortCPU:
		cmp = rmCmpFloat(a.CPU, b.CPU)
	case rmSortMemory:
		cmp = rmCmpFloat(a.RSSMB, b.RSSMB)
	case rmSortThreads:
		cmp = rmCmpInt(a.Threads, b.Threads)
	case rmSortState:
		cmp = strings.Compare(strings.ToLower(a.State), strings.ToLower(b.State))
	}
	if cmp == 0 {
		cmp = rmCmpInt(a.PID, b.PID)
	}
	if order.Ascending {
		return cmp < 0
	}
	return cmp > 0
}

func rmFilterProcesses(procs []sysmon.ProcessInfo, query string) []sysmon.ProcessInfo {
	query = strings.ToLower(strings.TrimSpace(query))
	if query == "" {
		return append([]sysmon.ProcessInfo(nil), procs...)
	}
	out := make([]sysmon.ProcessInfo, 0, len(procs))
	for _, proc := range procs {
		if strings.Contains(strings.ToLower(proc.Name), query) {
			out = append(out, proc)
			continue
		}
		if strings.Contains(strconv.Itoa(proc.PID), query) {
			out = append(out, proc)
		}
	}
	return out
}

func rmSortProcesses(procs []sysmon.ProcessInfo, order rmOrder) []sysmon.ProcessInfo {
	out := append([]sysmon.ProcessInfo(nil), procs...)
	sort.SliceStable(out, func(i, j int) bool {
		return rmLessProcess(out[i], out[j], order)
	})
	return out
}

// rmBuildRows is the pure filter+sort step for the Resource Manager table.
func rmBuildRows(snap sysmon.Snapshot, query string, order rmOrder) []sysmon.ProcessInfo {
	return rmSortProcesses(rmFilterProcesses(snap.Processes, query), order)
}

type rmColumnSpec struct {
	id    rmSortColumn
	label i18n.Key
	width float32
	align s.Alignment
}

var rmColumns = []rmColumnSpec{
	{rmSortPID, i18n.ProcessPID, 60, s.End},
	{rmSortPPID, i18n.ProcessPPID, 60, s.End},
	{rmSortName, i18n.ProcessName, 0, s.Start},
	{rmSortCPU, i18n.ProcessCPUPercent, 72, s.End},
	{rmSortMemory, i18n.ProcessMemoryRSS, 96, s.End},
	{rmSortThreads, i18n.ProcessThreads, 62, s.End},
	{rmSortState, i18n.ProcessState, 104, s.Start},
}

const rmRowHeight = 30

type rmState struct {
	sortColumn    *ui.Signal[string]
	sortAscending *ui.Signal[bool]
	rows          *ui.Signal[[]sysmon.ProcessInfo]
	summary       *ui.Signal[string]
	status        *ui.Signal[string]
	paused        *ui.Signal[bool]
	freeze        rmFreezeState
}

var resourceManagerStates sync.Map // *App -> *rmState

func equalProcessSlices(a, b []sysmon.ProcessInfo) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func newRMState() *rmState {
	return &rmState{
		sortColumn:    ui.NewSignal(string(rmSortCPU)),
		sortAscending: ui.NewSignal(false),
		rows:          ui.NewSignalFunc([]sysmon.ProcessInfo(nil), equalProcessSlices),
		summary:       ui.NewSignal(""),
		status:        ui.NewSignal(""),
		paused:        ui.NewSignal(false),
	}
}

func (a *App) rmState() *rmState {
	if value, ok := resourceManagerStates.Load(a); ok {
		return value.(*rmState)
	}
	state := newRMState()
	actual, _ := resourceManagerStates.LoadOrStore(a, state)
	return actual.(*rmState)
}

type rmWatchKey struct {
	perfRev int
	query   string
	locale  string
	column  string
	asc     bool
	ctrl    bool
}

func (a *App) registerRMWatch(rm *rmState) {
	// MyGo has no global key-down/key-up callback, but Context.Modifiers() is
	// reactive when read inside a Watch binding: every ModifiersChanged event
	// updates modsSig and reruns this compute, so holding Ctrl freezes and
	// releasing it resumes without polling or a background ticker.
	ui.Watch(func() rmWatchKey {
		mods := ui.Modifiers(0)
		if c := currentUI(); c != nil {
			mods = c.Modifiers()
		}
		return rmWatchKey{
			perfRev: a.perfRev.Get(),
			query:   a.perfQuery.Get(),
			locale:  a.locale.Get(),
			column:  rm.sortColumn.Get(),
			asc:     rm.sortAscending.Get(),
			ctrl:    mods&ui.Ctrl != 0,
		}
	}, func(key, _ rmWatchKey) {
		a.recomputeRM(rm, key)
	})
}

func (a *App) recomputeRM(rm *rmState, key rmWatchKey) {
	latest, ready := a.performanceSnapshot()
	order := rmOrder{Column: rmSortColumn(key.column), Ascending: key.asc}
	rm.freeze = rmReduceFreeze(rm.freeze, key.ctrl, latest, order)
	usedSnapshot := latest
	usedOrder := order
	if rm.freeze.Frozen {
		usedSnapshot = rm.freeze.Snapshot
		usedOrder = rm.freeze.Order
	}
	rows := rmBuildRows(usedSnapshot, key.query, usedOrder)
	rm.rows.Set(rows)
	rm.paused.Set(rm.freeze.Frozen)
	rm.summary.Set(rmSummaryText(key.locale, usedSnapshot, len(rows), len(usedSnapshot.Processes), ready))
	rm.status.Set(rmStatusText(key.locale, usedSnapshot, rows, ready))
}

func rmSummaryText(locale string, snap sysmon.Snapshot, shown, total int, ready bool) string {
	cpuText := i18n.T(locale, i18n.SysinfoUnavailable)
	if snap.CPU.HasUsage {
		cpuText = fmt.Sprintf("%.0f%%", snap.CPU.Usage)
	}
	memText := i18n.T(locale, i18n.SysinfoUnavailable)
	if snap.Memory.Has && snap.Memory.TotalGB > 0 {
		memText = fmt.Sprintf("%.1f GB", snap.Memory.UsedGB)
	}
	if !ready {
		cpuText = i18n.T(locale, i18n.SysinfoUnavailable)
		memText = i18n.T(locale, i18n.SysinfoUnavailable)
	}
	return i18n.Tf(locale, i18n.ProcessSummaryFilteredFormat, shown, total, cpuText, memText)
}

func rmStatusText(locale string, snap sysmon.Snapshot, rows []sysmon.ProcessInfo, ready bool) string {
	if !ready {
		return i18n.T(locale, i18n.ProcessWaiting)
	}
	if snap.ProcErr != "" {
		return i18n.T(locale, i18n.ProcessUnavailable) + ": " + snap.ProcErr
	}
	if len(snap.Processes) == 0 || len(rows) == 0 {
		return i18n.T(locale, i18n.ProcessEmpty)
	}
	return ""
}

func (a *App) toggleRMSort(rm *rmState, col rmSortColumn) {
	if rm.paused.Peek() {
		return
	}
	if c := currentUI(); c != nil && c.Modifiers()&ui.Ctrl != 0 {
		return
	}
	if rm.sortColumn.Peek() == string(col) {
		rm.sortAscending.Set(!rm.sortAscending.Peek())
		return
	}
	rm.sortColumn.Set(string(col))
	rm.sortAscending.Set(true)
}

func (a *App) renderResourceManagerBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.ResourceManagerTitle)
	}
	a.ensurePerformanceSampler()
	rm := a.rmState()
	a.registerRMWatch(rm)

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.ResourceManagerSubtitle))
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Padding(theme.SpaceMD, theme.SpaceLG), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			a.renderRMToolbar(rm)
			a.renderRMTable(rm)
		})
	})
}

func (a *App) renderRMToolbar(rm *rmState) {
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Row().Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.MaxWidth(s.Px(360)), s.Height(theme.ControlMD),
			s.Padding(0, theme.SpaceSM), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS), s.Background(theme.PanelBg), s.Radius(theme.RadiusMD),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Icon(widgets.Icons.Search).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), theme.TextMuted,
			)
			ui.TextInput(a.perfQuery).Placeholder(a.t(i18n.ProcessSearch)).
				Label(a.t(i18n.ProcessSearch)).
				Style(s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM))
		})
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
			ui.Text(func() string { return rm.summary.Get() }).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
			ui.Show(rm.paused, func() {
				ui.Row().Style(
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
					s.Padding(theme.SpaceTiny, theme.SpaceSM), s.Radius(theme.RadiusPill),
					s.Background(theme.BgWarning), s.Width(s.Fill), s.MinWidth(s.Px(0)),
				).Children(func() {
					widgets.StatusDot(theme.ToneWarning)
					ui.Text(a.t(i18n.ProcessPaused)).Style(
						s.FontSize(theme.FontXS), s.TextColor(s.Palette.Warning),
						s.SingleLine(true), s.MinWidth(s.Px(0)),
					)
				})
			}, func() {
				ui.Text(a.t(i18n.ProcessPauseHint)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			})
		})
		ui.Button(a.t(i18n.ProcessRefresh)).OnClick(a.samplePerformanceNow).Style(
			s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM),
			s.FontSize(theme.FontXS), s.Radius(theme.RadiusSM), s.NoShrink(true),
		)
	})
}

func (a *App) renderRMTable(rm *rmState) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Background(theme.CardBg), s.Radius(theme.RadiusLG),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle), s.Overflow(s.Clip),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ControlMD), s.Direction(s.Horizontal),
			s.Align(s.Center), s.Gap(theme.Space6), s.Padding(0, theme.SpaceXS),
			s.Background(theme.InsetBg), s.MinWidth(s.Px(0)),
		).Children(func() {
			for _, col := range rmColumns {
				col := col
				a.renderRMHeaderCell(rm, col)
			}
		})
		ui.Box().Style(s.Width(s.Fill), s.Height(theme.Hairline), s.Background(theme.BorderSubtle))
		ui.Show(func() bool { return rm.status.Get() != "" }, func() {
			ui.Text(func() string { return rm.status.Get() }).Style(
				s.FontSize(theme.FontSM), muted, s.Wrap(true), s.Padding(theme.SpaceMD, theme.SpaceLG),
			)
		})
		list := ui.List(rm.rows, func(proc sysmon.ProcessInfo) int { return proc.PID }, func(proc sysmon.ProcessInfo, r ui.ListRow) {
			a.renderRMRow(proc, r)
		}).RowHeight(rmRowHeight).RowStyle(s.Of(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.Space6), s.Padding(0, theme.SpaceXS), s.Radius(0),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
			s.Hover(s.Background(s.Palette.SurfaceHover)),
		)).RowLabel(func(proc sysmon.ProcessInfo) string {
			return fmt.Sprintf("%s (PID %d)", proc.Name, proc.PID)
		}).KeepOffset(true).Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		).Label(a.t(i18n.ResourceManagerTitle))
		list.ContextMenu(func(m *ui.Menu) {
			widgets.StyleMenu(m)
			m.Item(a.t(i18n.ProcessRefresh)).Icon(widgets.MenuIconFor(widgets.Icons.Reload)).OnClick(a.samplePerformanceNow)
			m.Separator()
			m.Item(a.t(i18n.ProcessCopyTable)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() {
				a.copyText(a.processTableCopyText(rm.rows.Peek()))
			})
		})
	})
}

func (a *App) renderRMHeaderCell(rm *rmState, col rmColumnSpec) {
	label := a.t(col.label)
	style := s.Of(
		s.Height(theme.ControlSM), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Justify(col.align), s.Gap(theme.SpaceTiny), s.Padding(0, theme.SpaceXS),
		s.Radius(theme.RadiusSM), s.Cursor(s.CursorPointer),
		s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	if col.width > 0 {
		style = s.Of(style, s.Width(s.Px(col.width)), s.NoShrink(true))
	} else {
		style = s.Of(style, s.Grow(1), s.MinWidth(s.Px(0)))
	}
	btn := ui.ButtonBase().Role(ui.RoleButton).Label(label).Tooltip(label).
		OnClick(func() { a.toggleRMSort(rm, col.id) }).Style(style)
	btn.Children(func() {
		ui.Text(label).Style(
			s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.SingleLine(true),
		)
		ui.Text(func() string {
			if rm.sortColumn.Get() != string(col.id) {
				return ""
			}
			if rm.sortAscending.Get() {
				return "▲"
			}
			return "▼"
		}).Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Accent))
	})
}

func (a *App) renderRMRow(proc sysmon.ProcessInfo, r ui.ListRow) {
	locale := a.currentLocale()
	rowElement := r.Element()

	pid := strconv.Itoa(proc.PID)
	ppid := strconv.Itoa(proc.PPID)
	cpu := "—"
	if proc.HasCPU {
		cpu = fmt.Sprintf("%.1f%%", proc.CPU)
	}
	mem := "—"
	if proc.HasRSS {
		mem = fmt.Sprintf("%.1f MB", proc.RSSMB)
	}
	threads := "—"
	if proc.Threads > 0 {
		threads = strconv.Itoa(proc.Threads)
	}
	state := processStateLabel(proc.State, locale)

	ui.Text(pid).Style(rmCellTextStyle(rmColumns[0]))
	ui.Text(ppid).Style(rmCellTextStyle(rmColumns[1]))
	ui.Row().Style(
		s.Grow(1), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Text(proc.Name).Tooltip(proc.Name).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM), s.SingleLine(true),
		)
		if proc.PID == os.Getpid() {
			ui.Text(a.t(i18n.ProcessCurrent)).Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Accent), s.SingleLine(true), s.NoShrink(true),
			)
		}
	})
	ui.Text(cpu).Style(rmCellTextStyle(rmColumns[3]))
	ui.Text(mem).Style(rmCellTextStyle(rmColumns[4]))
	ui.Text(threads).Style(rmCellTextStyle(rmColumns[5]))
	ui.Text(state).Style(rmCellTextStyle(rmColumns[6]))

	rowElement.ContextMenu(func(m *ui.Menu) {
		widgets.StyleMenu(m)
		self := proc.PID == os.Getpid()
		end := m.Item(a.t(i18n.ProcessEndConfirm)).Icon(widgets.MenuIconFor(widgets.Icons.Stop)).Danger().Disabled(self)
		if self {
			end.Tooltip(a.t(i18n.ProcessProtected))
		} else {
			end.OnClick(func() { a.openKillProcessDialog(proc) })
		}
		m.Separator()
		m.Item(a.t(i18n.ProcessCopyPID)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() { a.copyText(strconv.Itoa(proc.PID)) })
		m.Item(a.t(i18n.ProcessCopyName)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() { a.copyText(proc.Name) })
		m.Item(a.t(i18n.ProcessCopyRow)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() { a.copyText(formatProcessRow(proc, locale)) })
	})
}

func rmCellTextStyle(col rmColumnSpec) s.Attr {
	base := s.Of(s.FontSize(theme.FontXS), s.SingleLine(true), s.TextAlign(col.align))
	if col.width > 0 {
		return s.Of(base, s.Width(s.Px(col.width)), s.NoShrink(true))
	}
	return s.Of(base, s.Grow(1), s.MinWidth(s.Px(0)))
}

func processStateLabel(state, locale string) string {
	raw := strings.TrimSpace(state)
	if raw == "" {
		return i18n.T(locale, i18n.SysinfoUnavailable)
	}
	key := i18n.Key("")
	switch raw[0] {
	case 'R':
		key = i18n.ProcessStateRunning
	case 'S':
		key = i18n.ProcessStateSleeping
	case 'D':
		key = i18n.ProcessStateDiskSleep
	case 'Z':
		key = i18n.ProcessStateZombie
	case 'T':
		key = i18n.ProcessStateStopped
	case 't':
		key = i18n.ProcessStateTracing
	case 'I':
		key = i18n.ProcessStateIdle
	case 'X', 'x':
		key = i18n.ProcessStateDead
	case 'W':
		key = i18n.ProcessStateWaking
	case 'K':
		key = i18n.ProcessStateWakekill
	case 'P':
		key = i18n.ProcessStateParked
	}
	if key != "" {
		return i18n.T(locale, key)
	}
	return raw
}

func formatProcessRow(proc sysmon.ProcessInfo, locale string) string {
	cpu := "—"
	if proc.HasCPU {
		cpu = fmt.Sprintf("%.1f%%", proc.CPU)
	}
	mem := "—"
	if proc.HasRSS {
		mem = fmt.Sprintf("%.1f MB", proc.RSSMB)
	}
	threads := "—"
	if proc.Threads > 0 {
		threads = strconv.Itoa(proc.Threads)
	}
	return strings.Join([]string{
		strconv.Itoa(proc.PID),
		strconv.Itoa(proc.PPID),
		proc.Name,
		cpu,
		mem,
		threads,
		processStateLabel(proc.State, locale),
	}, "\t")
}

func (a *App) processTableCopyText(rows []sysmon.ProcessInfo) string {
	locale := a.currentLocale()
	header := strings.Join([]string{
		i18n.T(locale, i18n.ProcessPID),
		i18n.T(locale, i18n.ProcessPPID),
		i18n.T(locale, i18n.ProcessName),
		i18n.T(locale, i18n.ProcessCPUPercent),
		i18n.T(locale, i18n.ProcessMemoryRSS),
		i18n.T(locale, i18n.ProcessThreads),
		i18n.T(locale, i18n.ProcessState),
	}, "\t")
	lines := make([]string, 0, len(rows)+1)
	lines = append(lines, header)
	for _, proc := range rows {
		lines = append(lines, formatProcessRow(proc, locale))
	}
	return strings.Join(lines, "\n")
}
