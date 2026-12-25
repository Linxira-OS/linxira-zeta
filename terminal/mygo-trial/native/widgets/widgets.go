// SPDX-License-Identifier: Apache-2.0

// Package widgets holds the shared native MyGo controls used by the shell,
// browser, panels and TSP host. They compose theme tokens and the SVG icon set
// so every surface has the same scale, spacing and interaction states.
package widgets

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

var (
	iconButtonStyle = s.Of(
		s.Width(theme.ControlSM), s.Height(theme.ControlSM),
		s.Radius(theme.RadiusMD), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)

	tabBaseStyle = s.Of(
		s.Height(theme.ControlSM), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusMD), s.NoShrink(true),
	)
	tabInactiveStyle = s.Of(
		tabBaseStyle, s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
	tabActiveStyle = s.Of(
		tabBaseStyle, s.Background(theme.TabActiveBg), s.TextColor(s.Palette.Text),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Palette.Accent),
	)
	bigTabBaseStyle = s.Of(
		s.Height(theme.BigTabHeight), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusMD), s.NoShrink(true), s.Padding(0, theme.SpaceXS),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Transparent),
	)
	bigTabInactiveStyle = s.Of(
		bigTabBaseStyle, s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
	bigTabActiveStyle = s.Of(
		bigTabBaseStyle, s.Background(theme.TabActiveBg), s.TextColor(s.Palette.Text),
		s.BorderColor(s.Palette.Accent),
	)
	smallTabBaseStyle = s.Of(
		s.Height(theme.SmallTabHeight), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusPill), s.NoShrink(true), s.Padding(0, theme.Space2),
	)
	smallTabInactiveStyle = s.Of(
		smallTabBaseStyle, s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
	smallTabActiveStyle = s.Of(
		smallTabBaseStyle, s.Background(theme.SmallTabActiveBg), s.TextColor(theme.SmallTabActiveText),
	)
	tabButtonStyle = s.Of(
		s.Height(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceSM),
		s.FontSize(theme.FontSM), s.Cursor(s.CursorPointer),
	)
	bigTabButtonStyle = s.Of(
		s.Height(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Gap(theme.SpaceSM), s.Padding(0, theme.SpaceMD),
		s.FontSize(theme.FontMD), s.Cursor(s.CursorPointer),
	)
	smallTabButtonStyle = s.Of(
		s.Height(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceSM),
		s.FontSize(theme.FontXS), s.Cursor(s.CursorPointer),
	)
	iconButtonCompactStyle = s.Of(
		s.Width(theme.ControlXS), s.Height(theme.ControlXS),
		s.Radius(theme.RadiusSM), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)

	railButtonBaseStyle = s.Of(
		s.Width(theme.RailButtonWidth), s.Height(theme.RailButtonHeight),
		s.Radius(theme.RadiusMD), s.Direction(s.Vertical),
		s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.Space2),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
		s.NoShrink(true),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)
	railButtonActiveStyle = s.Of(
		railButtonBaseStyle,
		s.Background(theme.RowActiveBg), s.TextColor(s.Palette.Accent),
	)

	tabCloseStyle = s.Of(
		s.Width(theme.ControlXS), s.Height(theme.ControlXS),
		s.Radius(theme.RadiusSM), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	smallTabCloseStyle = s.Of(
		s.Width(16), s.Height(16), s.Radius(theme.RadiusPill),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
		s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	)
)

func toolbarStyle(height float32, pad float32, gap float32) s.Attr {
	return s.Of(
		s.Width(s.Fill), s.Height(height), s.Padding(0, pad),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(gap),
		s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
}

// Button builds a compact icon button with an accessible label and tooltip.
func Button(children func(), label string, onClick func()) ui.Element {
	el := ui.ButtonBase().OnClick(onClick).Style(iconButtonStyle)
	if label != "" {
		el = el.Label(label).Tooltip(label)
	}
	return el.Children(children)
}

// IconButton shows one shared SVG icon in a compact icon button.
func IconButton(icon *ui.SVG, label string, onClick func()) ui.Element {
	return Button(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
	}, label, onClick)
}

// CompactIconButton is the 20px icon button used in section headings.
func CompactIconButton(icon *ui.SVG, label string, onClick func()) ui.Element {
	el := ui.ButtonBase().OnClick(onClick).Style(iconButtonCompactStyle)
	if label != "" {
		el = el.Label(label).Tooltip(label)
	}
	return el.Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconXS), s.Height(theme.IconXS))
	})
}

