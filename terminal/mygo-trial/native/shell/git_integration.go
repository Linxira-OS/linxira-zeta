// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

func equalGitStatus(a, b gitops.Status) bool {
	if a.IsRepo != b.IsRepo || a.Root != b.Root || a.Branch != b.Branch || a.Upstream != b.Upstream ||
		a.Ahead != b.Ahead || a.Behind != b.Behind || a.Staged != b.Staged || a.Unstaged != b.Unstaged ||
		a.Untracked != b.Untracked || a.LastCommit != b.LastCommit || len(a.Changes) != len(b.Changes) {
		return false
	}
	for i := range a.Changes {
		if a.Changes[i] != b.Changes[i] {
			return false
		}
	}
	return true
}

func equalBranches(a, b []gitops.Branch) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalCommits(a, b []gitops.Commit) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].OID != b[i].OID || a[i].Subject != b[i].Subject || len(a[i].Refs) != len(b[i].Refs) {
			return false
		}
		for j := range a[i].Refs {
			if a[i].Refs[j] != b[i].Refs[j] {
				return false
			}
		}
	}
	return true
}

// workspaceDir resolves the directory the terminal's file tree and git views
// should inspect. It delegates to activeFilesRoot, which uses the first local
// terminal block in the tab's layout order (not the focused block).
func (a *App) workspaceDir() string {
	return a.activeFilesRoot()
}

func paneActiveBlock(block *wavesrv.Block) string {
	if block == nil {
		return ""
	}
	if active, ok := block.Meta["pane:active"].(string); ok && active != "" {
		return active
	}
	if len(block.SubBlockIDs) > 0 {
		return block.SubBlockIDs[0]
	}
	return ""
}

