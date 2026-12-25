// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"regexp"
	"runtime"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var (
	rootStyle = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.Background(s.Palette.Background), s.TextColor(s.Palette.Text))

	chromeBarBaseStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ChromeBarHeight),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Padding(0, theme.SpaceSM), s.NoShrink(true),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	chromeBarSolidStyle = s.Of(chromeBarBaseStyle, s.Background(theme.ToolbarBg))
	chromeDividerStyle  = s.Of(s.Width(theme.Hairline), s.Height(20), s.Background(s.Palette.Border), s.NoShrink(true))
	statusChipStyle     = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS), s.NoShrink(true),
	)
	workspaceButtonStyle = s.Of(
		s.Height(theme.ControlMD), s.MaxWidth(240), s.Padding(0, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Radius(theme.RadiusMD), s.TextColor(s.Palette.Text),
		s.Cursor(s.CursorPointer),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	workspaceNameStyle = s.Of(
		s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
		s.SingleLine(true), s.MaxWidth(170),
	)
	workspaceRenameRowStyle = s.Of(
		s.Height(theme.ControlMD), s.Padding(0, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Background(s.Palette.SurfacePressed),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Palette.Accent),
		s.Radius(theme.RadiusMD),
	)
	workspaceInputStyle = s.Of(
		s.Width(180), s.Height(theme.ControlSM), s.MinHeight(s.Px(0)),
		s.Padding(0, theme.SpaceSM), s.FontSize(theme.FontSM),
		s.Radius(theme.RadiusSM),
	)
	windowControlStyle = s.Of(
		s.Width(36), s.Height(28), s.Radius(theme.RadiusSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	windowCloseStyle = s.Of(
		windowControlStyle,
		s.Hover(s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText)),
		s.Pressed(s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText)),
	)
	macWindowControlStyle = s.Of(
		s.Width(14), s.Height(14), s.Radius(7),
		s.Cursor(s.CursorPointer), s.NoShrink(true),
		s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
	)
	macWindowCloseStyle = s.Of(
		macWindowControlStyle,
		s.Background(s.Palette.Danger),
		s.Hover(s.Background(s.Palette.Danger)),
	)
	macWindowMinimizeStyle = s.Of(
		macWindowControlStyle,
		s.Background(s.Palette.Warning),
		s.Hover(s.Background(s.Palette.Warning)),
	)
	macWindowMaximizeStyle = s.Of(
		macWindowControlStyle,
		s.Background(s.Palette.Success),
		s.Hover(s.Background(s.Palette.Success)),
	)
	tabRowStyle = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS), s.Height(s.Fill),
		s.Grow(1), s.MinWidth(s.Px(0)), s.Overflow(s.ScrollX),
	)
	tabRenameRowStyle = s.Of(
		s.Height(theme.ControlSM), s.Padding(0, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center),
		s.Background(s.Palette.SurfacePressed),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Palette.Accent),
		s.Radius(theme.RadiusMD),
	)
	tabRenameInputStyle = s.Of(
		s.Width(170), s.Height(theme.ControlSM), s.MinHeight(s.Px(0)),
		s.Padding(0, theme.SpaceSM), s.FontSize(theme.FontSM),
		s.Radius(theme.RadiusSM),
	)
	muted = theme.TextMuted

	mainRowStyle = s.Of(
		s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Direction(s.Horizontal), s.Align(s.Stretch),
	)
	mainCanvasStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Height(s.Fill), s.Align(s.Stretch),
	)
	gitDockStyle = s.Of(
		s.Width(s.Px(560)), s.Height(s.Fill), s.MinWidth(s.Px(320)), s.MinHeight(s.Px(0)),
		s.Background(theme.PanelBg), s.Align(s.Stretch), s.NoShrink(true),
		s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
	)
	agentsDockStyle = s.Of(
		s.Width(s.Px(360)), s.MaxWidth(s.Percent(45)), s.Height(s.Fill),
		s.MinWidth(s.Px(280)), s.MinHeight(s.Px(0)),
		s.Background(theme.PanelBg), s.Align(s.Stretch), s.NoShrink(true),
		s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
	)
	agentsDockBodyStyle = s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch),
	)
	agentsDockViewStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	)
	agentsDockMessageStyle = s.Of(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Padding(theme.SpaceXL), s.Direction(s.Vertical),
		s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.SpaceSM),
	)
	dockHeaderStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ToolbarHeight), s.Padding(0, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	rightRailStyle = s.Of(
		s.Width(theme.RightRailWidth), s.Height(s.Fill), s.MinHeight(s.Px(0)),
		s.Direction(s.Vertical), s.Align(s.Center),
		s.Padding(theme.SpaceSM, theme.SpaceTiny), s.Gap(theme.SpaceXS),
		s.Background(theme.ToolbarBg), s.NoShrink(true),
		s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
	)
	bannerStyle = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Background(theme.BgError), s.TextColor(s.Palette.Danger),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(s.Palette.Danger),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
	)
	blockStyle = s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Background(s.Palette.Background), s.Align(s.Stretch), s.Overflow(s.Clip),
	)
	blockContentStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
	)
	paneFocusStyle = s.Of(
		s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Accent),
	)
	errorBodyStyle = s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.Padding(theme.SpaceXL),
		s.Gap(theme.SpaceSM), s.Background(s.Palette.Background),
	)
)

// View is the root MyGo view for the native Terminal window.
func (a *App) View() {
	a.ensureShellState()
	a.Start()
	if a.tabAnims == nil {
		a.tabAnims = widgets.NewTabAnimations()
	}
	if a.paneTabAnims == nil {
		a.paneTabAnims = widgets.NewTabAnimations()
	}
	if a.tabIndicator == nil || !a.tabIndicator.Alive() {
		a.tabIndicator = widgets.NewTabIndicator()
	}
	for _, tab := range a.Tabs.Peek() {
		a.tabAnims.Tab(tab.ID, widgets.TabBig)
	}
	ui.Column().Style(rootStyle).Children(func() {
		a.registerShortcuts()
		a.registerThemeWatch()
		a.registerLocaleWatch()
		a.registerWelcomeLanguageWatch()
		a.registerSidebarModeBridge()
		a.registerDockExclusivity()
		a.registerResourcePanelPruneWatch()
		a.registerTerminalPruneWatch()
		ui.Dynamic(func() {
			_ = a.locale.Get()
			a.renderShellContent()
		})
	})
}

