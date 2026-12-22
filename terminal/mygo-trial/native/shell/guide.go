// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"runtime"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/guide"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// openHelp opens the embedded short user guide. The guide is available in
// English and Simplified Chinese and is also copied into the packaged payload.
func (a *App) openHelp() {
	a.helpOpen.Set(true)
}

// openAbout opens the About dialog with version and platform information.
func (a *App) openAbout() {
	if a.aboutOpen != nil {
		a.aboutOpen.Set(true)
	}
}

// registerWelcomeLanguageWatch makes the first-run language dropdown switch
// the whole shell immediately and persist app:language for the next launch.
func (a *App) registerWelcomeLanguageWatch() {
	if a.welcomeLangWatched || a.welcomeLang == nil {
		return
	}
	a.welcomeLangWatched = true
	ui.Watch(func() string { return a.welcomeLang.Get() }, func(tag, prev string) {
		tag = i18n.Resolve(tag)
		if tag == "" || i18n.Resolve(tag) == a.currentLocale() {
			return
		}
		a.applyLanguageSetting(tag)
		a.persistConfigValue("app:language", tag)
	})
}

func welcomeLanguageLocales() []string {
	// Keep the list here so adding a shipped locale to the catalog also adds
	// it to the first-run picker without inventing a separate UI registry.
	return []string{i18n.LocaleEnglish, i18n.LocaleChinese}
}

func welcomeLanguageName(tag string) string {
	if i18n.Resolve(tag) == i18n.LocaleChinese {
		return "简体中文"
	}
	return "English"
}

// persistConfigValue updates the in-memory settings snapshot and writes one
// setting through the ready WSH client. A not-yet-ready client leaves the
// in-memory value for the next config refresh instead of losing the choice.
func (a *App) persistConfigValue(key string, value any) {
	a.configMu.Lock()
	if a.configSettings == nil {
		a.configSettings = make(map[string]any)
	}
	a.configSettings[key] = value
	a.configMu.Unlock()
	rpc := a.rpcClient()
	if rpc == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = rpc.Call(ctx, "setconfig", map[string]any{key: value}, nil)
	}()
}

// dismissWelcome closes the welcome guide for this launch without suppressing
// it on the next launch. Escape and backdrop dismissal use the same behavior.
func (a *App) dismissWelcome() {
	if a.welcomeOpen != nil {
		a.welcomeOpen.Set(false)
	}
}

// suppressWelcome closes the welcome guide and persists "don't show again"
// immediately so the first-run guide stays hidden on later launches.
func (a *App) suppressWelcome() {
	if a.welcomeOpen != nil {
		a.welcomeOpen.Set(false)
	}
	a.markWelcomeSeen()
}

func welcomeSection(icon *ui.SVG, title, body string) ui.Element {
	return ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
		s.Gap(theme.SpaceSM),
	).Children(func() {
		ui.Icon(icon).Style(
			s.Width(theme.IconMD), s.Height(theme.IconMD),
			s.TextColor(s.Palette.Accent), s.NoShrink(true),
		)
		ui.Column().Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny), s.Align(s.Stretch),
		).Children(func() {
			ui.Text(title).Style(
				s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			ui.Text(body).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		})
	})
}

