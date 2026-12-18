// SPDX-License-Identifier: Apache-2.0

// Package panels provides native MyGo file-tree, Markdown, diff, table,
// settings and preview views for Zeta Terminal's native shell.
package panels

import (
	"os"
	"path/filepath"
	"sort"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// FileEntry is one visible row in a FileTree.
type FileEntry struct {
	Path     string
	Name     string
	IsDir    bool
	Depth    int
	Expanded bool
}

// FileTree is a lazy directory tree with native MyGo rendering.
type FileTree struct {
	root     string
	expanded map[string]bool
	showHid  bool
	rows     *ui.Signal[[]FileEntry]
	selected *ui.Signal[string]
	errText  *ui.Signal[string]
	onOpen   func(path string, isDir bool)
	onUp     func()
}

// NewFileTree builds a file tree rooted at root. onOpen runs when a row is
// activated (directory rows also toggle expansion).
func NewFileTree(root string, onOpen func(path string, isDir bool)) *FileTree {
	abs, err := filepath.Abs(root)
	if err != nil {
		abs = root
	}
	t := &FileTree{
		root:     abs,
		expanded: map[string]bool{abs: true},
		rows:     ui.NewSignalFunc([]FileEntry{}, equalEntries),
		selected: ui.NewSignal(""),
		errText:  ui.NewSignal(""),
		onOpen:   onOpen,
	}
	t.Reload()
	return t
}

func equalEntries(a, b []FileEntry) bool {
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

// Root returns the absolute root path.
func (t *FileTree) Root() string { return t.root }

// SetOnUp installs the optional parent-folder action shown in the header.
// Call on the main thread before View.
func (t *FileTree) SetOnUp(fn func()) { t.onUp = fn }

// SetShowHidden toggles hidden files and reloads.
func (t *FileTree) SetShowHidden(show bool) {
	if t.showHid == show {
		return
	}
	t.showHid = show
	t.Reload()
}

// ToggleDir expands or collapses a directory.
func (t *FileTree) ToggleDir(path string) {
	if t.expanded[path] {
		delete(t.expanded, path)
	} else {
		t.expanded[path] = true
	}
	t.Reload()
}

// Reload rescans expanded directories on the calling goroutine. Call on the
// main thread when a view is mounted.
func (t *FileTree) Reload() {
	rows := make([]FileEntry, 0, 32)
	info, err := os.Stat(t.root)
	if err != nil {
		t.errText.Set(err.Error())
		t.rows.Set(rows)
		return
	}
	t.errText.Set("")
	if !info.IsDir() {
		rows = append(rows, FileEntry{Path: t.root, Name: filepath.Base(t.root)})
		t.rows.Set(rows)
		return
	}
	t.appendDir(&rows, t.root, 0)
	t.rows.Set(rows)
}

func (t *FileTree) appendDir(rows *[]FileEntry, dir string, depth int) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	sort.Slice(entries, func(i, j int) bool {
		di, dj := entries[i].IsDir(), entries[j].IsDir()
		if di != dj {
			return di
		}
		return strings.ToLower(entries[i].Name()) < strings.ToLower(entries[j].Name())
	})
	for _, ent := range entries {
		name := ent.Name()
		if !t.showHid && strings.HasPrefix(name, ".") {
			continue
		}
		path := filepath.Join(dir, name)
		isDir := ent.IsDir()
		expanded := isDir && t.expanded[path]
		*rows = append(*rows, FileEntry{Path: path, Name: name, IsDir: isDir, Depth: depth, Expanded: expanded})
		if expanded {
			t.appendDir(rows, path, depth+1)
		}
	}
}

// Selected returns the selected path.
func (t *FileTree) Selected() string { return t.selected.Peek() }

// Select sets the selected path.
func (t *FileTree) Select(path string) { t.selected.Set(path) }

// View renders the file tree. It follows rows/selection signals reactively.
func (t *FileTree) View() ui.Element {
	root := ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(theme.PanelBg), s.Align(s.Stretch)).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ToolbarHeight), s.Padding(0, theme.SpaceSM),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Background(theme.ToolbarBg),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			if t.onUp != nil {
				widgets.IconButton(widgets.Icons.ArrowUp, "Parent folder", t.onUp)
			}
			ui.Text(filepath.Base(t.root)).Style(
				s.Grow(1), s.SingleLine(true), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
				s.MinWidth(s.Px(0)),
			)
			widgets.IconButton(widgets.Icons.Eye, "Toggle hidden files", func() {
				t.SetShowHidden(!t.showHid)
			})
			widgets.IconButton(widgets.Icons.Reload, "Refresh", t.Reload)
		})
		ui.Show(func() bool { return t.errText.Get() != "" }, func() {
			ui.Text(func() string { return t.errText.Get() }).Style(
				s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
			)
		})
		ui.ScrollView().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0))).Children(func() {
			ui.For(t.rows, func(e FileEntry) string { return e.Path }, func(e FileEntry) {
				ui.Row().Style(s.Dynamic(func() s.Attr {
					st := s.Of(
						s.Width(s.Fill), s.Height(theme.FileRowHeight),
						s.Padding(0, theme.SpaceSM, 0, theme.SpaceSM+float32(e.Depth)*theme.SpaceMD),
						s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
						s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
					)
					if t.selected.Get() == e.Path {
						st = s.Of(st, s.Background(s.Palette.SurfacePressed))
					}
					return st
				})).OnClick(func() {
					t.Select(e.Path)
					if e.IsDir {
						t.ToggleDir(e.Path)
					}
					if t.onOpen != nil {
						t.onOpen(e.Path, e.IsDir)
					}
				}).Children(func() {
					var itemIcon *ui.SVG
					if e.IsDir {
						if e.Expanded {
							itemIcon = widgets.Icons.ChevronDown
						} else {
							itemIcon = widgets.Icons.ChevronRight
						}
					} else {
						itemIcon = widgets.Icons.File
					}
					ui.Box().Style(
						s.Width(theme.SpaceMD), s.Align(s.Center), s.Justify(s.Center),
					).Children(func() {
						ui.Icon(itemIcon).Style(
							s.Width(theme.IconXS), s.Height(theme.IconXS), theme.TextMuted,
						)
					})
					ui.Text(e.Name).Style(
						s.Grow(1), s.SingleLine(true), s.FontSize(theme.FontSM),
					)
				})
			})
		})
	})
	return root
}
