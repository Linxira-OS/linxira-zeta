// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// terminalSessionState is the display state of one terminal-managed session.
type terminalSessionState string

const (
	sessionStateRunning  terminalSessionState = "running"
	sessionStateAttached terminalSessionState = "attached"
	sessionStateStopped  terminalSessionState = "stopped"

	sessionSelectorLoadTimeout   = 10 * time.Second
	sessionSelectorActionTimeout = 15 * time.Second
	shortBlockIDLength           = 8
)

// terminalSessionStateOf derives the row state from the job manager status and
// the attached block. A finished job is stopped even if a block still points at
// it; otherwise an attached block means attached, and the rest are running.
func terminalSessionStateOf(session wavesrv.TerminalSession) terminalSessionState {
	if strings.EqualFold(strings.TrimSpace(session.ManagerStatus), "done") {
		return sessionStateStopped
	}
	if strings.TrimSpace(session.AttachedBlockID) != "" {
		return sessionStateAttached
	}
	return sessionStateRunning
}

// sessionStateTone maps a row state to the shared status dot colors.
func sessionStateTone(state terminalSessionState) theme.Tone {
	switch state {
	case sessionStateAttached:
		return theme.ToneAccent
	case sessionStateStopped:
		return theme.ToneMuted
	default:
		return theme.ToneSuccess
	}
}

// sessionStateLabel localizes a row state.
func (a *App) sessionStateLabel(state terminalSessionState) string {
	switch state {
	case sessionStateAttached:
		return a.t(i18n.SessionStateAttached)
	case sessionStateStopped:
		return a.t(i18n.SessionStateStopped)
	default:
		return a.t(i18n.SessionStateRunning)
	}
}

// sessionKindLabel localizes the job kind, keeping unknown backend kinds
// visible instead of dropping them.
func (a *App) sessionKindLabel(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "task":
		return a.t(i18n.SessionKindTask)
	case "", "shell":
		return a.t(i18n.SessionKindShell)
	default:
		return kind
	}
}

// sessionCommandSummary is the row's primary line: the command line, with the
// stored cwd as its own muted line so narrow widths can ellipsize each.
func sessionCommandSummary(session wavesrv.TerminalSession) string {
	cmd := strings.TrimSpace(session.Cmd)
	args := make([]string, 0, len(session.CmdArgs))
	for _, arg := range session.CmdArgs {
		if trimmed := strings.TrimSpace(arg); trimmed != "" {
			args = append(args, trimmed)
		}
	}
	if len(args) > 0 {
		if cmd == "" {
			return strings.Join(args, " ")
		}
		return cmd + " " + strings.Join(args, " ")
	}
	return cmd
}

// sessionConnectionLabel names the connection, with local sessions using the
// same "Local" copy as terminal status bars.
func (a *App) sessionConnectionLabel(connection string) string {
	if isLocalConnection(connection) {
		return a.t(i18n.TerminalConnectionLocal)
	}
	return strings.TrimSpace(connection)
}

// shortSessionBlockID keeps the attached-block chip compact at narrow widths.
func shortSessionBlockID(blockID string) string {
	blockID = strings.TrimSpace(blockID)
	if len(blockID) <= shortBlockIDLength {
		return blockID
	}
	return blockID[:shortBlockIDLength]
}

// compareSessionsNewestFirst is the selector's order: newest start first,
// with the job id as a stable tie-break. The backend already sorts; sorting
// here keeps the view honest for older or proxied backends.
func compareSessionsNewestFirst(a, b wavesrv.TerminalSession) bool {
	if a.StartTs != b.StartTs {
		return a.StartTs > b.StartTs
	}
	return a.JobID > b.JobID
}

func sortedTerminalSessions(rows []wavesrv.TerminalSession) []wavesrv.TerminalSession {
	sorted := append([]wavesrv.TerminalSession(nil), rows...)
	sort.SliceStable(sorted, func(i, j int) bool {
		return compareSessionsNewestFirst(sorted[i], sorted[j])
	})
	return sorted
}

