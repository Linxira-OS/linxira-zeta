// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/command"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var (
	chromeActionStyle = s.Of(
		s.Width(30), s.Height(28), s.Radius(theme.RadiusSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	addBlockButtonStyle = s.Of(
		s.Width(28), s.Height(28), s.Radius(theme.RadiusMD),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted), s.NoShrink(true),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	addBlockPanelStyle = s.Of(
		s.Width(272), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
		s.Background(theme.OverlayBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
		s.Radius(theme.RadiusLG), s.Shadow(theme.OverlayShadow),
	)
	addBlockItemStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Radius(theme.RadiusSM), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.Text),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
)

func chromeIconButton(icon *ui.SVG, label string, onClick func()) ui.Element {
	return ui.ButtonBase().Role(ui.RoleButton).Style(chromeActionStyle).Label(label).Tooltip(label).
		OnClick(onClick).Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
	})
}

// renderChromeActions paints the top-right action group. Window controls are
// added by renderTopChrome after it on Windows/Linux and before it on macOS.
func (a *App) renderChromeActions() {
	ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny), s.NoShrink(true)).Children(func() {
		chromeIconButton(widgets.Icons.File, a.t(i18n.ChromeFileTree), a.openFilesPreview)
		chromeIconButton(widgets.Icons.SplitUp, a.t(i18n.ChromeSplitUp), func() {
			a.splitFocusedBlock("splitup")
		})
		chromeIconButton(widgets.Icons.SplitDown, a.t(i18n.ChromeSplitDown), func() {
			a.splitFocusedBlock("splitdown")
		})
		chromeIconButton(widgets.Icons.SplitLeft, a.t(i18n.ChromeSplitLeft), func() {
			a.splitFocusedBlock("splitleft")
		})
		chromeIconButton(widgets.Icons.SplitRight, a.t(i18n.ChromeSplitRight), func() {
			a.splitFocusedBlock("splitright")
		})
		chromeIconButton(widgets.Icons.Search, a.t(i18n.ChromeSearchTerminal), a.openTerminalSearch)
		chromeIconButton(widgets.Icons.Command, a.t(i18n.ChromeCommandPalette), a.openCommandPalette)
		chromeIconButton(widgets.Icons.Settings, a.t(i18n.ChromeAppSettings), a.openSettings)
		chromeIconButton(widgets.Icons.Bell, a.t(i18n.ChromeNotifications), a.openNotificationSettings)
	})
}

func (a *App) openNotificationSettings() {
	a.openSettings()
	if a.settingsSection != nil {
		a.settingsSection.Set("terminal-terminal")
	}
}

// defaultAddMenuHoverDelay is how long the pointer must rest on the + before
// its block menu opens; app:addmenuhoverdelay overrides it (milliseconds).
const defaultAddMenuHoverDelay = 800 * time.Millisecond

/** `app:addmenuhoverdelay` in milliseconds, clamped to a usable hover window. */
func (a *App) addMenuHoverDelay() time.Duration {
	if a == nil {
		return defaultAddMenuHoverDelay
	}
	a.configMu.RLock()
	raw := a.configSettings["app:addmenuhoverdelay"]
	a.configMu.RUnlock()
	ms, ok := termNumberValue(raw)
	if !ok {
		return defaultAddMenuHoverDelay
	}
	switch {
	case ms <= 0:
		return 0
	case ms >= 5000:
		return 5 * time.Second
	default:
		return time.Duration(ms) * time.Millisecond
	}
}

/** Stop a pending hover-open; safe to call when none is running. */
func (a *App) cancelAddMenuHover() {
	if a == nil || a.addMenuHoverTimer == nil {
		return
	}
	a.addMenuHoverTimer.Stop()
	a.addMenuHoverTimer = nil
}

