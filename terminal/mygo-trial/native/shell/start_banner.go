// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"path/filepath"
	"strconv"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var (
	// startBannerStyle is the one-row project identity strip above the empty
	// workspace placeholder: a fixed 32px row that clips instead of growing.
	startBannerStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ControlLG), s.Padding(0, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.InsetBg), s.NoShrink(true), s.Overflow(s.Clip),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	)
	startBannerNameStyle = s.Of(
		s.MaxWidth(s.Percent(45)), s.FontSize(theme.FontSM),
		s.FontWeight(s.Semibold), s.SingleLine(true),
	)
	startBannerGitStyle = s.Of(
		s.Shrink(1), s.MinWidth(s.Px(0)), s.MaxWidth(s.Percent(55)),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		s.Overflow(s.Clip),
	)
	startBannerBranchStyle = s.Of(
		s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
		s.FontWeight(s.Medium), s.SingleLine(true),
	)
	startBannerNoteStyle = s.Of(
		s.NoShrink(true), s.FontSize(theme.FontXS), theme.TextMuted, s.SingleLine(true),
	)
)

// startBannerProject names the project the start surface belongs to: the
// workspace's stored name, else the directory name of the root the Files tree
// and Git views inspect.
func (a *App) startBannerProject(dir string) string {
	if name := strings.TrimSpace(a.currentWorkspaceName()); name != "" {
		return name
	}
	dir = strings.TrimSpace(dir)
	if base := filepath.Base(dir); base != "" && base != "." && base != string(filepath.Separator) {
		return base
	}
	return a.t(i18n.WorkspaceFallbackName)
}

// compactGitCounts renders the working tree's counts as the start screen's
// Git chip does: `*2 +1 ?3` for unstaged, staged and untracked.
func compactGitCounts(st gitops.Status) string {
	parts := make([]string, 0, 3)
	if st.Unstaged > 0 {
		parts = append(parts, "*"+strconv.Itoa(st.Unstaged))
	}
	if st.Staged > 0 {
		parts = append(parts, "+"+strconv.Itoa(st.Staged))
	}
	if st.Untracked > 0 {
		parts = append(parts, "?"+strconv.Itoa(st.Untracked))
	}
	return strings.Join(parts, " ")
}

// startBannerGit is the Git half of the banner. unknown is true while the
// first read of the directory is in flight, or when it failed, so the banner
// shows the project alone instead of claiming the workspace is not a
// repository.
type startBannerGit struct {
	branch  string
	counts  string
	repo    bool
	unknown bool
}

func startBannerGitFor(st gitops.Status, loading, failed bool, dir string) startBannerGit {
	if strings.TrimSpace(dir) == "" || failed {
		return startBannerGit{unknown: true}
	}
	if !st.IsRepo {
		return startBannerGit{unknown: loading}
	}
	return startBannerGit{
		branch: strings.TrimSpace(st.Branch),
		counts: compactGitCounts(st),
		repo:   true,
	}
}

// renderStartBanner is the project identity the native start surface shows:
// the workspace (or root directory) name and the working tree's branch and
// counts. The guest's TSP start screen carries its own footer; this is the
// native shell's equivalent for the empty-workspace surface, so both start
// surfaces name the project they would open a terminal in.
func (a *App) renderStartBanner(dir string) {
	ui.Dynamic(func() {
		a.ensureGitDir(dir)
		st := a.gitStatus.Get()
		loading := a.gitLoading.Get()
		failed := a.gitError.Get() != ""
		git := startBannerGitFor(st, loading, failed, dir)
		tone := theme.ToneSuccess
		tooltip := strings.TrimSpace(dir)
		if git.counts != "" {
			tone = theme.ToneWarning
			counts := a.tf(i18n.GitCountsFmt, st.Staged, st.Unstaged, st.Untracked)
			if tooltip != "" {
				counts += " · " + tooltip
			}
			tooltip = counts
		}
		ui.Row().Style(startBannerStyle).Role(ui.RoleStatus).
			Label(a.t(i18n.ChromeStartBannerLabel)).Tooltip(tooltip).Children(func() {
			ui.Icon(widgets.Icons.Workspace).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(s.Palette.Accent), s.NoShrink(true),
			)
			project := a.startBannerProject(dir)
			ui.Text(project).Style(startBannerNameStyle).
				Label(a.tf(i18n.ChromeStartBannerProjectFmt, project))
			switch {
			case git.repo:
				ui.Text("·").Style(startBannerNoteStyle)
				ui.Row().Style(startBannerGitStyle).Children(func() {
					ui.Icon(widgets.Icons.Commit).Style(
						s.Width(theme.IconXS), s.Height(theme.IconXS),
						s.TextColor(theme.ToneText(tone)), s.NoShrink(true),
					)
					branch := git.branch
					if branch == "" {
						branch = a.t(i18n.GitDetachedHead)
					}
					ui.Text(branch).Style(
						startBannerBranchStyle, s.TextColor(theme.ToneText(tone)),
					)
					if git.counts != "" {
						ui.Text(git.counts).Style(
							s.NoShrink(true), s.FontSize(theme.FontXS),
							s.TextColor(theme.ToneText(theme.ToneWarning)), s.SingleLine(true),
						)
					}
				})
			case !git.unknown:
				ui.Text(a.t(i18n.ChromeStartBannerNoRepo)).Style(startBannerNoteStyle)
			}
		})
	})
}

// renderStartSurface is the start surface: the project banner over the empty
// workspace placeholder. It fills the room the chrome leaves and clips, so the
// banner's project and branch stay readable at 360px instead of a long
// branch or path pushing the placeholder out of the pane.
func (a *App) renderStartSurface(title, description string) {
	dir := a.workspaceDir()
	ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Overflow(s.Clip),
	).Children(func() {
		a.renderStartBanner(dir)
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)),
		).Children(func() {
			widgets.EmptyState(title, description)
		})
	})
}
