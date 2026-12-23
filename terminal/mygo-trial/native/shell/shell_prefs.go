// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// shellPrefs is the persisted shell-ui.json state. Sidebar fields are kept so
// files written by older builds round-trip without losing data even though the
// left sidebar is gone; WelcomeSeen records that the user chose "Don't show
// again" for the first-run guide on this profile.
type shellPrefs struct {
	SidebarWidth     float32 `json:"sidebarWidth,omitempty"`
	SidebarCollapsed bool    `json:"sidebarCollapsed,omitempty"`
	WelcomeSeen      bool    `json:"welcomeSeen,omitempty"`
}

func (a *App) shellPrefsPath() string {
	if a.StorageDir == "" {
		return ""
	}
	return filepath.Join(a.StorageDir, "shell-ui.json")
}

// ensureShellState loads persisted shell UI state once before the root view
// binds. A fresh stored profile without welcomeSeen opens the welcome guide.
func (a *App) ensureShellState() {
	if a.shellPrefsLoaded {
		return
	}
	a.shellPrefsLoaded = true
	prefs := shellPrefs{}
	if path := a.shellPrefsPath(); path != "" {
		if data, err := os.ReadFile(path); err == nil {
			_ = json.Unmarshal(data, &prefs)
		}
	}
	a.savedShellPrefs = prefs
	a.welcomeSeen = prefs.WelcomeSeen
	if a.sidebarCollapsed != nil {
		a.sidebarCollapsed.Set(false)
	}
	if !a.welcomeSeen && a.shellPrefsPath() != "" && a.welcomeOpen != nil {
		a.welcomeOpen.Set(true)
	}
}

// markWelcomeSeen persists the first-run welcome dismissal immediately so a
// fresh profile sees the guide only once even if the app exits right after.
func (a *App) markWelcomeSeen() {
	if a == nil {
		return
	}
	if a.welcomeSeen && a.savedShellPrefs.WelcomeSeen {
		return
	}
	a.welcomeSeen = true
	prefs := a.savedShellPrefs
	prefs.WelcomeSeen = true
	a.savedShellPrefs = prefs
	if path := a.shellPrefsPath(); path != "" {
		_ = writeShellPrefs(path, prefs)
	}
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

// toggleSidebar and setSidebarCollapsed stay for the legacy sidebar-mode
// helpers in git_integration.go; the left sidebar itself is no longer shown.
func (a *App) toggleSidebar() {
	if a.sidebarCollapsed == nil {
		return
	}
	a.setSidebarCollapsed(!a.sidebarCollapsed.Peek())
}

func (a *App) setSidebarCollapsed(collapsed bool) {
	if a.sidebarCollapsed != nil {
		a.sidebarCollapsed.Set(collapsed)
	}
}