// renderAddBlockButton is the + that follows the last tab. A click opens a new
// big tab (Cmd+T's action); resting the pointer on it for
// app:addmenuhoverdelay opens the block menu, where non-terminal blocks join
// the current page. Terminals join through the split buttons (or the pane tab
// strip), so this button never splits the current page on its own.
func (a *App) renderAddBlockButton() {
	var anchor ui.Element
	anchor = ui.ButtonBase().Role(ui.RoleButton).Style(addBlockButtonStyle).
		Label(a.t(i18n.ChromeNewTab)).Tooltip(a.t(i18n.ChromeNewTab)).
		OnHover(func(in bool) {
			a.cancelAddMenuHover()
			if !in {
				return
			}
			a.addMenuHoverTimer = time.AfterFunc(a.addMenuHoverDelay(), func() {
				a.post(func() {
					if a.addMenuOpen != nil {
						a.addMenuOpen.Set(true)
					}
				})
			})
		}).
		OnClick(func() {
			a.cancelAddMenuHover()
			if a.addMenuOpen != nil {
				a.addMenuOpen.Set(false)
			}
			a.createTab()
		}).
		Children(func() {
			ui.Icon(widgets.Icons.Plus).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
		})
	ui.Popover(anchor, a.addMenuOpen, func(panel ui.Element) {
		panel.Style(addBlockPanelStyle).Role(ui.RoleMenu).Label(a.t(i18n.ChromeNewBlock))
		ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceTiny)).Children(func() {
			ui.Text(a.t(i18n.ChromeNewBlock)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), muted,
				s.Padding(0, theme.SpaceXS, theme.SpaceXS, theme.SpaceXS),
			)
			a.addBlockItem(widgets.Icons.Globe, i18n.RemoteSSHTitle, a.openRemoteSSHSelector)
			a.addBlockItem(widgets.Icons.File, i18n.RailFiles, a.openFilesPreview)
			a.addBlockItem(widgets.Icons.Globe, i18n.BlockBrowser, func() { a.createBlockOfView("web") })
			a.addBlockItem(widgets.Icons.File, i18n.BlockNewNotes, func() { a.createBlockOfView(NotesViewID) })
			a.addBlockItem(widgets.Icons.List, i18n.BlockNewNotebook, func() { a.createBlockOfView(NotebookViewID) })
			a.addBlockItem(widgets.Icons.Workspace, i18n.BlockKanban, func() { a.createBlockOfView(KanbanView) })
			a.addBlockItem(widgets.Icons.Image, i18n.BlockCanvas, func() { a.createBlockOfView(CanvasView) })
			a.addBlockItem(widgets.Icons.Database, i18n.BlockDatabase, func() { a.createBlockOfView(DatabaseViewName) })
			a.addBlockItem(widgets.Icons.CPU, i18n.BlockSysinfo, func() { a.createBlockOfView("sysinfo") })
			a.addBlockItem(widgets.Icons.List, i18n.BlockProcessviewer, func() { a.createBlockOfView("processviewer") })
			a.addBlockItem(widgets.Icons.Commit, i18n.RailGit, func() { a.toggleGitPane("changes") })
			a.addBlockItem(widgets.Icons.Keyboard, i18n.BlockHelp, func() { a.createBlockOfView("help") })
			a.addBlockItem(widgets.Icons.Sparkle, i18n.BlockTips, func() { a.createBlockOfView("tips") })
			ui.Box().Style(s.Width(s.Fill), s.Height(theme.Hairline), s.Background(theme.BorderSubtle))
			a.addBlockItem(widgets.Icons.Plus, i18n.ChromeNewTab, a.createTab)
		})
	}, ui.Placement{Side: ui.SideBottom, Offset: 4})
}

func (a *App) addBlockItem(icon *ui.SVG, label i18n.Key, action func()) {
	ui.Row().Style(addBlockItemStyle).Role(ui.RoleMenuItem).Label(a.t(label)).OnClick(func() {
		if a.addMenuOpen != nil {
			a.addMenuOpen.Set(false)
		}
		action()
	}).Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(s.Palette.TextMuted))
		ui.Text(a.t(label)).Style(s.FontSize(theme.FontSM), s.SingleLine(true))
	})
}

// ── Command palette ────────────────────────────────────────────────────────

func (a *App) openCommandPalette() {
	if a.cmdPalette == nil {
		return
	}
	a.cmdPalette.Label = a.t(i18n.ChromeCommandPalette)
	a.cmdPalette.Placeholder = a.t(i18n.ChromeCommandPalette)
	a.cmdPalette.Open.Set(true)
}

func (a *App) renderCommandPalette() {
	if a.cmdPalette == nil {
		return
	}
	command.Palette(a.cmdPalette, a.paletteCommands, a.runPaletteCommand)
}