// equalTerminalSessions lets the rows signal skip repaints for identical
// payloads (slices are not comparable, so ui.NewSignalFunc needs this).
func equalTerminalSessions(a, b []wavesrv.TerminalSession) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		x, y := a[i], b[i]
		if x.JobID != y.JobID || x.Kind != y.Kind || x.Connection != y.Connection ||
			x.Cmd != y.Cmd || x.Cwd != y.Cwd || x.AttachedBlockID != y.AttachedBlockID ||
			x.ManagerStatus != y.ManagerStatus || x.DoneReason != y.DoneReason ||
			x.StartupError != y.StartupError || x.Connected != y.Connected ||
			x.StartTs != y.StartTs || x.ExitTs != y.ExitTs || len(x.CmdArgs) != len(y.CmdArgs) {
			return false
		}
		for j := range x.CmdArgs {
			if x.CmdArgs[j] != y.CmdArgs[j] {
				return false
			}
		}
	}
	return true
}

// layoutLocationForBlock finds the leaf that shows blockID, directly or as the
// active pane child, so "focus block" can stay inside the current tab.
func layoutLocationForBlock(snap *wavesrv.Snapshot, blockID string) (*wavesrv.LayoutNode, string) {
	if snap == nil || snap.Layout == nil || blockID == "" {
		return nil, ""
	}
	for _, leaf := range leafNodes(snap.Layout.RootNode) {
		leafID := leafBlockID(leaf)
		if leafID == blockID {
			return leaf, ""
		}
		block := snap.Blocks[leafID]
		if block == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view != "pane" {
			continue
		}
		for _, child := range block.SubBlockIDs {
			if child == blockID {
				return leaf, leafID
			}
		}
	}
	return nil, ""
}

func (a *App) ensureSessionSelectorState() {
	if a.sessionRows != nil {
		return
	}
	a.sessionRows = ui.NewSignalFunc([]wavesrv.TerminalSession{}, equalTerminalSessions)
	a.sessionError = ui.NewSignal("")
	a.sessionLoading = ui.NewSignal(false)
	a.sessionBusy = ui.NewSignal("")
	a.sessionOpen = ui.NewSignal(false)
	a.sessionConfirmOpen = ui.NewSignal(false)
	a.sessionConfirmJob = ui.NewSignal("")
}

func (a *App) openSessionSelector() {
	a.ensureSessionSelectorState()
	a.sessionConfirmOpen.Set(false)
	a.sessionConfirmJob.Set("")
	a.sessionOpen.Set(true)
	a.refreshTerminalSessions()
}

func (a *App) closeSessionSelector() {
	a.ensureSessionSelectorState()
	a.sessionConfirmOpen.Set(false)
	a.sessionConfirmJob.Set("")
	a.sessionOpen.Set(false)
}

// refreshTerminalSessions reloads the terminal session list. Only the job
// service is called: no agent, resume or conversation RPC is involved.
func (a *App) refreshTerminalSessions() {
	a.ensureSessionSelectorState()
	if a.Client == nil {
		a.sessionLoading.Set(false)
		a.sessionRows.Set(nil)
		a.sessionError.Set(a.t(i18n.SessionSelectorUnavailable))
		return
	}
	a.sessionLoadSeq++
	seq := a.sessionLoadSeq
	a.sessionLoading.Set(true)
	client := a.Client
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sessionSelectorLoadTimeout)
		defer cancel()
		rows, err := client.ListTerminalSessions(ctx)
		a.post(func() {
			if a.sessionLoadSeq != seq {
				return
			}
			a.sessionLoading.Set(false)
			if err != nil {
				a.sessionError.Set(err.Error())
				return
			}
			a.sessionError.Set("")
			a.sessionRows.Set(sortedTerminalSessions(rows))
		})
	}()
}

