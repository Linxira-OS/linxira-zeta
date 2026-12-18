// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var (
	rootStyle = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.Background(s.Palette.Background), s.TextColor(s.Palette.Text))

	sidebarStyle = s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)),
		s.Padding(theme.SpaceSM, theme.SpaceSM), s.Gap(theme.SpaceXS),
		s.Background(theme.SidebarBg),
		s.BorderWidth(0, theme.Hairline, 0, 0), s.BorderColor(theme.BorderSubtle),
	)
	brandStyle = s.Of(
		s.Height(theme.ControlLG), s.Padding(0, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
	)
	wsRow = s.Of(
		s.Width(s.Fill), s.Height(theme.SidebarRowHeight), s.Padding(0, theme.SpaceSM),
		s.Radius(theme.RadiusMD), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.Cursor(s.CursorPointer),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
	wsRowActive = s.Of(
		wsRow, s.Background(theme.RowActiveBg), s.TextColor(s.Palette.Text),
		s.BorderWidth(0, 0, 0, theme.ActiveLine), s.BorderColor(s.Palette.Accent),
	)
	wsIcon = s.Of(
		s.Width(theme.ControlSM), s.Height(theme.ControlSM), s.Radius(theme.RadiusSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.TextColor(s.Palette.TextMuted),
	)
	wsIconActive        = s.Of(wsIcon, s.TextColor(s.Palette.Accent))
	sidebarSectionStyle = s.Of(
		s.Padding(theme.SpaceSM, theme.SpaceSM, theme.SpaceTiny, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center),
	)
	workspaceInputStyle = s.Of(
		s.Grow(1), s.Height(theme.ControlSM), s.MinHeight(s.Px(0)),
		s.Padding(0, theme.SpaceSM), s.FontSize(theme.FontSM),
		s.Radius(theme.RadiusSM),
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

	mainColStyle = s.Of(
		s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Height(s.Fill), s.Align(s.Stretch),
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
	ui.Column().Style(rootStyle).Children(func() {
		ui.Effect(func() {
			a.rememberShellPrefs(a.sidebarWidth.Get(), a.sidebarCollapsed.Get())
		})
		a.registerShortcuts()
		a.registerThemeWatch()
		ui.Show(func() bool { return a.Error.Get() != "" }, func() {
			ui.Row().Style(bannerStyle).Children(func() {
				ui.Icon(widgets.Icons.Warning).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
				ui.Text(func() string { return a.Error.Get() }).Style(s.Grow(1), s.SingleLine(true))
				ui.Button("Retry").OnClick(a.RefreshAsync)
				ui.Button("Dismiss").OnClick(func() { a.Error.Set("") })
			})
		})
		ui.Split(a.sidebarWidth, func() {
			a.renderSidebar()
		}, func() {
			ui.Column().Style(mainColStyle).Children(func() {
				a.renderTabBar()
				ui.Dynamic(a.renderMain)
			})
		}).
			Limits(ui.SplitLimits{FirstMin: theme.SidebarMinWidth, FirstMax: theme.SidebarMaxWidth}).
			Reset(theme.SidebarWidth).
			Gap(0).
			Collapsed(a.sidebarCollapsed).
			Style(s.Width(s.Fill), s.Height(s.Fill))
	})
}

func (a *App) renderSidebar() {
	ui.Column().Style(sidebarStyle).Children(func() {
		ui.Row().Style(brandStyle).Children(func() {
			ui.Icon(widgets.Icons.Terminal).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.Accent),
			)
			ui.Text("Zeta Terminal").Style(
				s.FontSize(theme.FontMD), s.FontWeight(s.Semibold),
				s.Grow(1), s.SingleLine(true),
			)
			widgets.IconButton(widgets.Icons.Sidebar, "Collapse sidebar", a.toggleSidebar)
		})
		ui.Box().Style(s.Height(theme.Hairline), s.Background(s.Palette.Border))
		ui.Row().Style(sidebarSectionStyle).Children(func() {
			widgets.SectionLabel("Workspaces").Style(s.Grow(1))
			widgets.CompactIconButton(widgets.Icons.Plus, "New workspace", a.createWorkspace)
		})
		ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Dynamic(func() {
				list := a.Workspaces.Get()
				renamingID := a.renamingWorkspaceID.Get()
				if len(list) == 0 {
					ui.Text("No workspaces").Style(muted, s.Padding(theme.SpaceSM, theme.SpaceSM))
					return
				}
				canDelete := len(list) > 1
				for _, ws := range list {
					ws := ws
					ui.Dynamic(func() {
						active := false
						if snap := a.Snapshot.Get(); snap != nil && snap.WorkspaceID == ws.ID {
							active = true
						}
						if renamingID == ws.ID {
							a.renderWorkspaceRenameRow()
							return
						}
						rowStyle, iconStyle := wsRow, wsIcon
						if active {
							rowStyle, iconStyle = wsRowActive, wsIconActive
						}
						labelStyle := s.Of(s.Grow(1), s.SingleLine(true), s.FontSize(theme.FontSM))
						if active {
							labelStyle = s.Of(labelStyle, s.FontWeight(s.Semibold))
						}
						row := ui.Row().Style(rowStyle).OnClick(func() { a.switchWorkspace(ws.ID) })
						row = row.OnPointer(func(ev ui.PointerEvent) {
							if ev.Kind == ui.PointerPress && ev.Button == 0 && ev.Clicks >= 2 {
								a.beginRenameWorkspace(ws.ID)
							}
						})
						row = row.ContextMenu(func(m *ui.Menu) {
							m.Item("Rename workspace").OnClick(func() { a.beginRenameWorkspace(ws.ID) })
							m.Item("Delete workspace").Danger().Disabled(!canDelete).OnClick(func() { a.deleteWorkspace(ws.ID) })
						})
						row.Children(func() {
							ui.Box().Style(iconStyle).Children(func() {
								ui.Icon(widgets.Icons.Workspace).Style(
									s.Width(theme.IconSM), s.Height(theme.IconSM),
								)
							})
							ui.Text(ws.Name).Style(labelStyle)
						})
					})
				}
			})
		})
		ui.Dynamic(func() {
			if st := a.Status.Get(); st != "" {
				ui.Row().Style(
					s.Padding(theme.SpaceSM, theme.SpaceXS),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
				).Children(func() {
					widgets.StatusDot(theme.ToneMuted)
					ui.Text(st).Style(
						muted, s.FontSize(theme.FontXS),
						s.SingleLine(true), s.Grow(1),
					)
				})
			}
		})
	})
}