func (a *App) paletteCommands() []command.Item {
	cmd := func(mods ui.Modifiers, key ui.Key) command.Shortcut {
		return ui.KeyShortcut{Mods: mods, Key: key}
	}
	return []command.Item{
		{ID: "tab.new", Title: a.t(i18n.ChromeNewTab), Keywords: "tab new terminal", Shortcut: cmd(ui.Cmd, ui.KeyT)},
		{ID: "tab.close", Title: a.t(i18n.ChromeCloseTab), Keywords: "tab close", Shortcut: cmd(ui.Cmd|ui.Shift, ui.KeyW)},
		{ID: "tab.next", Title: a.t(i18n.MenuNextTab), Keywords: "tab next", Shortcut: cmd(ui.Cmd, ui.KeyTab)},
		{ID: "tab.previous", Title: a.t(i18n.MenuPreviousTab), Keywords: "tab previous", Shortcut: cmd(ui.Cmd|ui.Shift, ui.KeyTab)},
		{ID: "pane.splitDown", Title: a.t(i18n.ChromeSplitDown), Keywords: "pane split horizontal down", Shortcut: cmd(ui.Cmd|ui.Shift, ui.KeyD)},
		{ID: "pane.splitRight", Title: a.t(i18n.ChromeSplitRight), Keywords: "pane split vertical right", Shortcut: cmd(ui.Cmd, ui.KeyD)},
		{ID: "pane.close", Title: a.t(i18n.MenuClosePane), Keywords: "pane close", Shortcut: cmd(ui.Cmd, ui.KeyW)},
		{ID: "view.files", Title: a.t(i18n.RailFiles), Keywords: "files preview tree", Shortcut: cmd(ui.Cmd|ui.Shift, ui.KeyE)},
		{ID: "view.git", Title: a.t(i18n.RailGit), Keywords: "git changes branches"},
		{ID: "view.leftRail", Title: a.t(i18n.LeftRailTitle), Keywords: "left rail conversations sessions resume workspaces"},
		{ID: "view.notes", Title: a.t(i18n.BlockNotes), Keywords: "notes markdown note"},
		{ID: "view.notebook", Title: a.t(i18n.BlockNotebook), Keywords: "notebook cells docs"},
		{ID: "view.kanban", Title: a.t(i18n.BlockKanban), Keywords: "kanban board cards"},
		{ID: "view.canvas", Title: a.t(i18n.BlockCanvas), Keywords: "canvas notes sticky"},
		{ID: "view.database", Title: a.t(i18n.BlockDatabase), Keywords: "database sqlite query"},
		{ID: "view.system", Title: a.t(i18n.BlockSysinfo), Keywords: "system info cpu"},
		{ID: "view.resources", Title: a.t(i18n.BlockProcessviewer), Keywords: "process resource manager"},
		{ID: "view.help", Title: a.t(i18n.MenuUserGuide), Keywords: "help guide", Shortcut: cmd(0, ui.KeyF1)},
		{ID: "view.about", Title: a.t(i18n.MenuAbout), Keywords: "about version"},
		{ID: "remote.ssh", Title: a.t(i18n.RemoteSSHTitle), Keywords: "remote ssh host attach"},
		{ID: "window.settings", Title: a.t(i18n.MenuSettings), Keywords: "settings preferences", Shortcut: cmd(ui.Cmd, ui.KeyComma)},
		{ID: "window.notifications", Title: a.t(i18n.ChromeNotifications), Keywords: "notifications bell sound"},
		{ID: "search.terminal", Title: a.t(i18n.ChromeSearchTerminal), Keywords: "search find terminal output", Shortcut: cmd(ui.Cmd, ui.KeyF)},
		{ID: "terminal.sessions", Title: a.t(i18n.SessionSelectorTitle), Keywords: "sessions jobs durable terminal", Shortcut: cmd(ui.Cmd|ui.Alt, ui.KeyS)},
	}
}

func (a *App) runPaletteCommand(id string) {
	switch id {
	case "tab.new":
		a.createTab()
	case "tab.close":
		a.closeActiveTab()
	case "tab.next":
		a.cycleTab(1)
	case "tab.previous":
		a.cycleTab(-1)
	case "pane.splitDown":
		a.splitFocusedBlock("splitdown")
	case "pane.splitRight":
		a.splitFocusedBlock("splitright")
	case "pane.close":
		a.closeFocusedBlock()
	case "view.files":
		a.openFilesPreview()
	case "view.git":
		a.toggleGitPane("changes")
	case "view.leftRail":
		a.toggleLeftRail()
	case "view.notes":
		a.createBlockOfView(NotesViewID)
	case "view.notebook":
		a.createBlockOfView(NotebookViewID)
	case "view.kanban":
		a.createBlockOfView(KanbanView)
	case "view.canvas":
		a.createBlockOfView(CanvasView)
	case "view.database":
		a.createBlockOfView(DatabaseViewName)
	case "view.system":
		a.createBlockOfView("sysinfo")
	case "view.resources":
		a.createBlockOfView("processviewer")
	case "view.help":
		a.openHelp()
	case "view.about":
		a.openAbout()
	case "remote.ssh":
		a.openRemoteSSHSelector()
	case "window.settings":
		a.openSettings()
	case "window.notifications":
		a.openNotificationSettings()
	case "search.terminal":
		a.openTerminalSearch()
	case "terminal.sessions":
		a.openSessionSelector()
	}
}

