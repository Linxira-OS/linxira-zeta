// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const defaultBrowserHomepage = "https://github.com/Linxira-OS/linxira-zeta"

func (a *App) browserHomepage() string {
	if home := strings.TrimSpace(a.configString("web:defaulturl")); home != "" {
		return home
	}
	return defaultBrowserHomepage
}

// browserSearchTemplate uses the configured template when it is custom, but
// applies the locale default when the setting is still the built-in Google
// template: Chinese opens Bing search, English opens Google.
func (a *App) browserSearchTemplate() string {
	const google = "https://www.google.com/search?q={query}"
	const bing = "https://www.bing.com/search?q={query}"
	configured := strings.TrimSpace(a.configString("web:defaultsearch"))
	if configured == "" || configured == google {
		if i18n.Resolve(a.currentLocale()) == i18n.LocaleChinese {
			return bing
		}
		return google
	}
	return configured
}

func (a *App) renderBrowserBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	initialURL := a.browserHomepage()
	if u, ok := block.Meta["url"].(string); ok && strings.TrimSpace(u) != "" {
		initialURL = strings.TrimSpace(u)
	}
	mgr := a.browserAutomation()
	if mgr == nil {
		ui.Column().Style(blockContentStyle, s.Padding(theme.SpaceXL)).Children(func() {
			a.renderBrowserToolbar(snap, block)
			ui.Text("Browser surface unavailable").Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
			ui.Text("The native window is not ready.").Style(muted, s.FontSize(theme.FontSM))
		})
		return
	}
	ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch)).Children(func() {
		a.renderBrowserToolbar(snap, block)
		mgr.ViewURLWithSearch(block.OID, initialURL, a.browserSearchTemplate()).Style(s.Width(s.Fill), s.Height(s.Fill))
	})
}

func (a *App) renderBrowserToolbar(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.blockTitleText(snap, block.OID)
	widgets.Toolbar(func() {
		ui.Icon(widgets.Icons.Globe).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM),
			s.TextColor(s.Palette.Accent),
		)
		ui.Text(title).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
			s.FontWeight(s.Medium), s.SingleLine(true),
		)
		widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() {
			a.closeBlockByID(block.OID)
		})
	})
}
