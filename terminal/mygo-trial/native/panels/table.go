// SPDX-License-Identifier: Apache-2.0

package panels

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// TableModel is a reactive native table.
type TableModel struct {
	columns  []string
	rows     *ui.Signal[[][]string]
	selected *ui.Signal[int]
}

// NewTableModel creates a table with fixed columns and initial rows.
func NewTableModel(columns []string, rows [][]string) *TableModel {
	cols := append([]string(nil), columns...)
	if len(cols) == 0 {
		cols = []string{""}
	}
	cp := make([][]string, len(rows))
	for i := range rows {
		cp[i] = append([]string(nil), rows[i]...)
	}
	return &TableModel{
		columns:  cols,
		rows:     ui.NewSignalFunc(cp, equalStringSlices),
		selected: ui.NewSignal(-1),
	}
}

func equalStringSlices(a, b [][]string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if len(a[i]) != len(b[i]) {
			return false
		}
		for j := range a[i] {
			if a[i][j] != b[i][j] {
				return false
			}
		}
	}
	return true
}

// SetRows replaces the rows.
func (t *TableModel) SetRows(rows [][]string) {
	cp := make([][]string, len(rows))
	for i := range rows {
		cp[i] = append([]string(nil), rows[i]...)
	}
	t.rows.Set(cp)
}

// Selected returns the selected row index, or -1.
func (t *TableModel) Selected() int { return t.selected.Peek() }

// View renders the table natively with selectable rows.
func (t *TableModel) View() ui.Element {
	return ui.ScrollView().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(s.Palette.Background)).Children(func() {
		ui.Column().Style(s.Width(s.Fill), s.Align(s.Stretch), s.Padding(theme.SpaceSM)).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Height(theme.ControlMD), s.Direction(s.Horizontal),
				s.Align(s.Center), s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceSM),
				s.Background(theme.PanelBg), s.Radius(theme.RadiusMD),
				s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
			).Children(func() {
				for _, col := range t.columns {
					ui.Text(col).Style(
						s.Width(s.Percent(100.0/float32(len(t.columns)))),
						s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), s.SingleLine(true),
					)
				}
			})
			ui.Dynamic(func() {
				rows := t.rows.Get()
				if len(rows) == 0 {
					ui.Text("No rows").Style(s.Padding(theme.SpaceMD), theme.TextMuted)
					return
				}
				for i, row := range rows {
					i := i
					row := row
					ui.Row().Style(s.Dynamic(func() s.Attr {
						st := s.Of(
							s.Width(s.Fill), s.MinHeight(theme.ControlMD),
							s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
							s.Padding(theme.SpaceTiny, theme.SpaceSM), s.Radius(theme.RadiusSM),
							s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
						)
						if t.selected.Get() == i {
							return s.Of(st, s.Background(s.Palette.SurfacePressed))
						}
						return st
					})).OnClick(func() { t.selected.Set(i) }).Children(func() {
						for j := range t.columns {
							val := ""
							if j < len(row) {
								val = row[j]
							}
							ui.Text(val).Style(
								s.Width(s.Percent(100.0/float32(len(t.columns)))),
								s.FontSize(theme.FontSM), s.SingleLine(true),
							)
						}
					})
				}
			})
		})
	})
}