// registerSidebarModeBridge redirects the legacy sidebar-mode helpers still
// used by git_integration.go renderers into the right-side Git dock tabs.
func (a *App) registerSidebarModeBridge() {
	if a.sidebarModeBridge || a.sidebarMode == nil {
		return
	}
	a.sidebarModeBridge = true
	ui.Watch(func() string { return a.sidebarMode.Get() }, func(mode, prev string) {
		if mode == prev {
			return
		}
		switch mode {
		case "worktree":
			if a.gitPaneTab != nil {
				a.gitPaneTab.Set("changes")
			}
			if a.gitPaneOpen != nil {
				a.gitPaneOpen.Set(true)
			}
		case "branches":
			if a.gitPaneTab != nil {
				a.gitPaneTab.Set("branches")
			}
			if a.gitPaneOpen != nil {
				a.gitPaneOpen.Set(true)
			}
		}
	})
}

// registerDockExclusivity closes the Agents dock whenever Git opens, however
// it was opened (rail, palette, checkout or sidebar-mode bridge), so the two
// right docks never divide the canvas between them.
func (a *App) registerDockExclusivity() {
	if a.dockExclusiveBridge || a.gitPaneOpen == nil || a.agentsPaneOpen == nil {
		return
	}
	a.dockExclusiveBridge = true
	ui.Watch(func() bool { return a.gitPaneOpen.Get() }, func(open, prev bool) {
		if open && !prev && a.agentsPaneOpen.Peek() {
			a.agentsPaneOpen.Set(false)
		}
	})
}

func (a *App) renderShellContent() {
	ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.MinHeight(s.Px(0)),
		s.Direction(s.Vertical), s.Align(s.Stretch),
	).Children(func() {
		a.renderTopChrome()
		ui.Show(func() bool { return a.Error.Get() != "" }, func() {
			ui.Row().Style(bannerStyle).Children(func() {
				ui.Icon(widgets.Icons.Warning).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
				ui.Text(func() string { return a.Error.Get() }).Style(s.Grow(1), s.SingleLine(true))
				ui.Button(a.t(i18n.CommonRetry)).OnClick(a.RefreshAsync)
				ui.Button(a.t(i18n.CommonDismiss)).OnClick(func() { a.Error.Set("") })
			})
		})
		ui.Row().Style(mainRowStyle).Children(func() {
			ui.Column().Style(mainCanvasStyle).Children(func() {
				ui.Dynamic(a.renderMain)
			})
			ui.Show(a.agentsPaneOpen, func() {
				ui.Column().Style(agentsDockStyle).Children(func() {
					a.renderAgentsDock()
				})
			})
			ui.Show(a.gitPaneOpen, func() {
				ui.Column().Style(gitDockStyle).Children(func() {
					a.renderGitDock()
				})
			})
			a.renderRightRail()
		})
		a.renderHelpDialog()
		a.renderAboutDialog()
		a.renderSettingsDialog()
		a.renderRemoteSSHDialog()
		a.renderKillProcessDialog()
		a.renderWelcomeDialog()
		a.renderTerminalSearchDialog()
		a.renderSessionSelector()
		a.renderCommandPalette()
	})
}

func (a *App) renderTopChrome() {
	ui.Row().Style(chromeBarSolidStyle).DragWindow().Role(ui.RoleToolbar).Label(a.t(i18n.AppName)).Children(func() {
		a.renderWorkspaceSwitcher()
		ui.Box().Style(chromeDividerStyle)
		ui.Dynamic(func() {
			st := a.Status.Get()
			if st == "" {
				return
			}
			ui.Row().Style(statusChipStyle).Children(func() {
				widgets.StatusDot(theme.ToneMuted)
				ui.Text(st).Style(
					s.FontSize(theme.FontXS), muted,
					s.SingleLine(true), s.MaxWidth(150),
				)
			})
		})
		a.renderTabs()
		a.renderAddBlockButton()
		a.renderChromeActions()
		if runtime.GOOS != "darwin" {
			a.renderWindowControls()
		}
	})
}

func (a *App) renderWorkspaceSwitcher() {
	ui.Dynamic(func() {
		_ = a.Snapshot.Get()
		_ = a.Workspaces.Get()
		currentID := a.currentWorkspaceID()
		if currentID != "" && a.renamingWorkspaceID.Get() == currentID {
			a.renderWorkspaceRenameRow()
			return
		}
		name := a.currentWorkspaceName()
		if strings.TrimSpace(name) == "" {
			name = a.t(i18n.WorkspaceFallbackName)
		}
		label := a.tf(i18n.WorkspaceMenuLabelFormat, name)
		btn := ui.ButtonBase().Style(workspaceButtonStyle).Label(label).Tooltip(label)
		btn = btn.PopoverMenuButton(a.workspaceMenu)
		btn = btn.PopoverMenu(a.workspaceMenu)
		btn.Children(func() {
			ui.Icon(widgets.Icons.Workspace).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(s.Palette.Accent),
			)
			ui.Text(name).Style(workspaceNameStyle)
			ui.Icon(widgets.Icons.ChevronDown).Style(
				s.Width(theme.IconXS), s.Height(theme.IconXS), muted,
			)
		})
	})
}

func (a *App) renderWorkspaceRenameRow() {
	ui.Row().Style(workspaceRenameRowStyle).Children(func() {
		ui.Icon(widgets.Icons.Workspace).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(s.Palette.Accent),
		)
		ui.TextInput(a.workspaceRenameDraft).
			OnSubmit(a.commitWorkspaceRename).
			OnTextKey(func(k ui.TextKey) bool {
				if k.Key == ui.KeyEscape && k.Mods == 0 {
					a.cancelRenameWorkspace()
					return true
				}
				return false
			}).
			Label(a.t(i18n.ChromeRenameWorkspace)).
			AutoFocus().
			OnFocusLeave(a.commitWorkspaceRename).
			Style(workspaceInputStyle)
	})
}