func blockMetaDir(meta map[string]any) string {
	if meta == nil {
		return ""
	}
	for _, key := range []string{"cmd:cwd", "cwd", "path"} {
		if value, ok := meta[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	if value, ok := meta["file"].(string); ok && strings.TrimSpace(value) != "" {
		path := strings.TrimSpace(value)
		if info, err := os.Stat(path); err == nil && info.IsDir() {
			return path
		}
		return filepath.Dir(path)
	}
	return ""
}

func (a *App) setSidebarMode(mode string) {
	if a.sidebarMode == nil {
		return
	}
	a.sidebarMode.Set(mode)
	if a.sidebarCollapsed != nil && a.sidebarCollapsed.Peek() {
		a.sidebarCollapsed.Set(false)
	}
	a.ensureSidebarTree()
	a.ensureGitForWorkspace()
}

func (a *App) toggleSidebarMode(mode string) {
	if a.sidebarMode != nil && a.sidebarMode.Peek() == mode && a.sidebarCollapsed != nil && !a.sidebarCollapsed.Peek() {
		a.toggleSidebar()
		return
	}
	a.setSidebarMode(mode)
}

func (a *App) ensureSidebarTree() {
	if a.sidebarMode == nil || a.sidebarMode.Peek() != "files" {
		return
	}
	root := a.workspaceDir()
	if root == "" || (a.sidebarTree != nil && a.sidebarTreeRoot == root) {
		return
	}
	a.sidebarTreeRoot = root
	a.sidebarTree = panels.NewFileTree(root, func(selected string, isDir bool) {
		if !isDir {
			a.openTreeFile(selected)
		}
	})
}

// openTreeFile chooses the native MyGo preview for rich formats and opens
// source/text files in zetaide when available, falling back to native preview.
func (a *App) openTreeFile(path string) {
	ext := strings.ToLower(filepath.Ext(path))
	switch ext {
	case ".md", ".markdown", ".mdown", ".diff", ".patch", ".csv", ".tsv", ".png", ".jpg", ".jpeg", ".gif":
		a.openNativePreview(path)
		return
	}
	if a.openInZetaIDE(path) {
		return
	}
	a.openNativePreview(path)
}

func (a *App) openNativePreview(path string) {
	a.createBlockWithTarget("", "", map[string]any{"view": "preview", "file": path})
}

func (a *App) openInZetaIDE(path string) bool {
	exeDir := ""
	if exe, err := os.Executable(); err == nil {
		exeDir = filepath.Dir(exe)
	}
	bin := findZetaIDEBinary(exeDir, exec.LookPath)
	if bin == "" {
		return false
	}
	a.createBlockWithTarget("", "", map[string]any{
		"view":       "term",
		"controller": "cmd",
		"cmd":        bin,
		"cmd:shell":  false,
		"cmd:args":   []string{path},
		"cmd:cwd":    filepath.Dir(path),
	})
	return true
}

// findZetaIDEBinary returns the bundled zetaide beside the current executable
// first (packaging places zetaide.exe/zetaide there), falling back to PATH.
func findZetaIDEBinary(exeDir string, lookPath func(string) (string, error)) string {
	names := []string{"zetaide", "zetaide.exe"}
	if runtime.GOOS == "windows" {
		names = []string{"zetaide.exe", "zetaide"}
	}
	if strings.TrimSpace(exeDir) != "" {
		for _, name := range names {
			candidate := filepath.Join(exeDir, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	if lookPath != nil {
		if bin, err := lookPath("zetaide"); err == nil && strings.TrimSpace(bin) != "" {
			return strings.TrimSpace(bin)
		}
	}
	return ""
}

func (a *App) ensureGitForWorkspace() {
	a.ensureGitDir(a.workspaceDir())
}

// ensureGitDir points the one git status signal at dir, reading it once when
// the directory changed. The Git dock and the start banner share the signal,
// so neither starts a second git process for the same working tree.
func (a *App) ensureGitDir(dir string) {
	if a.gitStatus == nil {
		return
	}
	dir = strings.TrimSpace(dir)
	if dir == "" || dir == a.gitDir {
		return
	}
	a.gitDir = dir
	a.refreshGit()
}

func (a *App) gitAsync(fn func(ctx context.Context)) {
	seq := a.gitRefreshSeq + 1
	a.gitRefreshSeq = seq
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		fn(ctx)
	}()
}

func (a *App) refreshGit() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitLoading.Set(true)
	a.gitError.Set("")
	a.gitAsync(func(ctx context.Context) {
		st, err := a.gitService.Status(ctx, dir)
		if err != nil {
			a.post(func() {
				a.gitLoading.Set(false)
				a.gitError.Set(err.Error())
			})
			return
		}
		var branches []gitops.Branch
		var commits []gitops.Commit
		if st.IsRepo {
			branches, _ = a.gitService.Branches(ctx, st.Root)
			commits, _ = a.gitService.Log(ctx, st.Root, 80)
		}
		a.post(func() {
			a.gitLoading.Set(false)
			a.gitStatus.Set(st)
			a.gitBranches.Set(branches)
			a.gitLog.Set(commits)
			if len(commits) > 0 && a.gitSelectedCommit.Peek() == "" {
				a.gitSelectedCommit.Set(commits[0].OID)
			}
		})
	})
}

func (a *App) loadWorkingDiff(path string, staged bool) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitDiffPath.Set(path)
	a.gitDiffStaged.Set(staged)
	a.gitPaneTab.Set("diff")
	a.gitPaneOpen.Set(true)
	a.gitAsync(func(ctx context.Context) {
		diff, err := a.gitService.Diff(ctx, dir, path, staged, "")
		a.post(func() {
			if err != nil {
				a.gitError.Set(err.Error())
				return
			}
			a.gitDiff.Set(diff)
		})
	})
}

func (a *App) loadCommitDiff(oid string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" || strings.TrimSpace(oid) == "" {
		return
	}
	a.gitSelectedCommit.Set(oid)
	a.gitPaneTab.Set("history")
	a.gitPaneOpen.Set(true)
	a.gitAsync(func(ctx context.Context) {
		diff, err := a.gitService.Diff(ctx, dir, "", false, oid)
		a.post(func() {
			if err != nil {
				a.gitError.Set(err.Error())
				return
			}
			a.gitDiff.Set(diff)
		})
	})
}

func (a *App) stagePath(path string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Stage(ctx, dir, path); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.refreshGit()
	})
}