// renderWelcomeDialog mounts the first-run bilingual welcome/quick-guide
// dialog. It is opened once by ensureShellState for a fresh stored profile.
func (a *App) renderWelcomeDialog() {
	if a.welcomeOpen == nil {
		return
	}
	ui.Dialog(a.welcomeOpen, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(640)), s.MaxWidth(s.Percent(92)),
			s.Height(s.Px(460)), s.MaxHeight(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceMD),
			s.Padding(theme.SpaceXL), s.Background(theme.OverlayBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusXL), s.Shadow(theme.OverlayShadow),
		).Label(a.t(i18n.WelcomeTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Sparkle).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.Accent),
			)
			ui.Column().Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny),
			).Children(func() {
				ui.Text(a.t(i18n.WelcomeTitle)).Style(
					s.FontSize(theme.FontXL), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Text(a.t(i18n.WelcomeSubtitle)).Style(
					s.FontSize(theme.FontSM), muted, s.Wrap(true),
				)
			})
			ui.SelectNamed(a.welcomeLang, welcomeLanguageLocales(), welcomeLanguageName).
				Label(a.t(i18n.WelcomeLanguage)).
				Style(s.Width(s.Px(150)))
		})
		ui.ScrollView().Style(
			s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill),
		).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Gap(theme.SpaceMD), s.Align(s.Stretch),
				s.Padding(0, theme.SpaceTiny, 0, 0),
			).Children(func() {
				welcomeSection(widgets.Icons.Terminal, a.t(i18n.WelcomeTabsTitle), a.t(i18n.WelcomeTabsBody))
				welcomeSection(widgets.Icons.Workspace, a.t(i18n.WelcomePanesTitle), a.t(i18n.WelcomePanesBody))
				welcomeSection(widgets.Icons.Folder, a.t(i18n.WelcomeRailTitle), a.t(i18n.WelcomeRailBody))
				welcomeSection(widgets.Icons.Commit, a.t(i18n.WelcomeWorkspaceTitle), a.t(i18n.WelcomeWorkspaceBody))
				welcomeSection(widgets.Icons.Keyboard, a.t(i18n.WelcomeHelpTitle), a.t(i18n.WelcomeHelpBody))
			})
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Button(a.t(i18n.WelcomeStar)).OnClick(func() {
				_ = mygo.Shell.OpenExternal(defaultBrowserHomepage)
			})
			ui.Box().Style(s.Grow(1))
			ui.Button(a.t(i18n.WelcomeDontShowAgain)).OnClick(a.suppressWelcome)
			widgets.PrimaryButton(a.t(i18n.CommonClose), a.dismissWelcome)
		})
	})
}

// renderHelpDialog mounts the Help dialog in the current view.
func (a *App) renderHelpDialog() {
	ui.Dialog(a.helpOpen, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(820)), s.MaxWidth(s.Percent(92)),
			s.Height(s.Px(580)), s.MaxHeight(s.Percent(90)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusXL),
		).Label(guide.TitleForLanguage(guide.LanguageForIndex(a.helpLang.Peek())))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(func() string {
				return guide.TitleForLanguage(guide.LanguageForIndex(a.helpLang.Get()))
			}).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			ui.Button(a.t(i18n.MenuAbout)).OnClick(func() {
				a.helpOpen.Set(false)
				a.openAbout()
			})
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { a.helpOpen.Set(false) })
		})
		ui.Segmented(a.helpLang, "English", "简体中文").
			Label(a.t(i18n.GuideLanguage)).
			Style(s.Width(s.Px(210)))
		ui.Dynamic(func() {
			md := panels.NewMarkdownView(guide.ForIndex(a.helpLang.Get()), func(raw string) {
				if ui.SafeToOpen(raw) {
					_ = mygo.Shell.OpenExternal(raw)
				}
			})
			md.View().Style(s.Grow(1), s.MinHeight(s.Px(0)))
		})
	})
}

// renderHelpBlock renders the user guide inline as a native block view.
func (a *App) renderHelpBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.blockTitleText(snap, block.OID)
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, "")
		ui.Dynamic(func() {
			_ = a.locale.Get()
			md := panels.NewMarkdownView(guide.ForLanguage(a.currentLocale()), func(raw string) {
				if ui.SafeToOpen(raw) {
					_ = mygo.Shell.OpenExternal(raw)
				}
			})
			md.View().Style(s.Grow(1), s.MinHeight(s.Px(0)))
		})
	})
}