// workspaceMenu is the shared top-left workspace menu (click) and context
// menu (right-click). It lists all saved workspaces for opening/switching and
// the save/create/rename/delete operations backed by wavesrv.
func (a *App) workspaceMenu(m *ui.Menu) {
	widgets.StyleMenu(m)
	currentID := a.currentWorkspaceID()
	workspaces := a.Workspaces.Peek()
	snap := a.currentSnapshot()
	saved := snap != nil && snap.Workspace != nil && strings.TrimSpace(snap.Workspace.Name) != ""
	switchLabel := a.t(i18n.WorkspaceSwitch)
	if !saved {
		switchLabel = a.t(i18n.WorkspaceOpen)
	}
	m.Submenu(switchLabel, func(sub *ui.Menu) {
		if len(workspaces) == 0 {
			sub.Item(a.t(i18n.ChromeNoWorkspaces)).Disabled(true)
			return
		}
		for _, ws := range workspaces {
			ws := ws
			item := sub.Item(a.displayWorkspaceName(ws.Name)).Icon(widgets.MenuIconFor(widgets.Icons.Workspace))
			if ws.ID == currentID {
				item.Checked(true)
			}
			item.OnClick(func() { a.switchWorkspace(ws.ID) })
		}
	})
	m.Separator()
	if !saved && currentID != "" {
		m.Item(a.t(i18n.WorkspaceSave)).Icon(widgets.MenuIconFor(widgets.Icons.File)).OnClick(func() { a.saveWorkspace(currentID) })
	}
	m.Item(a.t(i18n.ChromeNewWorkspace)).Icon(widgets.MenuIconFor(widgets.Icons.Plus)).Shortcut(ui.Cmd|ui.Shift, ui.KeyN).OnClick(a.createWorkspace)
	m.Item(a.t(i18n.ChromeRenameWorkspace)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).Disabled(currentID == "").OnClick(func() {
		a.beginRenameWorkspace(currentID)
	})
	m.Item(a.t(i18n.ChromeDeleteWorkspace)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Danger().
		Disabled(currentID == "" || len(workspaces) <= 1).
		OnClick(func() { a.deleteWorkspace(currentID) })
	m.Separator()
	m.Item(a.t(i18n.ChromeNewTab)).Icon(widgets.MenuIconFor(widgets.Icons.Plus)).Shortcut(ui.Cmd, ui.KeyT).OnClick(a.createTab)
	m.Item(a.t(i18n.MenuSettings)).Icon(widgets.MenuIconFor(widgets.Icons.Settings)).Shortcut(ui.Cmd, ui.KeyComma).OnClick(a.openSettings)
	m.Separator()
	m.Item(a.t(i18n.MenuUserGuide)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).Shortcut(0, ui.KeyF1).OnClick(a.openHelp)
	m.Item(a.t(i18n.MenuAbout)).Icon(widgets.MenuIconFor(widgets.Icons.Info)).OnClick(a.openAbout)
}

func (a *App) renderTabs() {
	ui.Dynamic(func() {
		tabs := a.Tabs.Get()
		snap := a.Snapshot.Get()
		renamingID := a.renamingTabID.Get()
		activeTab := ""
		if snap != nil {
			activeTab = snap.TabID
		}
		row := ui.Row().Style(tabRowStyle).Role(ui.RoleTabList).Label(a.t(i18n.ChromeTabs))
		tabEls := make([]ui.Element, 0, len(tabs))
		activeIndex := -1
		row.Children(func() {
			for _, tab := range tabs {
				tab := tab
				if renamingID == tab.ID {
					ui.Row().Style(tabRenameRowStyle).Children(func() {
						ui.Icon(widgets.Icons.Terminal).Style(
							s.Width(theme.IconSM), s.Height(theme.IconSM),
							s.TextColor(s.Palette.Accent),
						)
						ui.TextInput(a.tabRenameDraft).
							OnSubmit(a.commitRenameTab).
							OnTextKey(func(k ui.TextKey) bool {
								if k.Key == ui.KeyEscape && k.Mods == 0 {
									a.cancelRenameTab()
									return true
								}
								return false
							}).
							Label(a.t(i18n.ChromeRenameTab)).
							AutoFocus().
							OnFocusLeave(a.commitRenameTab).
							Style(tabRenameInputStyle)
					})
					continue
				}
				var tabEl ui.Element
				label := a.displayTabName(tab, snap)
				resourceState := a.resourceTabPanel(tab, label)
				a.watchResourcePanel(resourceState)
				var anim *widgets.TabAnimation
				if a.tabAnims != nil {
					anim = a.tabAnims.Tab(tab.ID, widgets.TabBig)
				}
				tabEl = widgets.TabFrom(widgets.TabSpec{
					Active:     tab.ID == activeTab,
					Label:      ellipsizeTabLabel(label),
					Icon:       widgets.Icons.Terminal,
					Variant:    widgets.TabBig,
					Animation:  anim,
					CloseLabel: a.t(i18n.CommonClose),
					OnClose:    func() { a.closeTab(tab.ID) },
					OnClick:    func() { a.setActiveTab(tab.ID) },
					OnRename:   func() { a.beginRenameTab(tab.ID) },
					DragValue:  tabDragID(tab.ID),
					OnDragMissed: func(at ui.Point) {
						a.dragMissedBigTab(tab.ID, at)
					},
					OnDrop: func(v any, at ui.Point) {
						src, ok := v.(tabDragID)
						if !ok {
							return
						}
						bounds := tabEl.Bounds()
						before := at.X < bounds.X+bounds.W/2
						a.moveTab(string(src), tab.ID, before)
					},
					Menu: func(m *ui.Menu) {
						widgets.StyleMenu(m)
						m.Item(a.t(i18n.ChromeMoveTabToNewWindow)).Icon(widgets.MenuIconFor(widgets.Icons.Move)).OnClick(func() { a.detachTabFromMenu(tab.ID) })
						m.Separator()
						m.Item(a.t(i18n.ChromeRenameTab)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).Shortcut(0, ui.KeyF2).OnClick(func() { a.beginRenameTab(tab.ID) })
						m.Item(a.t(i18n.ChromeCloseTab)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Shortcut(ui.Cmd|ui.Shift, ui.KeyW).OnClick(func() { a.closeTab(tab.ID) })
						m.Item(a.t(i18n.ChromeCloseOtherTabs)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Disabled(len(a.Tabs.Peek()) <= 1).OnClick(func() { a.closeOtherTabs(tab.ID) })
						m.Separator()
						m.Item(a.t(i18n.ChromeNewTab)).Icon(widgets.MenuIconFor(widgets.Icons.Plus)).Shortcut(ui.Cmd, ui.KeyT).OnClick(a.createTab)
					},
					MenuPopover: true,
				})
				tabEl = tabEl.OnHover(func(in bool) {
					if anim != nil {
						anim.SetHovered(in)
					}
					a.resourcePanelHover(resourceState, in)
				})
				ui.Popover(tabEl, resourceState.open, func(panel ui.Element) {
					a.renderResourcePanel(panel, resourceState)
				}, ui.Placement{Side: ui.SideBottom, Offset: 6})
				if tab.ID == activeTab {
					activeIndex = len(tabEls)
				}
				tabEls = append(tabEls, tabEl)
				_ = tabEl
			}
		})
		if a.tabIndicator != nil {
			row = a.tabIndicator.Show(row, tabEls, activeIndex)
		}
		if a.tabAnims != nil {
			keys := make([]string, 0, len(tabs))
			for _, tab := range tabs {
				keys = append(keys, tab.ID)
			}
			a.tabAnims.Retain(keys)
		}
	})
}

func (a *App) displayWorkspaceName(name string) string {
	if strings.TrimSpace(name) == "Starter workspace" {
		return a.t(i18n.WorkspaceStarterName)
	}
	return name
}

func (a *App) currentWorkspaceName() string {
	snap := a.currentSnapshot()
	if snap == nil {
		return ""
	}
	for _, ws := range a.Workspaces.Peek() {
		if ws.ID == snap.WorkspaceID && strings.TrimSpace(ws.Name) != "" {
			return a.displayWorkspaceName(ws.Name)
		}
	}
	if snap.Workspace != nil && strings.TrimSpace(snap.Workspace.Name) != "" {
		return a.displayWorkspaceName(snap.Workspace.Name)
	}
	return ""
}

func (a *App) renderWindowControls() {
	if runtime.GOOS == "darwin" {
		a.renderMacWindowControls()
		return
	}
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
	).Children(func() {
		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeMinimizeWindow)).Tooltip(a.t(i18n.ChromeMinimizeWindow)).
			OnClick(a.minimizeWindow).Style(windowControlStyle).
			Children(func() {
				ui.Icon(widgets.Icons.Minimize).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
			})

		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeMaximizeWindow)).Tooltip(a.t(i18n.ChromeMaximizeWindow)).
			OnClick(a.toggleMaximizeWindow).MaximizeButton().Style(windowControlStyle).
			Children(func() {
				ui.Dynamic(func() {
					icon := widgets.Icons.Maximize
					if a.maximized != nil && a.maximized.Get() {
						icon = widgets.Icons.Restore
					}
					ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
				})
			})

		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeCloseWindow)).Tooltip(a.t(i18n.ChromeCloseWindow)).
			OnClick(a.closeWindow).Style(windowCloseStyle).
			Children(func() {
				ui.Icon(widgets.Icons.Close).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
			})
	})
}

