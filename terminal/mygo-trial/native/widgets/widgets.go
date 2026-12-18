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
		tabBaseStyle, s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text),
		s.BorderWidth(0, 0, theme.ActiveLine, 0), s.BorderColor(s.Palette.Accent),
	)
	tabButtonStyle = s.Of(
		s.Height(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceSM),
		s.FontSize(theme.FontSM), s.Cursor(s.CursorPointer),
	)
	iconButtonCompactStyle = s.Of(
		s.Width(theme.ControlXS), s.Height(theme.ControlXS),
		s.Radius(theme.RadiusSM), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
	)

	tabCloseStyle = s.Of(
		s.Width(theme.ControlXS), s.Height(theme.ControlXS),
		s.Radius(theme.RadiusSM), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Cursor(s.CursorPointer),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
)

func toolbarStyle(height float32, pad float32, gap float32) s.Attr {
	return s.Of(
		s.Width(s.Fill), s.Height(height), s.Padding(0, pad),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(gap),
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(s.Palette.Border),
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

// PrimaryButton is the shared primary action button.
func PrimaryButton(label string, onClick func()) ui.Element {
	return ui.PrimaryButton(label).
		Style(s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM),
			s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM)).
		OnClick(onClick)
}

// TabSpec configures one tab in a tab strip.
//
// OnClose, OnRename, Menu and drag handlers are optional; Icon may be nil.
type TabSpec struct {
	Active    bool
	Label     string
	Icon      *ui.SVG
	OnClose   func()
	OnClick   func()
	OnRename  func()
	DragValue any
	OnDrop    func(any, ui.Point)
	Menu      func(*ui.Menu)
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
	if spec.Active {
		rowStyle = tabActiveStyle
	}
	row := ui.Row().Style(rowStyle)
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
		row = row.ContextMenu(spec.Menu)
	}
	if spec.DragValue != nil {
		row = row.Drag(spec.DragValue)
	}
	if spec.OnDrop != nil {
		row = row.OnDrop(func(v any, at ui.Point) { spec.OnDrop(v, at) })
	}
	return row.Children(func() {
		btn := ui.ButtonBase().Role(ui.RoleTab).Label(spec.Label).OnClick(spec.OnClick).Style(tabButtonStyle)
		if spec.OnClose != nil || spec.OnRename != nil {
			btn = btn.OnPointer(onPointer)
		}
		if spec.DragValue != nil {
			btn = btn.Drag(spec.DragValue)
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
				ui.Icon(spec.Icon).Style(
					s.Width(theme.IconXS), s.Height(theme.IconXS),
					s.TextColor(color),
				)
			}
			labelStyle := s.Of(s.FontSize(theme.FontSM), s.SingleLine(true), s.MaxWidth(180))
			if spec.Active {
				labelStyle = s.Of(labelStyle, s.FontWeight(s.Semibold))
			}
			ui.Text(spec.Label).Style(labelStyle)
		})
		if spec.OnClose != nil {
			closeBtn := ui.ButtonBase().Role(ui.RoleButton).Label("Close " + spec.Label).Tooltip("Close").
				OnClick(spec.OnClose).Style(tabCloseStyle)
			closeBtn = closeBtn.OnPointer(func(ev ui.PointerEvent) {
				if ev.Kind == ui.PointerPress && ev.Button == 2 {
					spec.OnClose()
				}
			})
			closeBtn.Children(func() {
				ui.Icon(Icons.Close).Style(s.Width(theme.IconXS), s.Height(theme.IconXS))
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
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(s.Palette.Border),
	)).Children(func() {
		ui.Text(title).Style(s.FontSize(theme.FontXL), s.FontWeight(s.Semibold), s.SingleLine(true))
		if subtitle != "" {
			ui.Text(subtitle).Style(s.FontSize(theme.FontSM), theme.TextMuted, s.SingleLine(true))
		}
	})
}