// ── Terminal output search ─────────────────────────────────────────────────

func (a *App) openTerminalSearch() {
	if a.termSearchOpen == nil {
		return
	}
	blockID := ""
	if snap := a.currentSnapshot(); snap != nil {
		blockID = a.firstTerminalBlockID(snap)
	}
	if a.termSearchTarget != nil {
		a.termSearchTarget.Set(blockID)
	}
	a.termSearchOpen.Set(true)
	a.updateTerminalSearch()
}

func (a *App) firstTerminalBlockID(snap *wavesrv.Snapshot) string {
	if snap == nil {
		return ""
	}
	if id := focusedActiveBlockID(snap, a.focusedNode.Peek()); a.termBlocks[id] != nil {
		return id
	}
	if snap.Layout != nil {
		for _, leaf := range leafNodes(snap.Layout.RootNode) {
			id := activeBlockIDForLeaf(snap, leaf)
			if a.termBlocks[id] != nil {
				return id
			}
		}
	}
	return ""
}

func (a *App) searchTerminal() *term.Block {
	if a.termSearchTarget == nil {
		return nil
	}
	id := a.termSearchTarget.Peek()
	if id == "" {
		return nil
	}
	return a.termBlocks[id]
}

func (a *App) updateTerminalSearch() {
	tb := a.searchTerminal()
	if tb == nil {
		return
	}
	query := ""
	if a.termSearchQuery != nil {
		query = strings.TrimSpace(a.termSearchQuery.Peek())
	}
	if query == "" {
		tb.Terminal().EndSearch()
	} else {
		tb.Terminal().Search(query)
	}
	if a.termSearchRev != nil {
		a.termSearchRev.Set(a.termSearchRev.Peek() + 1)
	}
}

func (a *App) searchNext() {
	if tb := a.searchTerminal(); tb != nil {
		tb.Terminal().SearchNext()
	}
}

func (a *App) searchPrevious() {
	if tb := a.searchTerminal(); tb != nil {
		tb.Terminal().SearchPrevious()
	}
}

func (a *App) closeTerminalSearch() {
	if tb := a.searchTerminal(); tb != nil {
		tb.Terminal().EndSearch()
	}
	if a.termSearchOpen != nil {
		a.termSearchOpen.Set(false)
	}
}

func (a *App) renderTerminalSearchDialog() {
	if a.termSearchOpen == nil {
		return
	}
	ui.Dialog(a.termSearchOpen, func(panel ui.Element) {
		panel.Style(
			s.Width(520), s.MaxWidth(s.Percent(92)), s.Padding(theme.SpaceMD),
			s.Gap(theme.SpaceSM), s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG), s.Shadow(theme.OverlayShadow),
		).Label(a.t(i18n.ChromeSearchTerminal))
		ui.Text(a.t(i18n.ChromeSearchTerminal)).Style(
			s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
		search := ui.SearchField(a.termSearchQuery)
		search.Placeholder(a.t(i18n.ChromeSearchHint)).
			OnChange(a.updateTerminalSearch).
			OnSubmit(a.searchNext)
		search.Label(a.t(i18n.ChromeSearchTerminal)).AutoFocus()
		ui.Dynamic(func() {
			_ = a.termSearchRev.Get()
			tb := a.searchTerminal()
			if tb == nil {
				ui.Text(a.t(i18n.ChromeNoFocusedTerm)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			st := tb.Terminal().SearchStatus()
			if strings.TrimSpace(st.Text) == "" {
				ui.Text(a.t(i18n.ChromeSearchHint)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			if st.Total == 0 {
				ui.Text(a.t(i18n.ChromeSearchEmpty)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			ui.Text(a.tf(i18n.ChromeSearchCount, st.Selected, st.Total)).Style(
				s.FontSize(theme.FontSM), muted,
			)
		})
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM)).Children(func() {
			ui.Button(a.t(i18n.ChromeSearchPrevious)).OnClick(a.searchPrevious)
			ui.Button(a.t(i18n.ChromeSearchNext)).OnClick(a.searchNext)
			ui.Box().Style(s.Grow(1))
			ui.Button(a.t(i18n.CommonClose)).OnClick(a.closeTerminalSearch)
		})
	})
}
