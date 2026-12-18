// SPDX-License-Identifier: Apache-2.0

package theme

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// LightTheme and DarkTheme are Zeta Terminal's own appearance themes. They
// replace MyGo's stock blue/green defaults and the legacy logo cyan/coral
// gradient with a restrained ink/slate neutral scale and one periwinkle-blue
// accent. Semantic colors stay muted so success/warning/error remain legible
// without competing with the chrome.
func LightTheme() *ui.Theme {
	t := *ui.LightTheme()
	t.Background = s.Hex("#fbfcfe")
	t.Surface = s.Hex("#f2f4f9")
	t.SurfaceHover = s.Hex("#e7ebf4")
	t.SurfacePressed = s.Hex("#dce2ef")
	t.Border = s.Hex("#d4dbe9")
	t.Text = s.Hex("#171b26")
	t.TextMuted = s.Hex("#667085")
	t.Accent = s.Hex("#4f6ef7")
	t.AccentHover = s.Hex("#405fe6")
	t.AccentPressed = s.Hex("#334fc8")
	t.AccentText = s.Hex("#ffffff")
	t.InactiveAccent = s.Hex("#8a93a6")
	t.Danger = s.Hex("#d6455d")
	t.Warning = s.Hex("#b76e00")
	t.Success = s.Hex("#278a68")
	t.Selection = s.RGBA(79, 110, 247, 0.22)
	t.Focus = s.RGBA(79, 110, 247, 0.52)
	t.Scrollbar = s.RGBA(23, 27, 38, 0.28)
	t.BorderStrong = s.Hex("#b9c4d9")
	t.Inverse = s.Hex("#1b2030")
	t.InverseText = s.Hex("#f7f9fe")
	return &t
}

func DarkTheme() *ui.Theme {
	t := *ui.DarkTheme()
	t.Background = s.Hex("#0f1117")
	t.Surface = s.Hex("#151924")
	t.SurfaceHover = s.Hex("#1b2030")
	t.SurfacePressed = s.Hex("#232a3d")
	t.Border = s.Hex("#2c3346")
	t.Text = s.Hex("#e9edf7")
	t.TextMuted = s.Hex("#919bb1")
	t.Accent = s.Hex("#8aa4ff")
	t.AccentHover = s.Hex("#a6baff")
	t.AccentPressed = s.Hex("#738ff5")
	t.AccentText = s.Hex("#0f1117")
	t.InactiveAccent = s.Hex("#5e6981")
	t.Danger = s.Hex("#f07186")
	t.Warning = s.Hex("#e6b450")
	t.Success = s.Hex("#63c7a1")
	t.Selection = s.RGBA(138, 164, 255, 0.30)
	t.Focus = s.RGBA(138, 164, 255, 0.60)
	t.Scrollbar = s.RGBA(233, 237, 247, 0.28)
	t.BorderStrong = s.Hex("#46516b")
	t.Inverse = s.Hex("#eef2ff")
	t.InverseText = s.Hex("#12151f")
	return &t
}
