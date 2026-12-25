// SPDX-License-Identifier: Apache-2.0

package shell

import "strings"

// layoutSettingKey is the wconfig key that selects the terminal layout.
const layoutSettingKey = "window:layout"

// Layouts the native shell implements. Floating and Dock are reserved enum
// values: wconfig accepts them so a newer profile keeps parsing, but this
// shell has no code path for them and paints Tiled instead.
const (
	layoutTiled    = "tiled"
	layoutSidebar  = "sidebar"
	layoutStudio   = "studio"
	layoutFloating = "floating"
	layoutDock     = "dock"
)

// normalizeWindowLayout maps a stored window:layout value to a layout this
// shell can paint. Unknown values, Floating and Dock all fall back to Tiled.
func normalizeWindowLayout(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case layoutSidebar:
		return layoutSidebar
	case layoutStudio:
		return layoutStudio
	default:
		return layoutTiled
	}
}

// windowLayout is the configured layout, normalized. It is Tiled before the
// first config load.
func (a *App) windowLayout() string {
	if a == nil || a.layout == nil {
		return layoutTiled
	}
	return normalizeWindowLayout(a.layout.Get())
}

// effectiveLayout is the layout the shell paints. Sidebar and Studio need the
// left rail to show terminal tabs, so a closed rail falls back to Tiled
// instead of leaving the workspace with no tab chrome at all.
func (a *App) effectiveLayout() string {
	layout := a.windowLayout()
	if layout != layoutTiled && (a.leftRailOpen == nil || !a.leftRailOpen.Get()) {
		return layoutTiled
	}
	return layout
}

// applyWindowLayout syncs window:layout into the shell. Switching to a
// structural layout opens the rail (the mode is meaningless without it);
// switching back to Tiled closes it so the default state is restored. A
// refresh that keeps the same layout leaves the user's rail choice alone.
func (a *App) applyWindowLayout(raw string) {
	if a == nil || a.layout == nil {
		return
	}
	next := normalizeWindowLayout(raw)
	prev := a.windowLayout()
	a.layout.Set(next)
	if next == prev {
		return
	}
	if next == layoutTiled {
		a.setLeftRailOpen(false)
		return
	}
	a.setLeftRailOpen(true)
}

// configStringValue reads a trimmed string from a config map.
func configStringValue(settings map[string]any, key string) string {
	if raw, ok := settings[key].(string); ok {
		return strings.TrimSpace(raw)
	}
	return ""
}
