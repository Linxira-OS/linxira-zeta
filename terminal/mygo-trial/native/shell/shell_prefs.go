// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

type shellPrefs struct {
	SidebarWidth     float32 `json:"sidebarWidth,omitempty"`
	SidebarCollapsed bool    `json:"sidebarCollapsed,omitempty"`
}

func clampSidebarWidth(width float32) float32 {
	if width <= 0 {
		return theme.SidebarWidth
	}
	if width < theme.SidebarMinWidth {
		return theme.SidebarMinWidth
	}
	if width > theme.SidebarMaxWidth {
		return theme.SidebarMaxWidth
	}
	return width
}

func (a *App) shellPrefsPath() string {
	if a.StorageDir == "" {
		return ""
	}
	return filepath.Join(a.StorageDir, "shell-ui.json")
}

// ensureShellState loads the persisted sidebar width/collapse preference once
// before the root view binds the sidebar split.
func (a *App) ensureShellState() {
	if a.shellPrefsLoaded {
		return
	}
	a.shellPrefsLoaded = true
	width := float32(theme.SidebarWidth)
	collapsed := false
	if path := a.shellPrefsPath(); path != "" {
		if data, err := os.ReadFile(path); err == nil {
			var prefs shellPrefs
			if json.Unmarshal(data, &prefs) == nil {
				width = clampSidebarWidth(prefs.SidebarWidth)
				collapsed = prefs.SidebarCollapsed
			}
		}
	}
	a.sidebarWidth.Set(width)
	a.sidebarCollapsed.Set(collapsed)
	a.savedSidebarWidth = width
	a.savedSidebarCollapsed = collapsed
}

func (a *App) rememberShellPrefs(width float32, collapsed bool) {
	width = clampSidebarWidth(width)
	if !a.shellPrefsLoaded {
		a.shellPrefsLoaded = true
		a.savedSidebarWidth = width
		a.savedSidebarCollapsed = collapsed
		return
	}
	if width == a.savedSidebarWidth && collapsed == a.savedSidebarCollapsed {
		return
	}
	a.savedSidebarWidth = width
	a.savedSidebarCollapsed = collapsed
	path := a.shellPrefsPath()
	if path == "" {
		return
	}
	a.scheduleShellPrefsWrite(path, shellPrefs{SidebarWidth: width, SidebarCollapsed: collapsed})
}

func (a *App) scheduleShellPrefsWrite(path string, prefs shellPrefs) {
	a.mu.Lock()
	a.prefsPersistSeq++
	seq := a.prefsPersistSeq
	if a.prefsPersistTimer != nil {
		a.prefsPersistTimer.Stop()
	}
	a.prefsPersistTimer = time.AfterFunc(180*time.Millisecond, func() {
		a.mu.Lock()
		stale := a.closed || seq != a.prefsPersistSeq
		a.mu.Unlock()
		if stale {
			return
		}
		_ = writeShellPrefs(path, prefs)
	})
	a.mu.Unlock()
}

func writeShellPrefs(path string, prefs shellPrefs) error {
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (a *App) toggleSidebar() {
	a.sidebarCollapsed.Set(!a.sidebarCollapsed.Peek())
	a.rememberShellPrefs(a.sidebarWidth.Peek(), a.sidebarCollapsed.Peek())
}

func (a *App) setSidebarCollapsed(collapsed bool) {
	a.sidebarCollapsed.Set(collapsed)
	a.rememberShellPrefs(a.sidebarWidth.Peek(), collapsed)
}