// runSessionAction runs one row action, keeping the page open with a busy row
// and surfacing the real error instead of silently dropping the row.
func (a *App) runSessionAction(jobID string, fn func(ctx context.Context, rpc *wavesrv.RPC) error) {
	a.ensureSessionSelectorState()
	if a.Client == nil {
		a.sessionError.Set(a.t(i18n.SessionSelectorUnavailable))
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		a.sessionError.Set(errTermRPCUnavailable.Error())
		return
	}
	a.sessionBusy.Set(jobID)
	a.sessionError.Set("")
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), sessionSelectorActionTimeout)
		defer cancel()
		err := fn(ctx, rpc)
		a.post(func() {
			a.sessionBusy.Set("")
			if err != nil {
				a.sessionError.Set(err.Error())
				a.refreshTerminalSessions()
				return
			}
			a.refreshTerminalSessions()
			a.requestRefresh()
		})
	}()
}

// focusSessionBlock closes the selector and moves the workspace to the
// session's attached block, staying in the current tab when it is shown there.
func (a *App) focusSessionBlock(blockID string) {
	blockID = strings.TrimSpace(blockID)
	if blockID == "" {
		return
	}
	snap := a.currentSnapshot()
	leaf, paneID := layoutLocationForBlock(snap, blockID)
	if leaf != nil {
		a.closeSessionSelector()
		if paneID != "" {
			a.setPaneActive(paneID, blockID)
		}
		a.focusPane(leaf.ID)
		return
	}
	a.runSessionAction(blockID, func(ctx context.Context, rpc *wavesrv.RPC) error {
		info, err := rpc.BlockInfo(ctx, blockID)
		if err != nil {
			return err
		}
		if snap := a.currentSnapshot(); snap != nil && info.TabID != "" && info.TabID == snap.TabID {
			a.post(func() {
				a.closeSessionSelector()
				if leaf, paneID := layoutLocationForBlock(a.currentSnapshot(), blockID); leaf != nil {
					if paneID != "" {
						a.setPaneActive(paneID, blockID)
					}
					a.focusPane(leaf.ID)
				}
			})
			return nil
		}
		if info.WorkspaceID == "" || info.TabID == "" {
			return fmt.Errorf("session %s has no reachable tab", blockID)
		}
		if err := a.Client.SetActiveTab(ctx, info.WorkspaceID, info.TabID); err != nil {
			return err
		}
		a.post(a.closeSessionSelector)
		return nil
	})
}

// restartSession restarts a session's attached terminal block controller,
// reusing the existing block instead of creating a parallel terminal.
func (a *App) restartSession(session wavesrv.TerminalSession) {
	blockID := strings.TrimSpace(session.AttachedBlockID)
	if blockID == "" {
		return
	}
	cols, rows := a.termSize(blockID)
	tabID := ""
	if snap := a.currentSnapshot(); snap != nil {
		if leaf, _ := layoutLocationForBlock(snap, blockID); leaf != nil {
			tabID = snap.TabID
		}
	}
	a.runSessionAction(session.JobID, func(ctx context.Context, rpc *wavesrv.RPC) error {
		targetTab := tabID
		if targetTab == "" {
			info, err := rpc.BlockInfo(ctx, blockID)
			if err != nil {
				return err
			}
			targetTab = info.TabID
		}
		if targetTab == "" {
			return fmt.Errorf("session %s has no reachable tab", blockID)
		}
		if err := rpc.RestartTerminal(ctx, targetTab, blockID, cols, rows); err != nil {
			return err
		}
		a.resetTerminalTransport(blockID)
		return nil
	})
}

// reattachSession reconnects a disconnected job manager so the session is live
// again, without starting a new shell.
func (a *App) reattachSession(session wavesrv.TerminalSession) {
	jobID := strings.TrimSpace(session.JobID)
	if jobID == "" {
		return
	}
	a.runSessionAction(jobID, func(ctx context.Context, rpc *wavesrv.RPC) error {
		return rpc.Call(ctx, "jobcontrollerreconnectjob", jobID, nil)
	})
}

// confirmTerminateSession opens the in-page confirmation for a row.
func (a *App) confirmTerminateSession(session wavesrv.TerminalSession) {
	a.ensureSessionSelectorState()
	if strings.TrimSpace(session.JobID) == "" {
		return
	}
	a.sessionConfirmJob.Set(session.JobID)
	a.sessionConfirmOpen.Set(true)
}