// renderMacWindowControls draws the traffic-light cluster on the left, where
// macOS users expect it. Order and colors follow AppKit: close, minimize,
// zoom.
func (a *App) renderMacWindowControls() {
	ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8),
		s.Padding(0, theme.SpaceXS, 0, theme.SpaceSM),
	).Children(func() {
		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeCloseWindow)).Tooltip(a.t(i18n.ChromeCloseWindow)).
			OnClick(a.closeWindow).Style(macWindowCloseStyle)
		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeMinimizeWindow)).Tooltip(a.t(i18n.ChromeMinimizeWindow)).
			OnClick(a.minimizeWindow).Style(macWindowMinimizeStyle)
		ui.ButtonBase().Role(ui.RoleButton).
			Label(a.t(i18n.ChromeMaximizeWindow)).Tooltip(a.t(i18n.ChromeMaximizeWindow)).
			OnClick(a.toggleMaximizeWindow).MaximizeButton().Style(macWindowMaximizeStyle)
	})
}

// renderGitDock fills the right-side Git dock with the existing
// git_integration renderers: worktree/changes, branches, history and diff.
func (a *App) renderGitDock() {
	ui.Dynamic(func() {
		_ = a.locale.Get()
		a.ensureGitForWorkspace()
		st := a.gitStatus.Get()
		tab := a.gitPaneTab.Get()
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Align(s.Stretch),
		).Children(func() {
			ui.Row().Style(dockHeaderStyle).Children(func() {
				ui.Icon(widgets.Icons.Commit).Style(
					s.Width(theme.IconSM), s.Height(theme.IconSM),
					s.TextColor(s.Palette.Accent),
				)
				ui.Text(a.t(i18n.GitDockTitle)).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				widgets.Tab(tab == "changes", a.t(i18n.GitChangesTab), nil, nil, func() { a.gitPaneTab.Set("changes") })
				widgets.Tab(tab == "branches", a.t(i18n.GitBranchesTab), nil, nil, func() { a.gitPaneTab.Set("branches") })
				widgets.Tab(tab == "history", a.t(i18n.GitHistoryTab), nil, nil, func() { a.gitPaneTab.Set("history") })
				widgets.Tab(tab == "diff", a.t(i18n.GitDiffTab), nil, nil, func() { a.gitPaneTab.Set("diff") })
				ui.Box().Style(s.Grow(1))
				widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.GitRefresh), a.refreshGit)
				widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() { a.gitPaneOpen.Set(false) })
			})
			if msg := a.gitError.Get(); msg != "" {
				ui.Text(msg).Style(
					s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS),
					s.TextColor(s.Palette.Danger), s.Wrap(true),
				)
			}
			ui.Column().Style(
				s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				s.Align(s.Stretch),
			).Children(func() {
				switch tab {
				case "changes":
					a.renderWorktreeSidebar()
				case "branches":
					a.renderBranchesSidebar()
				case "diff":
					a.renderGitDiff(st)
				default:
					a.renderGitHistory(st)
				}
			})
		})
	})
}

