// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// DiffLineKind classifies one line of a unified diff.
type DiffLineKind uint8

const (
	DiffMeta DiffLineKind = iota
	DiffHeader
	DiffHunk
	DiffContext
	DiffAdd
	DiffDel
)

// DiffLine is one rendered line of a unified diff.
type DiffLine struct {
	Kind DiffLineKind
	Text string
}

// ParseUnifiedDiff splits patch text into typed lines without losing content.
func ParseUnifiedDiff(patch string) []DiffLine {
	patch = strings.ReplaceAll(patch, "\r\n", "\n")
	raw := strings.Split(patch, "\n")
	if len(raw) > 0 && raw[len(raw)-1] == "" {
		raw = raw[:len(raw)-1]
	}
	lines := make([]DiffLine, 0, len(raw))
	for _, line := range raw {
		kind := DiffContext
		switch {
		case strings.HasPrefix(line, "diff --git "), strings.HasPrefix(line, "index "),
			strings.HasPrefix(line, "--- "), strings.HasPrefix(line, "+++ "),
			strings.HasPrefix(line, "new file mode "), strings.HasPrefix(line, "deleted file mode "),
			strings.HasPrefix(line, "rename from "), strings.HasPrefix(line, "rename to "):
			kind = DiffMeta
			if strings.HasPrefix(line, "--- ") || strings.HasPrefix(line, "+++ ") || strings.HasPrefix(line, "diff --git ") {
				kind = DiffHeader
			}
		case strings.HasPrefix(line, "@@ "):
			kind = DiffHunk
		case strings.HasPrefix(line, "+"):
			kind = DiffAdd
		case strings.HasPrefix(line, "-"):
			kind = DiffDel
		}
		lines = append(lines, DiffLine{Kind: kind, Text: line})
	}
	return lines
}

// DiffView renders parsed unified diff lines natively.
type DiffView struct {
	lines *ui.Signal[[]DiffLine]
}

// NewDiffView creates a reactive diff view.
func NewDiffView(patch string) *DiffView {
	return &DiffView{lines: ui.NewSignalFunc(ParseUnifiedDiff(patch), equalDiffLines)}
}

func equalDiffLines(a, b []DiffLine) bool {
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

// Set updates the patch source.
func (v *DiffView) Set(patch string) { v.lines.Set(ParseUnifiedDiff(patch)) }

// View renders the diff with scrollable, selectable rows.
func (v *DiffView) View() ui.Element {
	return ui.ScrollView().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(s.Palette.Background)).Children(func() {
		ui.Column().Style(s.Width(s.Fill), s.Align(s.Stretch)).Children(func() {
			ui.Dynamic(func() {
				for _, line := range v.lines.Get() {
					ui.Text(line.Text).Selectable().Style(
						s.FontSize(theme.FontSM), s.NoWrap(true), diffLineStyle(line.Kind),
					)
				}
			})
		})
	})
}

func diffLineStyle(kind DiffLineKind) s.Attr {
	switch kind {
	case DiffAdd:
		return s.Of(s.Width(s.Fill), s.Padding(theme.Hairline, theme.SpaceMD), s.Background(theme.BgAdd), s.TextColor(theme.TextAdd))
	case DiffDel:
		return s.Of(s.Width(s.Fill), s.Padding(theme.Hairline, theme.SpaceMD), s.Background(theme.BgDel), s.TextColor(theme.TextDel))
	case DiffHunk:
		return s.Of(s.Width(s.Fill), s.Padding(theme.Hairline, theme.SpaceMD), s.Background(s.Palette.Surface), s.TextColor(s.Palette.Accent), s.FontWeight(s.Semibold))
	case DiffHeader:
		return s.Of(s.Width(s.Fill), s.Padding(theme.SpaceTiny, theme.SpaceMD), s.Background(s.Palette.Surface), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
	case DiffMeta:
		return s.Of(s.Width(s.Fill), s.Padding(theme.Hairline, theme.SpaceMD), theme.TextMuted)
	default:
		return s.Of(s.Width(s.Fill), s.Padding(theme.Hairline, theme.SpaceMD))
	}
}
