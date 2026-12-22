// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"strconv"
	"strings"
	"sync"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const performanceSampleInterval = 1500 * time.Millisecond

// performanceRuntimeState holds per-App sampler outputs that are not fields
// on App (app.go is shared with other work). Entries are removed when App
// close invokes perfCancel.
type performanceRuntimeState struct {
	history *sysmon.History
}

var performanceRuntimeStates sync.Map // *App -> *performanceRuntimeState

func (a *App) performanceState() *performanceRuntimeState {
	if value, ok := performanceRuntimeStates.Load(a); ok {
		return value.(*performanceRuntimeState)
	}
	state := &performanceRuntimeState{history: sysmon.NewHistory(sysmon.DefaultHistoryCapacity)}
	actual, _ := performanceRuntimeStates.LoadOrStore(a, state)
	return actual.(*performanceRuntimeState)
}

func (a *App) performanceHistory() *sysmon.History {
	return a.performanceState().history
}

func (a *App) ensurePerformanceSampler() {
	a.perfMu.Lock()
	if a.perfStarted {
		a.perfMu.Unlock()
		return
	}
	a.perfStarted = true
	sampler := sysmon.NewSampler()
	a.perfSampler = sampler
	ctx, cancel := context.WithCancel(context.Background())
	a.perfCancel = func() {
		cancel()
		a.perfMu.Lock()
		a.perfSampler = nil
		a.perfMu.Unlock()
		cleanupPerformanceStates(a)
	}
	a.perfMu.Unlock()

	// Make sure the history buffer exists before the sampler can report a
	// frame, so App.Close always sees the same runtime state.
	_ = a.performanceHistory()

	go func() {
		ticker := time.NewTicker(performanceSampleInterval)
		defer ticker.Stop()
		for {
			if ctx.Err() != nil {
				return
			}
			snap := sampler.Sample()
			if ctx.Err() != nil {
				return
			}
			a.recordPerformanceSnapshot(snap)
			a.post(func() {
				if a.perfRev != nil {
					a.perfRev.Set(a.perfRev.Peek() + 1)
				}
			})
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

func (a *App) recordPerformanceSnapshot(snap sysmon.Snapshot) {
	a.performanceHistory().AppendSnapshot(snap)
	a.perfMu.Lock()
	a.perfSnapshot = snap.Clone()
	a.perfReady = true
	a.perfMu.Unlock()
}

// samplePerformanceNow requests one immediate sample off the UI thread.
func (a *App) samplePerformanceNow() {
	a.perfMu.Lock()
	sampler := a.perfSampler
	a.perfMu.Unlock()
	if sampler == nil {
		if a.perfRev != nil {
			a.perfRev.Set(a.perfRev.Peek() + 1)
		}
		return
	}
	go func() {
		snap := sampler.Sample()
		if a.isClosed() {
			return
		}
		a.recordPerformanceSnapshot(snap)
		a.post(func() {
			if a.isClosed() {
				return
			}
			if a.perfRev != nil {
				a.perfRev.Set(a.perfRev.Peek() + 1)
			}
		})
	}()
}

func (a *App) performanceSnapshot() (sysmon.Snapshot, bool) {
	a.perfMu.Lock()
	defer a.perfMu.Unlock()
	return a.perfSnapshot.Clone(), a.perfReady
}

// performanceOverview returns the latest snapshot without process rows for
// the System Info renderers. Slices are replaced wholesale by
// recordPerformanceSnapshot and never mutated in place, so sharing them is
// safe as long as callers only read them.
func (a *App) performanceOverview() (sysmon.Snapshot, bool) {
	a.perfMu.Lock()
	defer a.perfMu.Unlock()
	snap := a.perfSnapshot
	snap.Processes = nil
	return snap, a.perfReady
}

func (a *App) isClosed() bool {
	if a == nil {
		return false
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.closed
}

func cleanupPerformanceStates(a *App) {
	performanceRuntimeStates.Delete(a)
	sysInfoStates.Delete(a)
	resourceManagerStates.Delete(a)
	killFlowStates.Delete(a)
}

// renderPerformanceBlock remains the entry point called by view.go for the
// legacy sysinfo/cpuplot/performance views and the processviewer view. The
// two pages are kept separate: processviewer renders Resource Manager,
// everything else renders System Info.
func (a *App) renderPerformanceBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	view := ""
	if block != nil && block.Meta != nil {
		view, _ = block.Meta["view"].(string)
	}
	if strings.TrimSpace(view) == "processviewer" {
		a.renderResourceManagerBlock(snap, block)
		return
	}
	a.renderSystemInfoBlock(snap, block)
}

func (a *App) explicitBlockTitle(block *wavesrv.Block) string {
	if block == nil || block.Meta == nil {
		return ""
	}
	for _, key := range []string{"title", "name"} {
		if title, ok := block.Meta[key].(string); ok && strings.TrimSpace(title) != "" {
			return title
		}
	}
	return ""
}

func (a *App) performanceMetricCard(label, value, detail string) ui.Element {
	return ui.Column().Style(
		s.Grow(1), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceXS), s.Align(s.Stretch),
	).Children(func() {
		widgets.SectionLabel(label)
		ui.Text(value).Style(
			s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
			s.SingleLine(true), s.MinWidth(s.Px(0)),
		)
		if detail != "" {
			ui.Text(detail).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
	})
}

func performanceInfoRow(label, value string) ui.Element {
	return ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	).Children(func() {
		ui.Text(label).Style(s.Width(s.Px(150)), s.FontSize(theme.FontSM), muted)
		ui.Text(value).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM), s.Wrap(true),
		)
	})
}