func (a *App) renderWorkspaceRenameRow() {
	ui.Row().Style(wsRowActive).Children(func() {
		ui.Box().Style(wsIconActive).Children(func() {
			ui.Icon(widgets.Icons.Workspace).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
			)
		})
		ui.TextInput(a.workspaceRenameDraft).
			OnSubmit(a.commitWorkspaceRename).
			OnTextKey(func(k ui.TextKey) bool {
				if k.Key == ui.KeyEscape && k.Mods == 0 {
					a.cancelRenameWorkspace()
					return true
				}
				return false
			}).
			Label("Rename workspace").
			AutoFocus().
			OnFocusLeave(a.commitWorkspaceRename).
			Style(workspaceInputStyle)
	})
}

func (a *App) renderTabBar() {
	widgets.TabStrip("Tabs", func() {
		ui.Show(a.sidebarCollapsed, func() {
			widgets.IconButton(widgets.Icons.Sidebar, "Show sidebar", a.toggleSidebar)
		})
		ui.ScrollView().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Fill)).Children(func() {
			ui.Dynamic(func() {
				tabs := a.Tabs.Get()
				snap := a.Snapshot.Get()
				renamingID := a.renamingTabID.Get()
				activeTab := ""
				if snap != nil {
					activeTab = snap.TabID
				}
				row := ui.Row().Style(
					s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceXS), s.Height(s.Fill),
				)
				row.Children(func() {
					for _, tab := range tabs {
						tab := tab
						if renamingID == tab.ID {
							ui.Row().Style(tabRenameRowStyle).Children(func() {
								ui.Icon(widgets.Icons.Terminal).Style(
									s.Width(theme.IconXS), s.Height(theme.IconXS),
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
									Label("Rename tab").
									AutoFocus().
									OnFocusLeave(a.commitRenameTab).
									Style(tabRenameInputStyle)
							})
							continue
						}
						var tabEl ui.Element
						tabEl = widgets.TabFrom(widgets.TabSpec{
							Active:    tab.ID == activeTab,
							Label:     tab.Name,
							Icon:      widgets.Icons.Terminal,
							OnClose:   func() { a.closeTab(tab.ID) },
							OnClick:   func() { a.setActiveTab(tab.ID) },
							OnRename:  func() { a.beginRenameTab(tab.ID) },
							DragValue: tabDragID(tab.ID),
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
								m.Item("Rename tab").OnClick(func() { a.beginRenameTab(tab.ID) })
								m.Item("Close tab").OnClick(func() { a.closeTab(tab.ID) })
								m.Item("Close other tabs").Disabled(len(a.Tabs.Peek()) <= 1).OnClick(func() { a.closeOtherTabs(tab.ID) })
								m.Separator()
								m.Item("New tab").OnClick(a.createTab)
							},
						})
					}
				})
			})
		})
		widgets.IconButton(widgets.Icons.Plus, "New tab", a.createTab)
	})
}