// renderAgentsDock fills the right-side Agents dock with the registered
// serve's resume page, or one localized discovery state. The page is a real
// top-level WebView: the pages host's CSP forbids framing, so the dock hosts
// the page directly and row clicks stay on the full resume page.
func (a *App) renderAgentsDock() {
	ui.Dynamic(func() {
		_ = a.locale.Get()
		r := a.agentsRail
		if r == nil {
			return
		}
		problem := r.problem.Get()
		pageURL := r.pageURL.Get()
		loading := r.loading.Get()
		view := r.view
		ui.Column().Style(agentsDockBodyStyle).Children(func() {
			ui.Row().Style(dockHeaderStyle).Children(func() {
				ui.Icon(widgets.Icons.Users).Style(
					s.Width(theme.IconSM), s.Height(theme.IconSM),
					s.TextColor(s.Palette.Accent),
				)
				ui.Text(a.t(i18n.RailAgents)).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Box().Style(s.Grow(1))
				widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.AgentsRailRefresh), a.loadAgentsRail)
				widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() { a.agentsPaneOpen.Set(false) })
			})
			switch {
			case problem != "":
				a.renderAgentsRailMessage(problem, true, pageURL != "")
			case pageURL == "" && loading:
				a.renderAgentsRailMessage(i18n.AgentsRailLoading, false, false)
			case pageURL == "":
				a.renderAgentsRailMessage(i18n.AgentsRailStartServe, true, false)
			case view == nil:
				a.renderAgentsRailMessage("", false, true)
			default:
				ui.Box().Style(agentsDockViewStyle).Children(func() {
					ui.WebView(view).Style(agentsDockViewStyle)
				})
			}
		})
	})
}

// renderAgentsRailMessage is a centered dock state. message is empty for the
// open-in-browser fallback, which has no native view to show.
func (a *App) renderAgentsRailMessage(message i18n.Key, retry, openInBrowser bool) {
	ui.Column().Style(agentsDockMessageStyle).Children(func() {
		if message != "" {
			ui.Icon(widgets.Icons.Users).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(a.t(message)).Style(
				s.FontSize(theme.FontSM), s.TextColor(s.Palette.TextMuted),
				s.TextAlign(s.Center), s.Wrap(true),
			)
		}
		if retry || openInBrowser {
			ui.Row().Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				if retry {
					ui.Button(a.t(i18n.CommonRetry)).OnClick(a.loadAgentsRail)
				}
				if openInBrowser {
					ui.Button(a.t(i18n.AgentsRailOpenInBrowser)).OnClick(a.openAgentsRailInBrowser)
				}
			})
		}
	})
}

// renderRightRail is the permanent 48px right widget rail, Wave-style:
// terminal, files, web, system info, resource manager, Git and bottom
// settings.
func (a *App) renderRightRail() {
	ui.Column().Style(rightRailStyle).Role(ui.RoleNavigation).Label(a.t(i18n.RailLabel)).Children(func() {
		ui.Dynamic(func() {
			_ = a.Snapshot.Get()
			_ = a.focusedNode.Get()
			gitOpen := a.gitPaneOpen.Get()
			settingsOpen := a.settingsDialogOpen.Get()
			view, meta := a.focusedBlockViewMeta()
			followCwd := false
			if meta != nil {
				followCwd, _ = meta["files:followcwd"].(bool)
			}
			widgets.RailButton(widgets.Icons.Terminal, a.t(i18n.RailTerminal), a.t(i18n.BlockNewTerminal), view == "term", func() {
				a.createBlockOfView("term")
			})
			widgets.RailButton(widgets.Icons.Folder, a.t(i18n.RailFiles), a.t(i18n.RailFiles), view == "preview" && followCwd, a.openFilesPreview)
			widgets.RailButton(widgets.Icons.Globe, a.t(i18n.RailWeb), a.t(i18n.RailWeb), view == "web", func() {
				a.createBlockOfView("web")
			})
			widgets.RailButton(widgets.Icons.CPU, a.t(i18n.RailSystem), a.t(i18n.BlockSysinfo),
				view == "sysinfo" || view == "cpuplot" || view == "performance", func() {
					a.createBlockOfView("sysinfo")
				})
			widgets.RailButton(widgets.Icons.List, a.t(i18n.RailResources), a.t(i18n.BlockProcessviewer),
				view == "processviewer", func() {
					a.createBlockOfView("processviewer")
				})
			widgets.RailButton(widgets.Icons.Users, a.t(i18n.RailAgents), a.t(i18n.RailAgents),
				a.agentsPaneOpen.Get(), a.toggleAgentsRail)
			widgets.RailButton(widgets.Icons.Commit, a.t(i18n.RailGit), a.t(i18n.RailGit), gitOpen, func() {
				a.toggleGitPane("changes")
			})
			ui.Box().Style(s.Grow(1))
			widgets.RailButton(widgets.Icons.Settings, a.t(i18n.RailSettings), a.t(i18n.ChromeOpenSettings), settingsOpen, a.openSettings)
		})
	})
}

func (a *App) focusedBlockViewMeta() (string, map[string]any) {
	snap := a.currentSnapshot()
	if snap == nil {
		return "", nil
	}
	id := focusedActiveBlockID(snap, a.focusedNode.Peek())
	if block := snap.Blocks[id]; block != nil {
		view, _ := block.Meta["view"].(string)
		return view, block.Meta
	}
	return "", nil
}

var genericTabNameRE = regexp.MustCompile(`^T(\d+)$`)

// maxTabLabelRunes caps a painted tab label so one long name cannot crowd the
// strip; the rename editor, tab menu and resource panel keep the full name.
const maxTabLabelRunes = 28

// ellipsizeTabLabel ends an over-long tab label with `…`, at a rune boundary.
func ellipsizeTabLabel(label string) string {
	runes := []rune(label)
	if len(runes) <= maxTabLabelRunes {
		return label
	}
	return strings.TrimRight(string(runes[:maxTabLabelRunes-1]), " ") + "…"
}