// terminateSession ends the job manager, detaches its block and deletes the
// job record so a refresh cannot show a stale row.
func (a *App) terminateSession(jobID string) {
	jobID = strings.TrimSpace(jobID)
	if jobID == "" {
		return
	}
	a.sessionConfirmOpen.Set(false)
	a.sessionConfirmJob.Set("")
	var session wavesrv.TerminalSession
	for _, row := range a.sessionRows.Peek() {
		if row.JobID == jobID {
			session = row
			break
		}
	}
	a.runSessionAction(jobID, func(ctx context.Context, rpc *wavesrv.RPC) error {
		var errs []error
		if !strings.EqualFold(strings.TrimSpace(session.ManagerStatus), "done") {
			if err := rpc.Call(ctx, "jobcontrollerexitjob", jobID, nil); err != nil {
				errs = append(errs, fmt.Errorf("exit session: %w", err))
			}
		}
		if strings.TrimSpace(session.AttachedBlockID) != "" {
			if err := rpc.Call(ctx, "jobcontrollerdetachjob", jobID, nil); err != nil {
				errs = append(errs, fmt.Errorf("detach session: %w", err))
			}
		}
		if len(errs) > 0 {
			return errors.Join(errs...)
		}
		return rpc.Call(ctx, "jobcontrollerdeletejob", jobID, nil)
	})
}

func (a *App) activeSessionConfirm() *wavesrv.TerminalSession {
	if a.sessionRows == nil || a.sessionConfirmJob == nil {
		return nil
	}
	jobID := strings.TrimSpace(a.sessionConfirmJob.Peek())
	if jobID == "" {
		return nil
	}
	for _, row := range a.sessionRows.Peek() {
		if row.JobID == jobID {
			copied := row
			return &copied
		}
	}
	return nil
}

// renderSessionSelector draws the terminal-owned session page above the shell
// chrome. It is a DialogBase layer, so it covers the rail and status bar while
// its own dialogs and menus draw above it.
func (a *App) renderSessionSelector() {
	a.ensureSessionSelectorState()
	ui.DialogBase(a.sessionOpen, func(backdrop, panel ui.Element) {
		backdrop.Style(
			s.Background(s.RGBA(0, 0, 0, 0.4)), s.Padding(theme.SpaceLG), s.Align(s.Center),
			s.Justify(s.Center), s.Width(s.Fill), s.Height(s.Fill),
		)
		panel.Style(
			s.Width(s.Px(720)), s.MaxWidth(s.Percent(96)), s.MaxHeight(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Overflow(s.Clip),
			s.Background(theme.OverlayBg), s.Radius(theme.RadiusXL),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Shadow(theme.OverlayShadow), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		).Label(a.t(i18n.SessionSelectorTitle))
		a.renderSessionSelectorHeader()
		ui.Dynamic(func() {
			if a.sessionError != nil && strings.TrimSpace(a.sessionError.Get()) != "" {
				a.renderSessionSelectorError()
			}
			rows := a.sessionRows.Get()
			loading := a.sessionLoading.Get()
			if len(rows) == 0 {
				if loading {
					ui.Column().Style(s.Grow(1), s.Justify(s.Center), s.Padding(theme.SpaceXL)).Children(func() {
						ui.Text(a.t(i18n.SessionSelectorLoading)).Style(
							s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center), s.Wrap(true),
						)
					})
					return
				}
				if a.sessionError != nil && strings.TrimSpace(a.sessionError.Get()) != "" {
					return
				}
				widgets.EmptyState(a.t(i18n.SessionSelectorEmptyTitle), a.t(i18n.SessionSelectorEmptyBody))
				return
			}
			ui.ScrollView().Style(
				s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
			).Children(func() {
				ui.Column().Style(
					s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS),
					s.Padding(theme.SpaceXS, theme.SpaceMD), s.Align(s.Stretch),
				).Children(func() {
					for _, row := range rows {
						a.renderSessionRow(row)
					}
				})
			})
		})
		a.renderSessionSelectorFooter()
	})
	ui.AlertDialog(a.sessionConfirmOpen, a.t(i18n.SessionTerminateTitle),
		func() string {
			if session := a.activeSessionConfirm(); session != nil {
				return a.tf(i18n.SessionTerminateBody, sessionCommandSummary(*session))
			}
			return a.t(i18n.SessionTerminateBodyFallback)
		}(),
		ui.AlertButton{Label: a.t(i18n.CommonCancel)},
		ui.AlertButton{
			Label:       a.t(i18n.SessionTerminateConfirm),
			Destructive: true,
			OnClick: func() {
				a.terminateSession(a.sessionConfirmJob.Peek())
			},
		},
	)
}