func (a *App) unstagePath(path string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Unstage(ctx, dir, path); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.refreshGit()
	})
}

func (a *App) stageAll() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Stage(ctx, dir); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.refreshGit()
	})
}

func (a *App) unstageAll() {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Unstage(ctx, dir); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.refreshGit()
	})
}

func (a *App) commitChanges() {
	dir := strings.TrimSpace(a.gitDir)
	message := strings.TrimSpace(a.gitCommitMessage.Peek())
	if dir == "" || message == "" {
		a.gitError.Set(a.t(i18n.GitCommitMessageRequired))
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if _, err := a.gitService.Commit(ctx, dir, message); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitCommitMessage.Set("")
			a.gitError.Set("")
		})
		a.refreshGit()
	})
}

func (a *App) checkoutBranch(name string) {
	dir := strings.TrimSpace(a.gitDir)
	if dir == "" || strings.TrimSpace(name) == "" {
		return
	}
	a.gitAsync(func(ctx context.Context) {
		if err := a.gitService.Checkout(ctx, dir, name); err != nil {
			a.post(func() { a.gitError.Set(err.Error()) })
			return
		}
		a.post(func() {
			a.gitPaneTab.Set("history")
			a.gitPaneOpen.Set(true)
		})
		a.refreshGit()
	})
}

func (a *App) toggleGitPane(tab string) {
	if a.gitPaneOpen.Peek() && a.gitPaneTab.Peek() == tab {
		a.gitPaneOpen.Set(false)
		return
	}
	a.gitPaneTab.Set(tab)
	a.gitPaneOpen.Set(true)
	a.ensureGitForWorkspace()
}

func (a *App) renderSidebarModes() {
	modes := []struct {
		id   string
		icon *ui.SVG
		key  i18n.Key
	}{
		{"worktree", widgets.Icons.Commit, i18n.ChromeSidebarWorktree},
		{"files", widgets.Icons.File, i18n.ChromeSidebarFiles},
		{"branches", widgets.Icons.Workspace, i18n.ChromeSidebarBranches},
		{"workspaces", widgets.Icons.Folder, i18n.ChromeSidebarWorkspaces},
	}
	ui.Row().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
	).Children(func() {
		for _, mode := range modes {
			mode := mode
			ui.Dynamic(func() {
				active := a.sidebarMode.Get() == mode.id
				style := s.Of(
					s.Grow(1), s.Height(theme.ControlMD), s.Radius(theme.RadiusSM),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
					s.Cursor(s.CursorPointer), s.TextColor(s.Palette.TextMuted),
					s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
				)
				if active {
					style = s.Of(style, s.Background(theme.SmallTabActiveBg), s.TextColor(theme.SmallTabActiveText))
				}
				ui.Row().Style(style).Label(a.t(mode.key)).Tooltip(a.t(mode.key)).OnClick(func() {
					a.setSidebarMode(mode.id)
				}).Children(func() {
					ui.Icon(mode.icon).Style(s.Width(theme.IconSM), s.Height(theme.IconSM))
				})
			})
		}
	})
}

func (a *App) renderFilesSidebar() {
	ui.Dynamic(func() {
		_ = a.Snapshot.Get()
		_ = a.focusedNode.Get()
		a.ensureSidebarTree()
		root := a.workspaceDir()
		if root == "" {
			widgets.EmptyState(a.t(i18n.ChromeFileTree), a.t(i18n.GitNotRepo))
			return
		}
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Text(root).Style(
				s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS, theme.SpaceSM),
				s.SingleLine(true),
			)
			if a.sidebarTree != nil {
				a.sidebarTree.View().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
			}
		})
	})
}

