// SPDX-License-Identifier: Apache-2.0

package shell

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func (a *App) renderBrowserBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	mgr := a.browserAutomation()
	if mgr == nil {
		ui.Column().Style(blockContentStyle, s.Padding(theme.SpaceXL)).Children(func() {
			ui.Text("Browser surface unavailable").Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
			ui.Text("The native window is not ready.").Style(muted, s.FontSize(theme.FontSM))
		})
		return
	}
	initialURL := ""
	if u, ok := block.Meta["url"].(string); ok {
		initialURL = u
	}
	ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch)).Children(func() {
		mgr.ViewURL(block.OID, initialURL).Style(s.Width(s.Fill), s.Height(s.Fill))
	})
}
