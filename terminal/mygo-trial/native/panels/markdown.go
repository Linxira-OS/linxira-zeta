// SPDX-License-Identifier: Apache-2.0

package panels

import (
	"os"
	"path/filepath"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/markdown"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// MarkdownView renders a reactive Markdown document.
type MarkdownView struct {
	text *ui.Signal[string]
	opts *markdown.Options
}

// NewMarkdownView creates a native Markdown view. onLink receives clicked
// links; nil falls back to MyGo's safe link handling.
func NewMarkdownView(initial string, onLink func(string)) *MarkdownView {
	opts := &markdown.Options{PreserveLineBreaks: true}
	if onLink != nil {
		// MyGo beta.15 OnLink reports whether the app handled the click:
		// safe external links go to the host callback, everything else
		// (anchors, unsupported schemes) keeps the view's built-in
		// scrolling and filtering.
		opts.OnLink = func(raw string) bool {
			if !ui.SafeToOpen(raw) {
				return false
			}
			onLink(raw)
			return true
		}
	}
	return &MarkdownView{text: ui.NewSignal(initial), opts: opts}
}

// Set updates the Markdown source.
func (v *MarkdownView) Set(text string) { v.text.Set(text) }

// Source returns the current source.
func (v *MarkdownView) Source() string { return v.text.Peek() }

// SetBaseDir enables loading local images relative to dir.
func (v *MarkdownView) SetBaseDir(dir string) {
	v.opts.LoadImage = markdown.FileImages(dir)
}

// View builds the native Markdown element.
func (v *MarkdownView) View() ui.Element {
	return ui.ScrollView().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(s.Palette.Background)).Children(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(theme.SpaceLG, theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
			markdown.View(v.text, v.opts)
		})
	})
}

// MarkdownFileView is a convenience MarkdownView for a file path.
func MarkdownFileView(path string, onLink func(string)) (*MarkdownView, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	v := NewMarkdownView(string(data), onLink)
	v.SetBaseDir(filepath.Dir(path))
	return v, nil
}

// TextPreviewView shows plain text in a native scroll view.
func TextPreviewView(text string) ui.Element {
	return ui.ScrollView().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(s.Palette.Background)).Children(func() {
		ui.Column().Style(s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG), s.Align(s.Stretch)).Children(func() {
			ui.Text(strings.ReplaceAll(text, "\t", "    ")).Selectable().Style(
				s.FontSize(theme.FontSM), s.LineHeight(theme.LineBody),
			)
		})
	})
}