func (a *App) renderWorktreeSidebar() {
	ui.Dynamic(func() {
		a.ensureGitForWorkspace()
		st := a.gitStatus.Get()
		if a.gitError.Get() != "" && !st.IsRepo {
			ui.Column().Style(s.Padding(theme.SpaceSM), s.Gap(theme.SpaceSM)).Children(func() {
				ui.Text(a.gitError.Get()).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
				)
				ui.Button(a.t(i18n.GitRefresh)).OnClick(a.refreshGit)
			})
			return
		}
		ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				branch := st.Branch
				if branch == "" {
					branch = a.t(i18n.GitDetachedHead)
				}
				ui.Icon(widgets.Icons.Commit).Style(s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(s.Palette.Accent))
				ui.Text(branch).Style(s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true))
				widgets.CompactIconButton(widgets.Icons.Workspace, a.t(i18n.GitBranchSwitch), func() {
					a.setSidebarMode("branches")
				})
				widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.GitRefresh), a.refreshGit)
			})
			if st.LastCommit != "" {
				ui.Row().Style(
					s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
					s.Hover(s.Background(s.Palette.SurfaceHover)), s.Cursor(s.CursorPointer),
				).OnClick(func() {
					commits := a.gitLog.Peek()
					if len(commits) > 0 {
						a.loadCommitDiff(commits[0].OID)
					} else {
						a.toggleGitPane("history")
					}
				}).Children(func() {
					ui.Text(st.LastCommit).Style(s.Grow(1), s.FontSize(theme.FontXS), muted, s.SingleLine(true))
				})
			}
			if st.IsRepo {
				ui.Row().Style(
					s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
				).Children(func() {
					ui.Text(a.tf(i18n.GitCountsFmt, st.Staged, st.Unstaged, st.Untracked)).Style(
						s.Grow(1), s.FontSize(theme.FontXS), muted,
					)
					widgets.CompactIconButton(widgets.Icons.Check, a.t(i18n.GitStageAll), a.stageAll)
					widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.GitUnstageAll), a.unstageAll)
				})
			}
			if !st.IsRepo {
				widgets.EmptyState(a.t(i18n.GitWorktreeTitle), a.t(i18n.GitNotRepo))
			} else {
				ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill)).Children(func() {
					ui.Column().Style(s.Width(s.Fill), s.Align(s.Stretch)).Children(func() {
						if len(st.Changes) == 0 {
							ui.Text(a.t(i18n.GitNoChanges)).Style(
								s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted,
							)
							return
						}
						for _, change := range st.Changes {
							change := change
							ui.Row().Style(s.Of(
								s.Width(s.Fill), s.Height(theme.FileRowHeight), s.Padding(0, theme.SpaceSM),
								s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
								s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
							)).OnClick(func() {
								a.loadWorkingDiff(change.Path, change.Staged && !change.Unstaged)
							}).Children(func() {
								ui.Box().Style(s.Width(theme.ControlSM), s.Align(s.Center), s.Justify(s.Center)).Children(func() {
									widgets.CompactIconButton(widgets.Icons.Check, a.t(i18n.GitStageAll), func() {
										if change.Staged && !change.Unstaged {
											a.unstagePath(change.Path)
										} else {
											a.stagePath(change.Path)
										}
									})
								})
								ui.Text(change.Status).Style(
									s.Width(14), s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
									s.TextColor(func() s.Color {
										if change.Untracked {
											return s.Palette.Success
										}
										if change.Staged {
											return s.Palette.Accent
										}
										return s.Palette.Warning
									}()),
								)
								ui.Text(change.Path).Style(
									s.Grow(1), s.FontSize(theme.FontSM), s.SingleLine(true), s.MinWidth(s.Px(0)),
								)
							})
						}
					})
				})
			}
			ui.Column().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
				s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(theme.BorderSubtle),
			).Children(func() {
				area := ui.TextArea(a.gitCommitMessage).
					Placeholder(a.t(i18n.GitCommitPlaceholder)).
					Lines(2, 5).
					Style(s.Width(s.Fill), s.FontSize(theme.FontSM), s.Padding(theme.SpaceXS), s.Radius(theme.RadiusSM),
						s.Background(s.Palette.Surface), s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border))
				area.OnChange(func() { a.gitError.Set("") })
				ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM)).Children(func() {
					if msg := a.gitError.Get(); msg != "" {
						ui.Text(msg).Style(s.Grow(1), s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.SingleLine(true))
					} else {
						ui.Box().Style(s.Grow(1))
					}
					widgets.PrimaryButton(a.t(i18n.GitCommit), a.commitChanges)
				})
			})
		})
	})
}