func (a *App) renderSessionSelectorHeader() {
	ui.Row().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Height(theme.ControlSM+theme.SpaceLG),
		s.Padding(0, theme.SpaceMD), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.BorderWidth(0, 0, theme.Hairline, 0),
		s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Icon(widgets.Icons.History).Style(
			s.Width(theme.IconMD), s.Height(theme.IconMD), s.NoShrink(true), s.TextColor(s.Palette.Accent),
		)
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
			ui.Text(a.t(i18n.SessionSelectorTitle)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
				s.Ellipsis("…"), s.MinWidth(s.Px(0)),
			)
			ui.Text(a.t(i18n.SessionSelectorSubtitle)).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Ellipsis("…"),
				s.MinWidth(s.Px(0)),
			)
		})
		widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.SessionSelectorReload), a.refreshTerminalSessions)
		widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.SessionSelectorClose), a.closeSessionSelector)
	})
}

func (a *App) renderSessionSelectorError() {
	ui.Row().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Gap(theme.SpaceSM), s.Align(s.Center), s.Background(theme.BgError),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(s.Palette.Danger),
	).Children(func() {
		ui.Icon(widgets.Icons.Warning).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM), s.NoShrink(true), s.TextColor(s.Palette.Danger),
		)
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
			ui.Text(a.t(i18n.SessionSelectorErrorTitle)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), s.TextColor(s.Palette.Danger),
				s.SingleLine(true), s.Ellipsis("…"),
			)
			ui.Text(func() string { return a.sessionError.Get() }).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true), s.MinWidth(s.Px(0)),
			)
		})
		ui.Button(a.t(i18n.CommonRetry)).OnClick(a.refreshTerminalSessions)
	})
}

func (a *App) renderSessionSelectorFooter() {
	ui.Row().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Height(theme.ControlSM+theme.SpaceSM),
		s.Padding(0, theme.SpaceMD), s.Gap(theme.SpaceSM), s.Align(s.Center),
		s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Text(func() string {
			rows := a.sessionRows.Peek()
			if len(rows) == 0 {
				return ""
			}
			return a.tf(i18n.SessionSelectorCount, len(rows))
		}).Style(s.FontSize(theme.FontXS), muted, s.Grow(1), s.SingleLine(true), s.Ellipsis("…"), s.MinWidth(s.Px(0)))
		widgets.PrimaryButton(a.t(i18n.SessionSelectorNewTerminal), func() {
			a.closeSessionSelector()
			a.createBlockOfView("term")
		})
	})
}