// IconButtonDynamic follows a SVG-valued function, as for Reload/Stop.
func IconButtonDynamic(icon func() *ui.SVG, label string, onClick func()) ui.Element {
	return Button(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
	}, label, onClick)
}

// MenuIconButton is a compact icon button that opens a menu drawn in the
// window (PopoverMenuButton), styled with the shared menu look.
func MenuIconButton(icon *ui.SVG, label string, build func(m *ui.Menu)) ui.Element {
	el := ui.Row().Style(iconButtonStyle).Label(label).Tooltip(label)
	el = el.PopoverMenuButton(func(m *ui.Menu) {
		StyleMenu(m)
		build(m)
	})
	return el.Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
	})
}

// StyleMenu applies the shared popup-menu look to a MyGo menu drawn in the
// window: theme panel, row and separator tokens with a capped width. MyGo
// places the drawn layer inside the window viewport, moving or flipping it
// when the pointer is near an edge.
func StyleMenu(m *ui.Menu) *ui.Menu {
	if m == nil {
		return nil
	}
	return m.
		MaxWidth(320).
		Style(
			s.Padding(theme.SpaceXS),
			s.Radius(theme.RadiusLG),
			s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline),
			s.BorderColor(s.Palette.Border),
			s.Shadow(theme.OverlayShadow),
		).
		ItemStyle(
			s.Padding(theme.SpaceXS, theme.SpaceMD),
			s.MinHeight(theme.ControlMD),
			s.Radius(theme.RadiusSM),
			s.FontSize(theme.FontSM),
		).
		SeparatorStyle(
			s.Margin(theme.SpaceXS, theme.SpaceXS),
		)
}

// RailButton is one entry in the right widget rail: a compact icon above a
// small label, with hover, pressed and active states and a localized tooltip
// and accessible label.
func RailButton(icon *ui.SVG, label, accessibleLabel string, active bool, onClick func()) ui.Element {
	style := railButtonBaseStyle
	if active {
		style = railButtonActiveStyle
	}
	if accessibleLabel == "" {
		accessibleLabel = label
	}
	el := ui.ButtonBase().Role(ui.RoleButton).
		Label(accessibleLabel).Tooltip(accessibleLabel).
		OnClick(onClick).Style(style)
	return el.Children(func() {
		ui.Icon(icon).Style(s.Width(theme.IconMD), s.Height(theme.IconMD))
		ui.Text(label).Style(
			s.FontSize(theme.RailFontSize), s.SingleLine(true),
			s.MaxWidth(theme.RailButtonWidth), s.TextAlign(s.Center),
		)
	})
}

// PrimaryButton is the shared primary action button.
func PrimaryButton(label string, onClick func()) ui.Element {
	return ui.PrimaryButton(label).
		Style(s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM),
			s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM)).
		OnClick(onClick)
}

// TabVariant selects the visual and interaction weight of a tab.
type TabVariant int

const (
	// TabDefault is the compact 24px tab used by toolbars/TSP surfaces.
	TabDefault TabVariant = iota
	// TabBig is a workspace/window-level tab shown in the top chrome bar.
	TabBig
	// TabSmall is a pane-level nested tab, deliberately lighter than TabBig.
	TabSmall
)

// TabSpec configures one tab in a tab strip.
//
// OnClose, OnRename, Menu and drag handlers are optional; Icon may be nil.
type TabSpec struct {
	Active       bool
	Label        string
	Icon         *ui.SVG
	Variant      TabVariant
	OnClose      func()
	CloseLabel   string
	OnClick      func()
	OnRename     func()
	DragValue    any
	OnDrop       func(any, ui.Point)
	OnDragMissed func(ui.Point)
	Menu         func(*ui.Menu)
	// MenuPopover draws the context menu inside the window (PopoverMenu)
	// with the same theme look as a menu button, instead of the system menu.
	MenuPopover bool
	// Animation, when set, animates the tab's background, border, icon and
	// close icon. Keep one per tab across strip rebuilds, as TabAnimations
	// does; nil keeps the plain styles and no motion.
	Animation *TabAnimation
}

// Tab is one tab in a tab strip. onClose may be nil; icon may be nil.
func Tab(active bool, label string, icon *ui.SVG, onClose func(), onClick func()) ui.Element {
	return TabFrom(TabSpec{Active: active, Label: label, Icon: icon, OnClose: onClose, OnClick: onClick})
}