func (a *App) copyText(text string) {
	if text == "" {
		return
	}
	if c := currentUI(); c != nil {
		c.WriteClipboard(text)
	}
}

// ── Process end / elevation dialog ──────────────────────────────────────────

const (
	killPhaseConfirm   = "confirm"
	killPhaseWorking   = "working"
	killPhaseElevate   = "elevate"
	killPhaseElevating = "elevating"
)

type killFlowState struct {
	phase   *ui.Signal[string]
	command *ui.Signal[string]
	pending elevationCommand
}

var killFlowStates sync.Map // *App -> *killFlowState

// Test seams: production always uses sysmon.KillProcess and the platform
// elevation launcher; tests override these to verify error classification
// and dialogs without opening UAC or polkit prompts.
var (
	performKillProcess  = sysmon.KillProcess
	performElevatedKill = runElevatedKill
)

func (a *App) killFlowState() *killFlowState {
	if value, ok := killFlowStates.Load(a); ok {
		return value.(*killFlowState)
	}
	state := &killFlowState{
		phase:   ui.NewSignal(killPhaseConfirm),
		command: ui.NewSignal(""),
	}
	actual, _ := killFlowStates.LoadOrStore(a, state)
	return actual.(*killFlowState)
}

func (a *App) openKillProcessDialog(proc sysmon.ProcessInfo) {
	st := a.killFlowState()
	st.phase.Set(killPhaseConfirm)
	st.command.Set("")
	st.pending = elevationCommand{}
	if a.killErr != nil {
		a.killErr.Set("")
	}
	if a.killName != nil {
		a.killName.Set(proc.Name)
	}
	if a.killPID != nil {
		a.killPID.Set(proc.PID)
	}
}

func (a *App) closeKillDialog() {
	st := a.killFlowState()
	st.phase.Set(killPhaseConfirm)
	st.command.Set("")
	st.pending = elevationCommand{}
	if a.killErr != nil {
		a.killErr.Set("")
	}
	if a.killName != nil {
		a.killName.Set("")
	}
	if a.killPID != nil {
		a.killPID.Set(0)
	}
}

func (a *App) bumpPerfRev() {
	if a == nil || a.perfRev == nil {
		return
	}
	a.perfRev.Set(a.perfRev.Peek() + 1)
}

func (a *App) confirmKillProcess(pid int) {
	if pid <= 0 {
		a.closeKillDialog()
		return
	}
	st := a.killFlowState()
	if phase := st.phase.Peek(); phase != killPhaseConfirm && phase != "" {
		return
	}
	st.phase.Set(killPhaseWorking)
	if a.killErr != nil {
		a.killErr.Set("")
	}
	go func() {
		err := performKillProcess(pid)
		if a.isClosed() {
			return
		}
		a.post(func() {
			if a.isClosed() {
				return
			}
			if err == nil {
				a.closeKillDialog()
				a.bumpPerfRev()
				return
			}
			if sysmon.IsPermissionError(err) {
				cmd, cmdErr := elevationCommandFor(pid)
				if cmdErr != nil {
					st.phase.Set(killPhaseConfirm)
					a.killErr.Set(a.tf(i18n.ProcessElevationUnsupported, cmdErr.Error()))
					return
				}
				st.pending = cmd
				st.command.Set(cmd.Display())
				st.phase.Set(killPhaseElevate)
				return
			}
			st.phase.Set(killPhaseConfirm)
			a.killErr.Set(a.tf(i18n.ProcessEndFailed, err.Error()))
		})
	}()
}