func (a *App) renderBranchesSidebar() {
	ui.Dynamic(func() {
		a.ensureGitForWorkspace()
		branches := a.gitBranches.Get()
		filter := strings.ToLower(strings.TrimSpace(a.gitBranchFilter.Get()))
		shown := make([]gitops.Branch, 0, len(branches))
		for _, branch := range branches {
			if filter == "" || strings.Contains(strings.ToLower(branch.Name+" "+branch.Subject+" "+branch.Upstream), filter) {
				shown = append(shown, branch)
			}
		}
		ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Row().Style(s.Padding(theme.SpaceXS, theme.SpaceSM)).Children(func() {
				ui.TextInput(a.gitBranchFilter).
					Placeholder(a.t(i18n.GitBranchFilterPlaceholder)).
					Style(s.Width(s.Fill), s.FontSize(theme.FontSM))
			})
			ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill)).Children(func() {
				ui.Column().Style(s.Width(s.Fill), s.Align(s.Stretch)).Children(func() {
					if len(shown) == 0 {
						ui.Text(a.t(i18n.GitNoBranches)).Style(s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted)
						return
					}
					for _, branch := range shown {
						branch := branch
						ui.Row().Style(s.Of(
							s.Width(s.Fill), s.Height(theme.FileRowHeight), s.Padding(0, theme.SpaceSM),
							s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
							s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
							s.Dynamic(func() s.Attr {
								if branch.Current {
									return s.Background(theme.SmallTabActiveBg)
								}
								return s.Attr{}
							}()),
						)).OnClick(func() {
							if branch.Current {
								if commits := a.gitLog.Peek(); len(commits) > 0 {
									a.loadCommitDiff(commits[0].OID)
								} else {
									a.toggleGitPane("history")
								}
								return
							}
							a.checkoutBranch(branch.Name)
						}).Children(func() {
							ui.Icon(widgets.Icons.Commit).Style(
								s.Width(theme.IconSM), s.Height(theme.IconSM),
								s.TextColor(s.Palette.Accent),
							)
							ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
								ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS)).Children(func() {
									ui.Text(branch.Name).Style(
										s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
									)
									if branch.Current {
										ui.Text(a.t(i18n.GitBranchCurrent)).Style(
											s.FontSize(theme.FontXS), s.TextColor(s.Palette.Accent),
										)
									}
								})
								if branch.Subject != "" {
									ui.Text(branch.Subject).Style(
										s.FontSize(theme.FontXS), muted, s.SingleLine(true),
									)
								}
							})
						})
					}
				})
			})
		})
	})
}

func (a *App) renderGitPane() {
	ui.Dynamic(func() {
		a.ensureGitForWorkspace()
		st := a.gitStatus.Get()
		tab := a.gitPaneTab.Get()
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Background(theme.PanelBg), s.Align(s.Stretch),
		).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Height(theme.ToolbarHeight), s.Padding(0, theme.SpaceSM),
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
				s.Background(theme.ToolbarBg),
				s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
			).Children(func() {
				ui.Icon(widgets.Icons.Commit).Style(s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(s.Palette.Accent))
				ui.Text(a.t(i18n.ChromeGitGraph)).Style(s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true))
				widgets.Tab(a.gitPaneTab.Peek() == "history", a.t(i18n.GitHistoryTab), nil, nil, func() { a.gitPaneTab.Set("history") })
				widgets.Tab(a.gitPaneTab.Peek() == "diff", a.t(i18n.GitDiffTab), nil, nil, func() { a.gitPaneTab.Set("diff") })
				widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.GitRefresh), a.refreshGit)
				widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() { a.gitPaneOpen.Set(false) })
			})
			if msg := a.gitError.Get(); msg != "" {
				ui.Text(msg).Style(
					s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
				)
			}
			if tab == "history" {
				a.renderGitHistory(st)
			} else {
				a.renderGitDiff(st)
			}
		})
	})
}