// DraggableTab is Tab with an in-app drag value and drop handler. The drag
// source is installed on the label button itself so middle-click close
// handlers do not mask drags.
func DraggableTab(active bool, label string, icon *ui.SVG, onClose func(), onClick func(), dragValue any, onDrop func(any, ui.Point)) ui.Element {
	return TabFrom(TabSpec{Active: active, Label: label, Icon: icon, OnClose: onClose, OnClick: onClick, DragValue: dragValue, OnDrop: onDrop})
}

// TabFrom builds a tab from a TabSpec, including optional inline rename,
// context menu and drag-to-reorder behavior.
func TabFrom(spec TabSpec) ui.Element {
	rowStyle := tabInactiveStyle
	btnStyle := tabButtonStyle
	labelSize := float32(theme.FontSM)
	closeStyle := tabCloseStyle
	closeIconSize := float32(theme.IconXS)
	maxLabel := float32(180)
	switch spec.Variant {
	case TabBig:
		rowStyle = bigTabInactiveStyle
		btnStyle = bigTabButtonStyle
		labelSize = theme.FontMD
		maxLabel = 180
		if spec.Active {
			rowStyle = bigTabActiveStyle
		}
	case TabSmall:
		rowStyle = smallTabInactiveStyle
		btnStyle = smallTabButtonStyle
		labelSize = theme.FontXS
		closeStyle = smallTabCloseStyle
		closeIconSize = 10
		maxLabel = 140
		if spec.Active {
			rowStyle = smallTabActiveStyle
		}
	default:
		if spec.Active {
			rowStyle = tabActiveStyle
		}
	}
	animated := spec.Animation != nil
	if animated {
		// The animation paints the background and border itself, so the
		// row keeps the same box, radius and text states with no fill.
		rowStyle = animatedTabRowStyle(spec.Variant, spec.Active)
		spec.Animation.SetActive(spec.Active)
	}
	row := ui.Row().Style(rowStyle)
	if animated {
		row = row.OnHover(spec.Animation.SetHovered).Draw(spec.Animation.paint)
	}
	onPointer := func(ev ui.PointerEvent) {
		if ev.Kind != ui.PointerPress {
			return
		}
		switch {
		case ev.Button == 2 && spec.OnClose != nil:
			spec.OnClose()
		case ev.Button == 0 && ev.Clicks >= 2 && spec.OnRename != nil:
			spec.OnRename()
		}
	}
	if spec.OnClose != nil || spec.OnRename != nil {
		row = row.OnPointer(onPointer)
	}
	if spec.Menu != nil {
		if spec.MenuPopover {
			row = row.PopoverMenu(spec.Menu)
		} else {
			row = row.ContextMenu(spec.Menu)
		}
	}
	if spec.DragValue != nil {
		row = row.Drag(spec.DragValue)
		if spec.OnDragMissed != nil {
			row = row.OnDragMissed(spec.OnDragMissed)
		}
	}
	if spec.OnDrop != nil {
		row = row.OnDrop(func(v any, at ui.Point) { spec.OnDrop(v, at) })
	}
	return row.Children(func() {
		btn := ui.ButtonBase().Role(ui.RoleTab).Label(spec.Label).OnClick(spec.OnClick).Style(btnStyle)
		if spec.OnClose != nil || spec.OnRename != nil {
			btn = btn.OnPointer(onPointer)
		}
		if spec.DragValue != nil {
			btn = btn.Drag(spec.DragValue)
			if spec.OnDragMissed != nil {
				btn = btn.OnDragMissed(spec.OnDragMissed)
			}
		}
		if spec.OnDrop != nil {
			btn = btn.OnDrop(func(v any, at ui.Point) { spec.OnDrop(v, at) })
		}
		btn.Children(func() {
			if spec.Icon != nil {
				color := s.Palette.TextMuted
				if spec.Active {
					color = s.Palette.Accent
				}
				iconSize := float32(theme.IconSM)
				if spec.Variant == TabSmall {
					iconSize = theme.IconXS
				}
				iconAttrs := []s.Attr{s.Width(iconSize), s.Height(iconSize), s.TextColor(color)}
				if animated {
					iconAttrs = append(iconAttrs, ui.LivePose(ui.AnimatedPose{Scale: spec.Animation.iconScale}))
				}
				ui.Icon(spec.Icon).Style(iconAttrs...)
			}
			labelStyle := s.Of(s.FontSize(labelSize), s.SingleLine(true), s.MaxWidth(maxLabel))
			if spec.Active {
				labelStyle = s.Of(labelStyle, s.FontWeight(s.Semibold))
			}
			if spec.Variant == TabSmall && !spec.Active {
				labelStyle = s.Of(labelStyle, s.FontWeight(s.Medium))
			}
			ui.Text(spec.Label).Style(labelStyle)
		})
		if spec.OnClose != nil {
			closeWord := spec.CloseLabel
			if closeWord == "" {
				closeWord = "Close"
			}
			closeBtn := ui.ButtonBase().Role(ui.RoleButton).Label(closeWord + " " + spec.Label).Tooltip(closeWord).
				OnClick(spec.OnClose).Style(closeStyle)
			closeBtn = closeBtn.OnPointer(func(ev ui.PointerEvent) {
				if ev.Kind == ui.PointerPress && ev.Button == 2 {
					spec.OnClose()
				}
			})
			closeBtn.Children(func() {
				closeAttrs := []s.Attr{s.Width(closeIconSize), s.Height(closeIconSize)}
				if animated {
					// The icon fades and shrinks in its own box, so the
					// close button keeps the full control as its target.
					closeAttrs = append(closeAttrs,
						ui.LiveOpacity(spec.Animation.closeAlpha),
						ui.LivePose(ui.AnimatedPose{Scale: spec.Animation.closeScale}))
				}
				ui.Icon(Icons.Close).Style(closeAttrs...)
			})
		}
	})
}