// renderTipsBlock renders a native quick-tips page with the current shortcuts.
func (a *App) renderTipsBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.blockTitleText(snap, block.OID)
	shortcutRows := [][2]string{
		{a.t(i18n.MenuNewTab), "Ctrl+T"},
		{a.t(i18n.MenuNewBlock), "Ctrl+N"},
		{a.t(i18n.MenuNewWorkspace), "Ctrl+Shift+N"},
		{a.t(i18n.MenuSplitRight), "Ctrl+D"},
		{a.t(i18n.MenuSplitDown), "Ctrl+Shift+D"},
		{a.t(i18n.MenuMagnifyPane), "Ctrl+M"},
		{a.t(i18n.MenuClosePane), "Ctrl+W"},
		{a.t(i18n.MenuCloseTab), "Ctrl+Shift+W"},
		{a.t(i18n.MenuRenameTab), "F2"},
		{a.t(i18n.MenuNextTab), "Ctrl+Tab"},
		{a.t(i18n.MenuPreviousTab), "Ctrl+Shift+Tab"},
		{a.t(i18n.MenuRefocus), "Ctrl+I"},
		{a.t(i18n.MenuSwitchConnection), "Ctrl+G"},
		{a.t(i18n.TipsSplitChord), "Ctrl+Shift+S + arrow"},
		{a.t(i18n.TerminalClear), "Ctrl+K"},
		{a.t(i18n.MenuSettings), "Ctrl+,"},
		{a.t(i18n.MenuUserGuide), "F1"},
	}
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.TipsSubtitle))
		ui.ScrollView().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0))).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.MaxWidth(theme.SettingsMaxWidth),
				s.Padding(theme.SpaceLG, theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
			).Children(func() {
				widgets.SectionLabel(a.t(i18n.TipsShortcuts))
				for _, row := range shortcutRows {
					ui.Row().Style(
						s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
					).Children(func() {
						ui.Text(row[0]).Style(s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM), s.Wrap(true))
						ui.Text(row[1]).Style(s.FontSize(theme.FontSM), muted, s.SingleLine(true))
					})
				}
				widgets.SectionLabel(a.t(i18n.TipsEveryday))
				for _, key := range []i18n.Key{i18n.TipsTabMenu, i18n.TipsSettings, i18n.TipsHelp} {
					ui.Text(a.t(key)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
				}
			})
		})
	})
}

// renderAboutDialog mounts the About dialog with the app version.
func (a *App) renderAboutDialog() {
	ui.Dialog(a.aboutOpen, func(panel ui.Element) {
		version, buildTime := a.versionInfo()
		panel.Style(
			s.Width(s.Px(480)), s.MaxWidth(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.AboutTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.AboutTitle)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { a.aboutOpen.Set(false) })
		})
		ui.Text(a.t(i18n.AppName)).Style(s.FontSize(theme.FontMD), s.FontWeight(s.Semibold))
		ui.Text(a.tf(i18n.AboutVersionFormat, version)).Style(s.FontSize(theme.FontSM))
		if buildTime != "" {
			ui.Text(a.tf(i18n.AboutBuildTimeFormat, buildTime)).Style(s.FontSize(theme.FontSM), muted)
		}
		ui.Text(a.t(i18n.AboutDescription)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		ui.Text(a.tf(i18n.AboutPlatformFormat, runtime.GOOS+"/"+runtime.GOARCH)).Style(s.FontSize(theme.FontSM), muted)
		ui.Text(a.tf(i18n.AboutGoFormat, runtime.Version())).Style(s.FontSize(theme.FontSM), muted)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Button(a.t(i18n.AboutDocumentation)).OnClick(func() {
				_ = mygo.Shell.OpenExternal("https://linxira-os.github.io/zh/docs/")
			})
			ui.Button(a.t(i18n.AboutGitHub)).OnClick(func() {
				_ = mygo.Shell.OpenExternal("https://github.com/Linxira-OS/linxira-zeta")
			})
		})
	})
}