func (a *App) confirmElevatedKill(pid int) {
	st := a.killFlowState()
	if st.phase.Peek() != killPhaseElevate {
		return
	}
	cmd := st.pending
	if !cmd.Valid() {
		a.killErr.Set(a.t(i18n.ProcessElevationNoCommand))
		return
	}
	st.phase.Set(killPhaseElevating)
	if a.killErr != nil {
		a.killErr.Set("")
	}
	go func() {
		err := performElevatedKill(cmd)
		if a.isClosed() {
			return
		}
		a.post(func() {
			if a.isClosed() {
				return
			}
			if err != nil {
				st.phase.Set(killPhaseElevate)
				a.killErr.Set(a.tf(i18n.ProcessElevationFailed, err.Error()))
				return
			}
			a.closeKillDialog()
			a.bumpPerfRev()
		})
		if err == nil {
			// Give taskkill/pkexec a moment to terminate the process, then
			// refresh the process list without blocking the UI.
			time.Sleep(700 * time.Millisecond)
			if !a.isClosed() {
				a.samplePerformanceNow()
			}
		}
	}()
}

func (a *App) renderKillProcessDialog() {
	if a.killPID == nil {
		return
	}
	ui.DialogFor(a.killPID, func(pid int, panel ui.Element) {
		st := a.killFlowState()
		panel.Style(
			s.Width(s.Px(460)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusXL), s.Shadow(theme.OverlayShadow),
		).Label(a.t(i18n.ProcessEndTitle))
		ui.Dynamic(func() {
			phase := st.phase.Get()
			name := strings.TrimSpace(a.killName.Get())
			if name == "" {
				name = "PID " + strconv.Itoa(pid)
			}
			msg := ""
			if a.killErr != nil {
				msg = a.killErr.Get()
			}
			title := a.t(i18n.ProcessEndTitle)
			if phase == killPhaseElevate || phase == killPhaseElevating {
				title = a.t(i18n.ProcessElevationTitle)
			}
			ui.Text(title).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Wrap(true),
			)
			switch phase {
			case killPhaseWorking:
				ui.Text(a.t(i18n.ProcessEndWorking)).Style(
					s.FontSize(theme.FontSM), muted, s.Wrap(true),
				)
				return
			case killPhaseElevating:
				ui.Text(a.t(i18n.ProcessElevationWorking)).Style(
					s.FontSize(theme.FontSM), muted, s.Wrap(true),
				)
				return
			case killPhaseElevate:
				ui.Text(a.tf(i18n.ProcessElevationFormat, name, pid)).Style(
					s.FontSize(theme.FontSM), s.Wrap(true),
				)
				ui.Column().Style(
					s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
					s.Radius(theme.RadiusMD), s.Background(theme.InsetBg),
					s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
					s.Gap(theme.SpaceXS), s.Align(s.Stretch),
				).Children(func() {
					ui.Text(a.t(i18n.ProcessElevationCommandLabel)).Style(
						s.FontSize(theme.FontXS), muted,
					)
					ui.Text(func() string { return st.command.Get() }).Selectable().Style(
						s.FontSize(theme.FontSM), s.Wrap(true),
					)
				})
				ui.Text(a.t(i18n.ProcessElevationNote)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
			default:
				ui.Text(a.tf(i18n.ProcessEndConfirmFormat, name, pid)).Style(
					s.FontSize(theme.FontSM), s.Wrap(true),
				)
			}
			if msg != "" {
				ui.Text(msg).Style(s.FontSize(theme.FontSM), s.TextColor(s.Palette.Danger), s.Wrap(true))
			}
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
				s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Button(a.t(i18n.CommonClose)).OnClick(a.closeKillDialog)
				if phase == killPhaseElevate {
					ui.Button(a.t(i18n.ProcessElevationConfirm)).OnClick(func() {
						a.confirmElevatedKill(pid)
					}).Style(s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText))
				} else {
					ui.Button(a.t(i18n.ProcessEndConfirm)).OnClick(func() {
						a.confirmKillProcess(pid)
					}).Style(s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText))
				}
			})
		})
	})
}