// displayTabName keeps user tab names, while giving the backend's generic
// "T1"/"T2" placeholders a human label based on the active block kind.
func (a *App) displayTabName(tab TabEntry, snap *wavesrv.Snapshot) string {
	name := strings.TrimSpace(tab.Name)
	match := genericTabNameRE.FindStringSubmatch(name)
	if match == nil {
		return tab.Name
	}
	if snap != nil && tab.ID == snap.TabID {
		if label := a.focusedBlockLabel(snap); label != "" {
			return label
		}
	}
	label := a.t(i18n.BlockTerminal)
	if len(match) == 2 && match[1] != "1" {
		return label + " " + match[1]
	}
	return label
}

func (a *App) focusedBlockLabel(snap *wavesrv.Snapshot) string {
	if snap == nil || snap.Layout == nil {
		return ""
	}
	var node *wavesrv.LayoutNode
	if snap.Layout.FocusedNodeID != "" {
		node = findLayoutNode(snap.Layout.RootNode, snap.Layout.FocusedNodeID)
	}
	if node == nil {
		node = firstLayoutLeaf(snap.Layout.RootNode)
	}
	if node == nil || node.Data == nil {
		return ""
	}
	block := snap.Blocks[node.Data.BlockID]
	if block == nil {
		return ""
	}
	view, _ := block.Meta["view"].(string)
	if view == "pane" {
		active, _ := block.Meta["pane:active"].(string)
		if active == "" && len(block.SubBlockIDs) > 0 {
			active = block.SubBlockIDs[0]
		}
		if child := snap.Blocks[active]; child != nil {
			view, _ = child.Meta["view"].(string)
		}
	}
	switch view {
	case "term":
		return a.t(i18n.BlockTerminal)
	case "sysinfo", "cpuplot", "performance":
		return a.t(i18n.BlockSysinfo)
	case "web":
		return a.t(i18n.BlockBrowser)
	case "preview":
		return a.t(i18n.BlockPreview)
	case "settings", "waveconfig":
		return a.t(i18n.BlockSettings)
	case "help":
		return a.t(i18n.BlockHelp)
	case "processviewer":
		return a.t(i18n.BlockProcessviewer)
	}
	return ""
}

func findLayoutNode(node *wavesrv.LayoutNode, id string) *wavesrv.LayoutNode {
	if node == nil {
		return nil
	}
	if node.ID == id {
		return node
	}
	for _, child := range node.Children {
		if found := findLayoutNode(child, id); found != nil {
			return found
		}
	}
	return nil
}

func firstLayoutLeaf(node *wavesrv.LayoutNode) *wavesrv.LayoutNode {
	if node == nil {
		return nil
	}
	if len(node.Children) == 0 && node.Data != nil {
		return node
	}
	for _, child := range node.Children {
		if found := firstLayoutLeaf(child); found != nil {
			return found
		}
	}
	return nil
}

func (a *App) renderMain() {
	a.Start()
	if a.termRev != nil {
		_ = a.termRev.Get()
	}
	snap := a.Snapshot.Get()
	if snap == nil {
		widgets.EmptyState(a.t(i18n.AppName), a.t(i18n.StatusLoading))
		return
	}
	if snap.Layout == nil || snap.Layout.RootNode == nil {
		a.renderStartSurface(a.t(i18n.ChromeEmptyWorkspace), a.t(i18n.ChromeEmptyWorkspaceTip))
		return
	}
	node := snap.Layout.RootNode
	if magnified := snap.Layout.MagnifiedNodeID; magnified != "" {
		if target := findLayoutNodeByID(node, magnified); target != nil {
			node = target
		}
	}
	a.renderNode(snap, node)
}

func (a *App) renderNode(snap *wavesrv.Snapshot, node *wavesrv.LayoutNode) {
	if node == nil {
		return
	}
	if len(node.Children) == 0 {
		leafID := ""
		if node.Data != nil {
			leafID = node.Data.BlockID
		}
		a.renderLeaf(snap, leafID)
		return
	}
	if len(node.Children) == 1 {
		a.renderNode(snap, node.Children[0])
		return
	}
	a.renderSplitNode(snap, node)
}

func (a *App) renderSplitNode(snap *wavesrv.Snapshot, node *wavesrv.LayoutNode) {
	vertical := node.FlexDirection == "column" || node.FlexDirection == "vertical"
	var build func(idx int) func()
	build = func(idx int) func() {
		child := node.Children[idx]
		if idx == len(node.Children)-1 {
			return func() { a.renderPanedChild(snap, child) }
		}
		sig := a.splitSignal(node, idx)
		first := func() { a.renderPanedChild(snap, child) }
		rest := build(idx + 1)
		return func() {
			ui.Effect(func() {
				a.applySplitPercent(snap, node.ID, idx, sig.Get())
			})
			var split *ui.SplitElement
			if vertical {
				split = ui.SplitVerticalPercent(sig, first, rest)
			} else {
				split = ui.SplitPercent(sig, first, rest)
			}
			split.Gap(theme.SpaceTiny).
				Limits(ui.SplitLimits{FirstMin: theme.SplitMinPane, SecondMin: theme.SplitMinPane}).
				Reset(splitResetPercent(node, idx)).
				Style(s.Width(s.Fill), s.Height(s.Fill))
		}
	}
	ui.Box().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Background(s.Palette.Border),
	).Children(func() {
		build(0)()
	})
}