func (a *App) renderSessionRow(session wavesrv.TerminalSession) {
	state := terminalSessionStateOf(session)
	busy := a.sessionBusy != nil && a.sessionBusy.Get() == session.JobID
	row := ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceSM, theme.SpaceSM),
		s.Gap(theme.SpaceXS), s.Align(s.Stretch), s.Radius(theme.RadiusMD),
		s.Background(theme.InsetBg), s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
	)
	row.ContextMenu(func(m *ui.Menu) { a.sessionRowMenu(m, session) })
	row.Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS),
		).Children(func() {
			widgets.StatusDot(sessionStateTone(state))
			primary := sessionCommandSummary(session)
			if primary == "" {
				primary = a.t(i18n.SessionSelectorUnknownCommand)
			}
			ui.Text(primary).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
				s.Ellipsis("…"), s.Grow(1), s.MinWidth(s.Px(0)),
			).Tooltip(primary)
			if busy {
				ui.Text(a.t(i18n.SessionSelectorWorking)).Style(
					s.FontSize(theme.FontXS), muted, s.NoShrink(true), s.SingleLine(true),
				)
				return
			}
			a.renderSessionRowActions(session, state)
		})
		ui.Row().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS), s.Wrap(true),
		).Children(func() {
			chipStyle := s.Of(
				s.Padding(0, theme.SpaceXS), s.Height(theme.ControlXS), s.Radius(theme.RadiusSM),
				s.Background(s.Palette.SurfaceHover), s.FontSize(theme.FontXS),
				s.SingleLine(true), s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(a.sessionConnectionLabel(session.Connection)).Style(
				chipStyle, s.MaxWidth(s.Px(160)), s.Ellipsis("…"),
			).Tooltip(a.sessionConnectionLabel(session.Connection))
			ui.Text(a.sessionKindLabel(session.Kind)).Style(chipStyle)
			ui.Text(a.sessionStateLabel(state)).Style(
				chipStyle, s.TextColor(theme.ToneText(sessionStateTone(state))),
			)
			if blockID := strings.TrimSpace(session.AttachedBlockID); blockID != "" {
				ui.Text(a.tf(i18n.SessionAttachedBlock, shortSessionBlockID(blockID))).Style(
					chipStyle, s.Ellipsis("…"),
				).Tooltip(blockID)
			}
		})
		if cwd := strings.TrimSpace(session.Cwd); cwd != "" {
			ui.Text(cwd).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Ellipsis("…"),
				s.Width(s.Fill), s.MinWidth(s.Px(0)),
			).Tooltip(cwd)
		}
	})
}

func (a *App) renderSessionRowActions(session wavesrv.TerminalSession, state terminalSessionState) {
	actions := ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny), s.NoShrink(true),
	)
	actions.Children(func() {
		if strings.TrimSpace(session.AttachedBlockID) != "" {
			blockID := session.AttachedBlockID
			widgets.CompactIconButton(widgets.Icons.Eye, a.t(i18n.SessionFocus), func() {
				a.focusSessionBlock(blockID)
			})
		}
		if state != sessionStateStopped && strings.TrimSpace(session.AttachedBlockID) != "" {
			row := session
			widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.SessionRestart), func() {
				a.restartSession(row)
			})
		}
		if state == sessionStateRunning && strings.TrimSpace(session.AttachedBlockID) == "" && !session.Connected {
			row := session
			widgets.CompactIconButton(widgets.Icons.Link, a.t(i18n.SessionReattach), func() {
				a.reattachSession(row)
			})
		}
		row := session
		widgets.CompactIconButton(widgets.Icons.Stop, a.t(i18n.SessionTerminate), func() {
			a.confirmTerminateSession(row)
		})
	})
}

// sessionRowMenu mirrors the row buttons in a context menu, so every action is
// also reachable where the narrow row hides nothing behind labels.
func (a *App) sessionRowMenu(m *ui.Menu, session wavesrv.TerminalSession) {
	widgets.StyleMenu(m)
	state := terminalSessionStateOf(session)
	if blockID := strings.TrimSpace(session.AttachedBlockID); blockID != "" {
		m.Item(a.t(i18n.SessionFocus)).Icon(widgets.MenuIconFor(widgets.Icons.Eye)).OnClick(func() {
			a.focusSessionBlock(blockID)
		})
	}
	if state != sessionStateStopped && strings.TrimSpace(session.AttachedBlockID) != "" {
		row := session
		m.Item(a.t(i18n.SessionRestart)).Icon(widgets.MenuIconFor(widgets.Icons.Reload)).OnClick(func() {
			a.restartSession(row)
		})
	}
	if state == sessionStateRunning && strings.TrimSpace(session.AttachedBlockID) == "" && !session.Connected {
		row := session
		m.Item(a.t(i18n.SessionReattach)).Icon(widgets.MenuIconFor(widgets.Icons.Link)).OnClick(func() {
			a.reattachSession(row)
		})
	}
	m.Separator()
	row := session
	m.Item(a.t(i18n.SessionTerminate)).Danger().Icon(widgets.MenuIconFor(widgets.Icons.Stop)).OnClick(func() {
		a.confirmTerminateSession(row)
	})
}
