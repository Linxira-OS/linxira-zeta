// SPDX-License-Identifier: Apache-2.0

package theme

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// LightTheme and DarkTheme implement a classic desktop-editor palette derived
// from VS Code Light+ and Dark+ respectively: a neutral chrome scale, one blue
// accent, and muted syntax-aware semantic colors. Every surface, panel and TSP
// node reads these tokens through s.Palette or the adaptive tokens in tokens.go,
// so both appearances stay consistent without local hex values.
func LightTheme() *ui.Theme {
	t := *ui.LightTheme()
	t.Background = s.Hex("#ffffff")
	t.Surface = s.Hex("#f3f3f3")
	t.SurfaceHover = s.Hex("#e8e8e8")
	t.SurfacePressed = s.Hex("#dcdcdc")
	t.Border = s.Hex("#e5e5e5")
	t.Text = s.Hex("#333333")
	t.TextMuted = s.Hex("#6a6a6a")
	t.Accent = s.Hex("#005fb8")
	t.AccentHover = s.Hex("#0068c9")
	t.AccentPressed = s.Hex("#004e96")
	t.AccentText = s.Hex("#ffffff")
	t.InactiveAccent = s.Hex("#8c8c8c")
	t.Danger = s.Hex("#cd3131")
	t.Warning = s.Hex("#8a6100")
	t.Success = s.Hex("#1a7f37")
	t.Selection = s.RGBA(0, 95, 184, 0.22)
	t.Focus = s.RGBA(0, 144, 241, 0.55)
	t.Scrollbar = s.RGBA(100, 100, 100, 0.38)
	t.BorderStrong = s.Hex("#c8c8c8")
	t.Inverse = s.Hex("#333333")
	t.InverseText = s.Hex("#ffffff")
	return &t
}

func DarkTheme() *ui.Theme {
	t := *ui.DarkTheme()
	t.Background = s.Hex("#1e1e1e")
	t.Surface = s.Hex("#252526")
	t.SurfaceHover = s.Hex("#2a2d2e")
	t.SurfacePressed = s.Hex("#37373d")
	t.Border = s.Hex("#3c3c3c")
	t.Text = s.Hex("#d4d4d4")
	t.TextMuted = s.Hex("#9d9d9d")
	t.Accent = s.Hex("#007acc")
	t.AccentHover = s.Hex("#1a8ad4")
	t.AccentPressed = s.Hex("#0062a3")
	t.AccentText = s.Hex("#ffffff")
	t.InactiveAccent = s.Hex("#6a6a6a")
	t.Danger = s.Hex("#f14c4c")
	t.Warning = s.Hex("#cca700")
	t.Success = s.Hex("#73c991")
	t.Selection = s.RGBA(0, 122, 204, 0.38)
	t.Focus = s.RGBA(0, 127, 212, 0.68)
	t.Scrollbar = s.RGBA(121, 121, 121, 0.42)
	t.BorderStrong = s.Hex("#5a5a5a")
	t.Inverse = s.Hex("#f3f3f3")
	t.InverseText = s.Hex("#1e1e1e")
	return &t
}