func (a *App) renderPanedChild(snap *wavesrv.Snapshot, node *wavesrv.LayoutNode) {
	base := s.Of(
		s.Width(s.Fill), s.Height(s.Fill),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Overflow(s.Clip),
	)
	style := s.Of(base, s.Dynamic(func() s.Attr {
		if node != nil && len(node.Children) == 0 && a.paneFocused(snap, node.ID) {
			return paneFocusStyle
		}
		return s.Attr{}
	}))
	box := ui.Box().Style(style)
	if node != nil && len(node.Children) == 0 && node.ID != "" {
		nodeID := node.ID
		box = box.OnPressInside(func() { a.focusPane(nodeID) })
		box = box.PopoverMenu(func(m *ui.Menu) {
			widgets.StyleMenu(m)
			a.focusPane(nodeID)
			m.Item(a.t(i18n.ChromeSplitUp)).Icon(widgets.MenuIconFor(widgets.Icons.SplitUp)).OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitup") })
			m.Item(a.t(i18n.ChromeSplitDown)).Icon(widgets.MenuIconFor(widgets.Icons.SplitDown)).Shortcut(ui.Cmd|ui.Shift, ui.KeyD).OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitdown") })
			m.Item(a.t(i18n.ChromeSplitLeft)).Icon(widgets.MenuIconFor(widgets.Icons.SplitLeft)).OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitleft") })
			m.Item(a.t(i18n.ChromeSplitRight)).Icon(widgets.MenuIconFor(widgets.Icons.SplitRight)).Shortcut(ui.Cmd, ui.KeyD).OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitright") })
			magnifyLabel := a.t(i18n.MenuMagnifyPane)
			magnifyIcon := widgets.Icons.Expand
			if snap := a.currentSnapshot(); snap != nil && snap.Layout != nil && snap.Layout.MagnifiedNodeID == nodeID {
				magnifyLabel = a.t(i18n.ChromeUnmagnifyPane)
				magnifyIcon = widgets.Icons.Restore
			}
			m.Item(magnifyLabel).Icon(widgets.MenuIconFor(magnifyIcon)).Shortcut(ui.Cmd, ui.KeyM).OnClick(func() { a.focusPane(nodeID); a.magnifyToggle() })
			m.Separator()
			m.Item(a.t(i18n.MenuClosePane)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Shortcut(ui.Cmd, ui.KeyW).OnClick(func() { a.focusPane(nodeID); a.closeFocusedBlock() })
		})
	}
	box.Children(func() {
		a.renderNode(snap, node)
	})
}

func (a *App) renderLeaf(snap *wavesrv.Snapshot, leafID string) {
	leaf := snap.Blocks[leafID]
	if leaf == nil {
		widgets.EmptyState(a.t(i18n.ChromeMissingBlock), a.t(i18n.ChromeMissingBlockTip))
		return
	}
	view, _ := leaf.Meta["view"].(string)
	if view == "pane" {
		a.renderPane(snap, leaf)
		return
	}
	a.renderBlock(snap, leaf)
}

func (a *App) renderPane(snap *wavesrv.Snapshot, pane *wavesrv.Block) {
	active := wavesrv.ActiveBlockInPane(pane)
	ui.Column().Style(blockStyle).Children(func() {
		if len(pane.SubBlockIDs) > 1 {
			var strip ui.Element
			paneTabEls := make([]ui.Element, 0, len(pane.SubBlockIDs))
			activeIndex := -1
			strip = widgets.CompactTabStrip(a.t(i18n.ChromePaneTabs), func() {
				for _, childID := range pane.SubBlockIDs {
					childID := childID
					title := a.blockTitleText(snap, childID)
					resourceState := a.resourcePaneTabPanel(snap, pane, childID, title)
					a.watchResourcePanel(resourceState)
					var anim *widgets.TabAnimation
					if a.paneTabAnims != nil {
						anim = a.paneTabAnims.Tab(pane.OID+"/"+childID, widgets.TabSmall)
					}
					var paneTabEl ui.Element
					paneTabEl = widgets.TabFrom(widgets.TabSpec{
						Active:     active == childID,
						Label:      title,
						Variant:    widgets.TabSmall,
						Animation:  anim,
						CloseLabel: a.t(i18n.CommonClose),
						OnClick:    func() { a.setPaneActive(pane.OID, childID) },
						OnClose:    func() { a.closePaneChild(pane.OID, childID) },
						DragValue:  paneTabDragID{PaneID: pane.OID, ChildID: childID},
						OnDragMissed: func(at ui.Point) {
							a.dragMissedSmallTab(pane.OID, childID, at)
						},
						Menu: func(m *ui.Menu) {
							widgets.StyleMenu(m)
							m.Item(a.t(i18n.ChromeMovePaneTabToNewWindow)).Icon(widgets.MenuIconFor(widgets.Icons.Move)).OnClick(func() {
								a.detachPaneChildFromMenu(pane.OID, childID)
							})
							m.Separator()
							m.Item(a.t(i18n.ChromeCloseTab)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Shortcut(ui.Cmd, ui.KeyW).OnClick(func() { a.closeBlockByID(childID) })
						},
						MenuPopover: true,
					})
					paneTabEl = paneTabEl.OnHover(func(in bool) {
						if anim != nil {
							anim.SetHovered(in)
						}
						a.resourcePanelHover(resourceState, in)
					})
					ui.Popover(paneTabEl, resourceState.open, func(panel ui.Element) {
						a.renderResourcePanel(panel, resourceState)
					}, ui.Placement{Side: ui.SideBottom, Offset: 4})
					if active == childID {
						activeIndex = len(paneTabEls)
					}
					paneTabEls = append(paneTabEls, paneTabEl)
					_ = paneTabEl
				}
				widgets.CompactIconButton(widgets.Icons.Plus, a.t(i18n.ChromeNewPaneTab), func() { a.addPaneBlock(pane.OID) })
			})
			if a.paneTabIndicators == nil {
				a.paneTabIndicators = make(map[string]*widgets.TabIndicator)
			}
			indicator := a.paneTabIndicators[pane.OID]
			if indicator == nil || !indicator.Alive() {
				indicator = widgets.NewTabIndicator()
				a.paneTabIndicators[pane.OID] = indicator
			}
			strip = indicator.Show(strip, paneTabEls, activeIndex)
		}
		ui.Column().Style(blockContentStyle).Children(func() {
			child := snap.Blocks[active]
			if child == nil {
				widgets.EmptyState(a.t(i18n.ChromeEmptyPane), a.t(i18n.ChromeEmptyPaneTip))
				return
			}
			a.renderBlock(snap, child)
		})
	})
}

// renderBlock renders the block's content directly. The window tab bar and
// pane tab strip own navigation chrome; a leaf block does not repeat its kind
// or title in a generic header.
func (a *App) renderBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	view, _ := block.Meta["view"].(string)
	switch view {
	case "term":
		a.renderTerminalBlock(snap, block)
	case "tsp":
		a.renderTSPPageBlock(snap, block)
	case "web":
		a.renderBrowserBlock(snap, block)
	case "preview":
		a.renderPreviewBlock(snap, block)
	case "waveconfig":
		a.renderSettingsBlock(snap, block)
	case "sysinfo", "cpuplot", "processviewer", "performance":
		a.renderPerformanceBlock(snap, block)
	case "help":
		a.renderHelpBlock(snap, block)
	case "tips":
		a.renderTipsBlock(snap, block)
	case NotesViewID:
		a.renderNotesBlock(snap, block)
	case NotebookViewID:
		a.renderNotebookBlock(snap, block)
	case KanbanView:
		a.RenderKanbanBlock(snap, block)
	case CanvasView:
		a.RenderCanvasBlock(snap, block)
	case DatabaseViewName:
		a.RenderDatabaseBlock(snap, block)
	default:
		a.renderGenericBlock(snap, block, view)
	}
}

func (a *App) renderGenericBlock(snap *wavesrv.Snapshot, block *wavesrv.Block, view string) {
	title := a.blockTitleText(snap, block.OID)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.ChromeUnavailableView)
	}
	ui.Column().Style(errorBodyStyle).Children(func() {
		ui.Text(title).Style(
			s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
			s.TextAlign(s.Center), s.Wrap(true),
		)
		ui.Text(a.t(i18n.ChromeUnavailableHint)).Style(
			s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center), s.Wrap(true),
		)
		if meta := block.Meta; meta != nil {
			if url, ok := meta["url"].(string); ok && strings.TrimSpace(url) != "" {
				ui.Text(url).Selectable().Style(s.FontSize(theme.FontXS), muted, s.TextAlign(s.Center))
			}
			if path, ok := meta["file"].(string); ok && strings.TrimSpace(path) != "" {
				ui.Text(path).Selectable().Style(s.FontSize(theme.FontXS), muted, s.TextAlign(s.Center))
			}
		}
	})
}

