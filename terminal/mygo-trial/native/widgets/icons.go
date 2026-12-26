// SPDX-License-Identifier: Apache-2.0

package widgets

import (
	"sync"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

var menuIconCache sync.Map // *ui.SVG -> ui.MenuIcon

// MenuIconFor converts one shared SVG into a native menu icon. Menus render
// template icons in their own text color; the conversion is cached because
// MyGo rasterizes each icon once.
func MenuIconFor(svg *ui.SVG) ui.MenuIcon {
	if svg == nil {
		return nil
	}
	if cached, ok := menuIconCache.Load(svg); ok {
		return cached.(ui.MenuIcon)
	}
	icon, err := mygo.NewMenuIconSVG(svg, true)
	if err != nil {
		return nil
	}
	actual, _ := menuIconCache.LoadOrStore(svg, icon)
	return actual.(ui.MenuIcon)
}

// iconSet is the shared 24-unit stroke icon family. Icons inherit text color
// through ui.Icon so light/dark themes apply without per-icon assets.
type iconSet struct {
	Close        *ui.SVG
	Plus         *ui.SVG
	Minus        *ui.SVG
	Check        *ui.SVG
	ChevronLeft  *ui.SVG
	ChevronRight *ui.SVG
	ChevronUp    *ui.SVG
	ChevronDown  *ui.SVG
	ArrowLeft    *ui.SVG
	ArrowRight   *ui.SVG
	ArrowUp      *ui.SVG
	ArrowDown    *ui.SVG
	Reload       *ui.SVG
	Stop         *ui.SVG
	Terminal     *ui.SVG
	Globe        *ui.SVG
	Workspace    *ui.SVG
	Folder       *ui.SVG
	FolderOpen   *ui.SVG
	File         *ui.SVG
	Settings     *ui.SVG
	Eye          *ui.SVG
	Warning      *ui.SVG
	Info         *ui.SVG
	Error        *ui.SVG
	Clock        *ui.SVG
	Play         *ui.SVG
	Pause        *ui.SVG
	Send         *ui.SVG
	Search       *ui.SVG
	Copy         *ui.SVG
	Link         *ui.SVG
	Lock         *ui.SVG
	Image        *ui.SVG
	Sparkle      *ui.SVG
	More         *ui.SVG
	CPU          *ui.SVG
	Users        *ui.SVG
	List         *ui.SVG
	Keyboard     *ui.SVG
	Commit       *ui.SVG
	Fork         *ui.SVG
	CornerDown   *ui.SVG
	Sidebar      *ui.SVG
	Minimize     *ui.SVG
	Maximize     *ui.SVG
	Restore      *ui.SVG
	SplitRight   *ui.SVG
	SplitDown    *ui.SVG
	SplitLeft    *ui.SVG
	SplitUp      *ui.SVG
	Move         *ui.SVG
	Expand       *ui.SVG
	History      *ui.SVG
	Clear        *ui.SVG
	Bell         *ui.SVG
	Command      *ui.SVG
	Database     *ui.SVG
}

// Icons is the single SVG icon set used by native shell, browser, panels and
// widgets. No user-visible control should substitute a text glyph.
var Icons = iconSet{
	Close:        icon(`<path d="M6 6l12 12M18 6L6 18"/>`),
	Plus:         icon(`<path d="M12 5v14M5 12h14"/>`),
	Minus:        icon(`<path d="M5 12h14"/>`),
	Check:        icon(`<path d="M5 12l4 4L19 6"/>`),
	ChevronLeft:  icon(`<path d="M15 6l-6 6 6 6"/>`),
	ChevronRight: icon(`<path d="M9 6l6 6-6 6"/>`),
	ChevronUp:    icon(`<path d="M6 15l6-6 6 6"/>`),
	ChevronDown:  icon(`<path d="M6 9l6 6 6-6"/>`),
	ArrowLeft:    icon(`<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>`),
	ArrowRight:   icon(`<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>`),
	ArrowUp:      icon(`<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>`),
	ArrowDown:    icon(`<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>`),
	Reload:       icon(`<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>`),
	Stop:         icon(`<rect x="6" y="6" width="12" height="12" rx="1"/>`),
	Terminal:     icon(`<path d="M4 6h16v12H4z"/><path d="M7 10l3 2-3 2"/><path d="M12 14h5"/>`),
	Globe:        icon(`<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 3 15 0 18"/><path d="M12 3c-3 3-3 15 0 18"/>`),
	Workspace:    icon(`<path d="M4 7l8-4 8 4-8 4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 17l8 4 8-4"/>`),
	Folder:       icon(`<path d="M3 6h6l2 2h10v11H3z"/>`),
	FolderOpen:   icon(`<path d="M3 7h6l2 2h4l-2 11H3z"/><path d="M13 11h8l-2 9H11"/>`),
	File:         icon(`<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>`),
	Settings:     icon(`<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>`),
	Eye:          icon(`<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>`),
	Warning:      icon(`<path d="M12 3l10 18H2z"/><path d="M12 9v5"/><circle cx="12" cy="17" r="1"/>`),
	Info:         icon(`<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="8" r="1"/>`),
	Error:        icon(`<circle cx="12" cy="12" r="9"/><path d="M8 8l8 8M16 8l-8 8"/>`),
	Clock:        icon(`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`),
	Play:         icon(`<path d="M7 5l12 7-12 7z"/>`),
	Pause:        icon(`<path d="M8 5v14M16 5v14"/>`),
	Send:         icon(`<path d="M4 12l16-8-6 16-3-6-7-2z"/>`),
	Search:       icon(`<circle cx="11" cy="11" r="7"/><path d="M16.5 16.5L21 21"/>`),
	Copy:         icon(`<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>`),
	Link:         icon(`<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>`),
	Lock:         icon(`<rect x="5" y="10" width="14" height="10" rx="1"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>`),
	Image:        icon(`<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8" cy="10" r="1.5"/><path d="M4 18l5-5 3 3 2-2 5 4"/>`),
	Sparkle:      icon(`<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>`),
	More:         icon(`<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>`),
	CPU:          icon(`<rect x="7" y="7" width="10" height="10" rx="1"/><path d="M4 9h3M4 15h3M17 9h3M17 15h3M9 4v3M15 4v3M9 17v3M15 17v3"/>`),
	Users:        icon(`<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5a3 3 0 0 1 0 6"/><path d="M18 20a6 6 0 0 0-3-5.2"/>`),
	List:         icon(`<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none"/>`),
	Keyboard:     icon(`<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M7 16h10"/>`),
	Commit:       icon(`<circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/>`),
	Fork:         icon(`<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v3a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V7"/><path d="M12 14v3"/>`),
	CornerDown:   icon(`<path d="M6 5v8a4 4 0 0 0 4 4h8"/><path d="M15 14l3 3-3 3"/>`),
	Sidebar:      icon(`<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>`),
	Minimize:     icon(`<path d="M5 12h14"/>`),
	Maximize:     icon(`<rect x="5" y="5" width="14" height="14" rx="1.5"/>`),
	Restore:      icon(`<rect x="7" y="4" width="13" height="13" rx="1.5"/><path d="M4 8v11a1 1 0 0 0 1 1h11"/>`),
	SplitRight:   icon(`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14"/>`),
	SplitDown:    icon(`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 12h18"/>`),
	SplitLeft:    icon(`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>`),
	SplitUp:      icon(`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/>`),
	Move:         icon(`<path d="M12 3v18M3 12h18"/><path d="M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4"/>`),
	Expand:       icon(`<path d="M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6"/>`),
	History:      icon(`<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/>`),
	Clear:        icon(`<path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14"/>`),
	Bell:         icon(`<path d="M6 16h12l-1.5-2V9a4.5 4.5 0 0 0-9 0v5z"/><path d="M10 19a2 2 0 0 0 4 0"/>`),
	Command:      icon(`<path d="M15 4L9 20"/>`),
	Database:     icon(`<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>`),
}

// NamedIcon resolves the shared icon names carried by TSP nodes. It returns
// nil for names outside the shared set so callers can keep a fallback.
func NamedIcon(name string) *ui.SVG {
	switch name {
	case "check", "success":
		return Icons.Check
	case "x", "close":
		return Icons.Close
	case "plus":
		return Icons.Plus
	case "minus":
		return Icons.Minus
	case "arrow-up":
		return Icons.ArrowUp
	case "arrow-down":
		return Icons.ArrowDown
	case "arrow-left":
		return Icons.ArrowLeft
	case "arrow-right":
		return Icons.ArrowRight
	case "chevron-up", "chev-up":
		return Icons.ChevronUp
	case "chevron-down", "chev-down", "chev":
		return Icons.ChevronDown
	case "chevron-left", "chev-l":
		return Icons.ChevronLeft
	case "chevron-right", "chev-r":
		return Icons.ChevronRight
	case "retry", "reload", "refresh":
		return Icons.Reload
	case "rewind":
		return Icons.History
	case "fork", "branch":
		return Icons.Fork
	case "cpu":
		return Icons.CPU
	case "users":
		return Icons.Users
	case "list":
		return Icons.List
	case "brain", "wand", "sparkles":
		return Icons.Sparkle
	case "keyboard", "type":
		return Icons.Keyboard
	case "corner-down-right":
		return Icons.CornerDown
	case "commit":
		return Icons.Commit
	case "open", "link":
		return Icons.Link
	case "search":
		return Icons.Search
	case "copy":
		return Icons.Copy
	case "warning":
		return Icons.Warning
	case "info":
		return Icons.Info
	case "error":
		return Icons.Error
	case "clock":
		return Icons.Clock
	case "play":
		return Icons.Play
	case "pause":
		return Icons.Pause
	case "stop":
		return Icons.Stop
	case "send":
		return Icons.Send
	case "settings":
		return Icons.Settings
	case "folder":
		return Icons.Folder
	case "file":
		return Icons.File
	case "terminal":
		return Icons.Terminal
	case "lock":
		return Icons.Lock
	case "image":
		return Icons.Image
	case "globe", "web":
		return Icons.Globe
	case "more":
		return Icons.More
	case "database":
		return Icons.Database
	default:
		return nil
	}
}

func icon(body string) *ui.SVG {
	return ui.MustParseSVG([]byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">` + body + `</svg>`))
}

func allIcons() []*ui.SVG {
	icons := Icons
	return []*ui.SVG{
		icons.Close, icons.Plus, icons.Minus, icons.Check,
		icons.ChevronLeft, icons.ChevronRight, icons.ChevronUp, icons.ChevronDown,
		icons.ArrowLeft, icons.ArrowRight, icons.ArrowUp, icons.ArrowDown,
		icons.Reload, icons.History, icons.Stop, icons.Terminal, icons.Globe, icons.Workspace,
		icons.Folder, icons.FolderOpen, icons.File, icons.Settings, icons.Eye, icons.Clear,
		icons.Expand, icons.Move,
		icons.Warning, icons.Info, icons.Error, icons.Clock, icons.Play, icons.Pause,
		icons.Send, icons.Search, icons.Copy, icons.Link, icons.Lock, icons.Image,
		icons.Sparkle, icons.More, icons.CPU, icons.Users, icons.List, icons.Keyboard,
		icons.Commit, icons.Fork, icons.CornerDown, icons.Sidebar,
		icons.Bell, icons.Command, icons.Database,
		icons.Minimize, icons.Maximize, icons.Restore,
		icons.SplitLeft, icons.SplitUp, icons.SplitRight, icons.SplitDown,
	}
}