// TabStrip is the top-level tab bar (32px).
func TabStrip(label string, children func()) ui.Element {
	return ui.Row().Style(toolbarStyle(theme.TabBarHeight, theme.SpaceSM, theme.SpaceXS)).
		Role(ui.RoleTabList).Label(label).Children(children)
}

// CompactTabStrip is the 28px strip used for pane tabs and TSP surfaces.
func CompactTabStrip(label string, children func()) ui.Element {
	return ui.Row().Style(toolbarStyle(theme.PaneBarHeight, theme.SpaceXS, theme.SpaceTiny)).
		Role(ui.RoleTabList).Label(label).Children(children)
}

// Toolbar is the 32px action bar used by browser and preview chrome.
func Toolbar(children func()) ui.Element {
	return ui.Row().Style(toolbarStyle(theme.ToolbarHeight, theme.SpaceSM, theme.SpaceXS)).Children(children)
}

// SectionLabel is a quiet section heading, written in sentence case.
func SectionLabel(text string) ui.Element {
	return ui.Text(text).Style(
		s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
		theme.TextMuted, s.SingleLine(true),
	)
}

// StatusBadge shows a compact tinted status label.
func StatusBadge(text string, tone theme.Tone) ui.Element {
	return ui.Row().Style(s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
		s.Padding(1, theme.SpaceSM), s.Radius(theme.RadiusPill),
		s.Background(theme.ToneSoftBg(tone)), s.TextColor(theme.ToneText(tone)),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.ToneBorder(tone)),
		s.FontSize(theme.FontXS), s.FontWeight(s.Medium),
	)).Children(func() {
		ui.Text(text).Style(s.SingleLine(true))
	})
}

// StatusDot is a small semantic status indicator.
func StatusDot(tone theme.Tone) ui.Element {
	return ui.Box().Style(
		s.Width(theme.DotSize), s.Height(theme.DotSize),
		s.Radius(theme.RadiusPill), s.Background(theme.ToneText(tone)),
	)
}

// EmptyState is the deliberate placeholder for an empty or unsupported view.
func EmptyState(title, description string) ui.Element {
	return ui.Column().Style(s.Of(
		s.Width(s.Fill), s.Height(s.Fill), s.Align(s.Center), s.Justify(s.Center),
		s.Gap(theme.SpaceSM), s.Padding(theme.SpaceXL), s.Background(s.Palette.Background),
	)).Children(func() {
		ui.Text(title).Style(
			s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
			s.TextColor(s.Palette.Text), s.TextAlign(s.Center), s.Wrap(true),
		)
		if description != "" {
			ui.Text(description).Style(
				s.FontSize(theme.FontSM), theme.TextMuted,
				s.TextAlign(s.Center), s.Wrap(true),
			)
		}
	})
}

// PageHeader is the content-internal heading for settings and placeholder pages.
func PageHeader(title, subtitle string) ui.Element {
	return ui.Column().Style(s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceLG, theme.SpaceXL), s.Gap(theme.SpaceTiny),
		s.Background(s.Palette.Background),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)).Children(func() {
		ui.Text(title).Style(s.FontSize(theme.FontXL), s.FontWeight(s.Semibold), s.SingleLine(true))
		if subtitle != "" {
			ui.Text(subtitle).Style(s.FontSize(theme.FontSM), theme.TextMuted, s.SingleLine(true))
		}
	})
}