func (a *App) blockTitleText(snap *wavesrv.Snapshot, id string) string {
	if snap != nil {
		if b := snap.Blocks[id]; b != nil {
			for _, key := range []string{"title", "name"} {
				if title, ok := b.Meta[key].(string); ok && strings.TrimSpace(title) != "" {
					return title
				}
			}
			view, _ := b.Meta["view"].(string)
			switch view {
			case "term":
				return a.t(i18n.BlockTerminal)
			case "tsp":
				if title := a.tspPageTitleForBlock(b); title != "" {
					return title
				}
				return a.t(i18n.TspPage)
			case "web":
				if rawURL, ok := b.Meta["url"].(string); ok && strings.TrimSpace(rawURL) != "" {
					return strings.TrimPrefix(strings.TrimPrefix(rawURL, "https://"), "http://")
				}
				return a.t(i18n.BlockBrowser)
			case "pane":
				return a.t(i18n.BlockPane)
			case "preview":
				return a.t(i18n.BlockPreview)
			case "waveconfig":
				return a.t(i18n.BlockSettings)
			case "sysinfo", "cpuplot", "performance":
				return a.t(i18n.BlockSysinfo)
			case "processviewer":
				return a.t(i18n.BlockProcessviewer)
			case "help":
				return a.t(i18n.BlockHelp)
			case "tips":
				return a.t(i18n.BlockTips)
			case NotesViewID:
				return a.t(i18n.BlockNotes)
			case NotebookViewID:
				return a.t(i18n.BlockNotebook)
			case KanbanView:
				return a.t(i18n.BlockKanban)
			case CanvasView:
				return a.t(i18n.BlockCanvas)
			case DatabaseViewName:
				return a.t(i18n.BlockDatabase)
			case "":
				return a.tf(i18n.BlockFallbackFormat, shortID(id))
			default:
				return view
			}
		}
	}
	return shortID(id)
}

func blockTitleText(snap *wavesrv.Snapshot, id string) string {
	b := snap.Blocks[id]
	if b == nil {
		return shortID(id)
	}
	for _, key := range []string{"title", "name"} {
		if s, ok := b.Meta[key].(string); ok && strings.TrimSpace(s) != "" {
			return s
		}
	}
	view, _ := b.Meta["view"].(string)
	switch view {
	case "term":
		return "Terminal"
	case "tsp":
		return "TSP page"
	case "web":
		if url, ok := b.Meta["url"].(string); ok && strings.TrimSpace(url) != "" {
			return strings.TrimPrefix(strings.TrimPrefix(url, "https://"), "http://")
		}
		return "Browser"
	case "pane":
		return "Pane"
	case "preview":
		return "Preview"
	case "waveconfig":
		return "Settings"
	case "sysinfo", "cpuplot", "performance":
		return "System Info"
	case "processviewer":
		return "Resource Manager"
	case NotesViewID:
		return "Notes"
	case NotebookViewID:
		return "Notebook"
	case KanbanView:
		return "Kanban"
	case CanvasView:
		return "Canvas"
	case DatabaseViewName:
		return "Database"
	case "":
		return "Block " + shortID(id)
	default:
		return view
	}
}

func blockHeader(title, subtitle string) ui.Element {
	return ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceLG, theme.SpaceXL),
		s.Gap(theme.SpaceTiny), s.Background(s.Palette.Background),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Text(title).Style(
			s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
			s.Wrap(true), s.MinWidth(s.Px(0)),
		)
		if subtitle != "" {
			ui.Text(subtitle).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		}
	})
}

func (a *App) blockPageHeader(block *wavesrv.Block, title, subtitle string) ui.Element {
	return ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceLG, theme.SpaceXL),
		s.Gap(theme.SpaceTiny), s.Background(s.Palette.Background),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny),
			).Children(func() {
				ui.Text(title).Style(
					s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
					s.Wrap(true), s.MinWidth(s.Px(0)),
				)
				if subtitle != "" {
					ui.Text(subtitle).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
				}
			})
			if block != nil {
				widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() {
					a.closeBlockByID(block.OID)
				})
			}
		})
	})
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}