func (a *App) renderGitHistory(st gitops.Status) {
	commits := a.gitLog.Get()
	selected := a.gitSelectedCommit.Get()
	if len(commits) == 0 {
		widgets.EmptyState(a.t(i18n.GitHistoryTab), a.t(i18n.GitNoCommits))
		return
	}
	if selected == "" {
		selected = commits[0].OID
	}
	ui.Row().Style(
		s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
		s.Direction(s.Horizontal), s.Align(s.Stretch),
	).Children(func() {
		ui.Column().Style(
			s.Width(s.Px(300)), s.Height(s.Fill), s.MinWidth(s.Px(180)), s.MinHeight(s.Px(0)),
			s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill)).Children(func() {
				ui.Column().Style(s.Width(s.Fill)).Children(func() {
					for _, commit := range commits {
						commit := commit
						isCurrent := commit.OID == selected
						ui.Row().Style(s.Of(
							s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
							s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
							s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
							s.Dynamic(func() s.Attr {
								if isCurrent {
									return s.Background(theme.SmallTabActiveBg)
								}
								return s.Attr{}
							}()),
						)).OnClick(func() {
							a.loadCommitDiff(commit.OID)
						}).Children(func() {
							ui.Icon(widgets.Icons.Commit).Style(
								s.Width(theme.IconXS), s.Height(theme.IconXS), s.TextColor(s.Palette.Accent),
							)
							ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
								ui.Text(commit.Subject).Style(s.FontSize(theme.FontSM), s.SingleLine(true))
								refs := ""
								if len(commit.Refs) > 0 {
									refs = strings.Join(commit.Refs, " · ") + " · "
								}
								ui.Text(refs+commit.Short+" · "+commit.Author).Style(
									s.FontSize(theme.FontXS), muted, s.SingleLine(true),
								)
							})
						})
					}
				})
			})
		})
		ui.Column().Style(s.Grow(1), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0))).Children(func() {
			var current *gitops.Commit
			for i := range commits {
				if commits[i].OID == selected {
					current = &commits[i]
					break
				}
			}
			if current != nil {
				ui.Column().Style(
					s.Width(s.Fill), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS),
					s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
				).Children(func() {
					ui.Text(current.Subject).Style(s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.Wrap(true))
					detail := current.Short + " · " + current.Author + " · " + current.Date
					if len(current.Refs) > 0 {
						detail += " · " + strings.Join(current.Refs, ", ")
					}
					ui.Text(detail).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
				})
			}
			ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill)).Children(func() {
				diff := a.gitDiff.Get()
				if strings.TrimSpace(diff) == "" {
					ui.Text(a.t(i18n.GitSelectCommit)).Style(s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted)
					return
				}
				panels.NewDiffView(truncateDiff(diff)).View().Style(s.Width(s.Fill), s.Height(s.Fill))
			})
		})
	})
}

func (a *App) renderGitDiff(st gitops.Status) {
	ui.Column().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
		path := a.gitDiffPath.Get()
		if path == "" && len(st.Changes) > 0 {
			path = st.Changes[0].Path
		}
		if path != "" {
			staged := a.gitDiffStaged.Get()
			label := path
			if staged {
				label += " · " + a.t(i18n.GitStagedLabel)
			}
			ui.Row().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Text(label).Style(s.Grow(1), s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true))
			})
		}
		ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0)), s.Width(s.Fill)).Children(func() {
			diff := a.gitDiff.Get()
			if strings.TrimSpace(diff) == "" {
				ui.Text(a.t(i18n.GitSelectFile)).Style(s.Padding(theme.SpaceSM), s.FontSize(theme.FontXS), muted)
				return
			}
			panels.NewDiffView(truncateDiff(diff)).View().Style(s.Width(s.Fill), s.Height(s.Fill))
		})
	})
}

func truncateDiff(diff string) string {
	const maxLines = 4000
	if strings.Count(diff, "\n") <= maxLines {
		return diff
	}
	lines := strings.Split(diff, "\n")
	return strings.Join(lines[:maxLines], "\n") + "\n… diff truncated"
}