func (a *App) renderMain() {
	a.Start()
	snap := a.Snapshot.Get()
	if snap == nil {
		widgets.EmptyState("Zeta Terminal", "Loading workspace from wavesrv…")
		return
	}
	if snap.Layout == nil || snap.Layout.RootNode == nil {
		widgets.EmptyState("Empty workspace", "Open a terminal to start working.")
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
		box = box.ContextMenu(func(m *ui.Menu) {
			a.focusPane(nodeID)
			m.Item("Split Right").OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitright") })
			m.Item("Split Down").OnClick(func() { a.focusPane(nodeID); a.splitFocusedBlock("splitdown") })
			magnifyLabel := "Magnify Pane"
			if snap := a.currentSnapshot(); snap != nil && snap.Layout != nil && snap.Layout.MagnifiedNodeID == nodeID {
				magnifyLabel = "Unmagnify Pane"
			}
			m.Item(magnifyLabel).OnClick(func() { a.focusPane(nodeID); a.magnifyToggle() })
			m.Separator()
			m.Item("Close Pane").OnClick(func() { a.focusPane(nodeID); a.closeFocusedBlock() })
		})
	}
	box.Children(func() {
		a.renderNode(snap, node)
	})
}

func (a *App) renderLeaf(snap *wavesrv.Snapshot, leafID string) {
	leaf := snap.Blocks[leafID]
	if leaf == nil {
		widgets.EmptyState("Missing block", "This workspace item no longer exists.")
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
			widgets.CompactTabStrip("Pane tabs", func() {
				for _, childID := range pane.SubBlockIDs {
					childID := childID
					title := blockTitleText(snap, childID)
					widgets.TabFrom(widgets.TabSpec{
						Active:  active == childID,
						Label:   title,
						OnClick: func() { a.setPaneActive(pane.OID, childID) },
						OnClose: func() { a.closePaneChild(pane.OID, childID) },
					})
				}
				widgets.CompactIconButton(widgets.Icons.Plus, "New pane tab", func() { a.addPaneBlock(pane.OID) })
			})
		}
		ui.Column().Style(blockContentStyle).Children(func() {
			child := snap.Blocks[active]
			if child == nil {
				widgets.EmptyState("Empty pane", "Open a terminal or split the workspace.")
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
	case "web":
		a.renderBrowserBlock(snap, block)
	case "preview":
		a.renderPreviewBlock(snap, block)
	case "waveconfig":
		a.renderSettingsBlock(snap, block)
	default:
		a.renderGenericBlock(snap, block, view)
	}
}

func (a *App) renderGenericBlock(snap *wavesrv.Snapshot, block *wavesrv.Block, view string) {
	title := blockTitleText(snap, block.OID)
	if strings.TrimSpace(title) == "" {
		title = "Unavailable view"
	}
	ui.Column().Style(errorBodyStyle).Children(func() {
		ui.Text(title).Style(
			s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
			s.TextAlign(s.Center), s.Wrap(true),
		)
		ui.Text("This view is not available in the native host yet.").Style(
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
	case "":
		return "Block " + shortID(id)
	default:
		return view
	}
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}
