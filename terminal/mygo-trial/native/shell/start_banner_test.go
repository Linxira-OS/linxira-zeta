// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// startSurfaceSnapshot is the empty workspace the start surface covers: a
// layout with no root node, so renderMain takes the placeholder branch.
func startSurfaceSnapshot(workspaceName, cwd string) *wavesrv.Snapshot {
	snap := testSnapshot("notes", map[string]any{"view": "term", "cmd:cwd": cwd})
	snap.Workspace = &wavesrv.Workspace{OID: "ws-1", Name: workspaceName, TabIDs: []string{"tab-1"}, ActiveTabID: "tab-1"}
	snap.Layout = &wavesrv.LayoutState{}
	return snap
}

// seedStartSurface mounts the start surface with a settled git read so the
// banner's synchronous half can be asserted without waiting on git.
func seedStartSurface(t *testing.T, app *App, snap *wavesrv.Snapshot, st gitops.Status) {
	t.Helper()
	dir := snap.Blocks["block-1"].Meta["cmd:cwd"].(string)
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: snap.Workspace.Name, Active: true}})
	app.gitDir = dir
	app.gitStatus.Set(st)
}

// bannerRect locates the banner strip itself in a mounted view, so a test
// cannot pass on the same words printed by the top-bar workspace button.
func bannerRect(t *testing.T, tt *ui.Tester) ui.Rect {
	t.Helper()
	banner, ok := tt.Find(i18n.T(i18n.LocaleEnglish, i18n.ChromeStartBannerLabel))
	if !ok {
		t.Fatalf("banner missing: %v", tt.Texts())
	}
	return banner
}

// insideBanner reports whether box sits within the banner strip.
func insideBanner(banner, box ui.Rect) bool {
	return box.X >= banner.X-0.5 && box.X+box.W <= banner.X+banner.W+0.5 &&
		box.Y >= banner.Y-0.5 && box.Y+box.H <= banner.Y+banner.H+0.5
}

// TestStartSurfaceBannerShowsProjectAndBranch is the acceptance case: the
// empty workspace names the project and its working-tree branch and counts.
func TestStartSurfaceBannerShowsProjectAndBranch(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	dir := t.TempDir()
	seedStartSurface(t, app, startSurfaceSnapshot("Acme", dir), gitops.Status{
		IsRepo: true, Root: dir, Branch: "feat/mygo-start-banner",
		Staged: 1, Unstaged: 2, Untracked: 3,
	})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	banner := bannerRect(t, tt)
	for _, want := range []string{"Project: Acme", "feat/mygo-start-banner", "*2 +1 ?3"} {
		box, ok := tt.Find(want)
		if !ok {
			t.Fatalf("banner missing %q: %v", want, tt.Texts())
		}
		if !insideBanner(banner, box) {
			t.Fatalf("%q is outside the banner: banner %+v, box %+v", want, banner, box)
		}
	}
	// The placeholder still owns the pane: the banner must not replace it.
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.ChromeEmptyWorkspace)) {
		t.Fatalf("start surface dropped the empty-workspace placeholder: %v", tt.Texts())
	}
	// No aquarium: the start surface is chrome and a placeholder, nothing else.
	joined := strings.Join(tt.Texts(), " ")
	for _, banned := range []string{"🐟", "🐠", "aquarium", "kelp"} {
		if strings.Contains(joined, banned) {
			t.Fatalf("start surface drew unexpected decorative content %q: %v", banned, tt.Texts())
		}
	}
}

// TestStartSurfaceBannerFallsBackToDirectoryWithoutRepo covers the two
// fallbacks: a workspace with no stored name uses the root directory's name,
// and a directory that is not a git working tree says so instead of showing a
// blank branch.
func TestStartSurfaceBannerFallsBackToDirectoryWithoutRepo(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	dir := t.TempDir()
	snap := startSurfaceSnapshot("", dir)
	seedStartSurface(t, app, snap, gitops.Status{IsRepo: false})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	base := dir[strings.LastIndexAny(dir, `/\`)+1:]
	banner := bannerRect(t, tt)
	name, ok := tt.Find("Project: " + base)
	if !ok {
		t.Fatalf("banner missing the directory name %q: %v", base, tt.Texts())
	}
	if !insideBanner(banner, name) {
		t.Fatalf("directory name outside the banner: banner %+v, name %+v", banner, name)
	}
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.ChromeStartBannerNoRepo)) {
		t.Fatalf("banner did not report a non-repository root: %v", tt.Texts())
	}
}

// TestStartSurfaceBannerStaysInsideNarrowWindow guards the 360px case: the
// banner clips, the placeholder keeps its room, and neither the project nor
// the branch is allowed to stretch the pane or push the placeholder out.
func TestStartSurfaceBannerStaysInsideNarrowWindow(t *testing.T) {
	const width, height = 360, 520
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	dir := t.TempDir()
	snap := startSurfaceSnapshot(strings.Repeat("Very long project name ", 4), dir)
	seedStartSurface(t, app, snap, gitops.Status{
		IsRepo: true, Root: dir,
		Branch:   strings.Repeat("feature/extremely-long-branch-name", 3),
		Unstaged: 4, Untracked: 9,
	})
	tt := ui.NewTester(app.View, width, height)
	defer tt.Close()

	banner := bannerRect(t, tt)
	if banner.X < 0 || banner.X+banner.W > width+0.5 {
		t.Fatalf("banner overflows the narrow window: %+v (width %d)", banner, width)
	}
	placeholder, ok := tt.Find(i18n.T(i18n.LocaleEnglish, i18n.ChromeEmptyWorkspace))
	if !ok {
		t.Fatalf("placeholder missing at %dpx: %v", width, tt.Texts())
	}
	if placeholder.Y < banner.Y+banner.H-0.5 {
		t.Fatalf("placeholder did not keep its room below the banner: banner %+v, placeholder %+v", banner, placeholder)
	}
	if placeholder.Y+placeholder.H > height+0.5 {
		t.Fatalf("placeholder pushed out of the pane: %+v (height %d)", placeholder, height)
	}
	for _, box := range []ui.Rect{banner, placeholder} {
		if box.X < 0 || box.X+box.W > width+0.5 {
			t.Fatalf("start surface child overflows %dpx: %+v", width, box)
		}
	}
}

// TestStartSurfaceBannerFollowsLocale covers the zh-CN copy.
func TestStartSurfaceBannerFollowsLocale(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	dir := t.TempDir()
	seedStartSurface(t, app, startSurfaceSnapshot("", dir), gitops.Status{IsRepo: false})
	tt := ui.NewTester(app.View, 900, 600)
	defer tt.Close()

	if !tt.HasExactText(i18n.T(i18n.LocaleChinese, i18n.ChromeStartBannerLabel)) {
		t.Fatalf("banner label did not follow the locale: %v", tt.Texts())
	}
	if !tt.HasText(i18n.T(i18n.LocaleChinese, i18n.ChromeStartBannerNoRepo)) {
		t.Fatalf("banner did not localize the non-repository hint: %v", tt.Texts())
	}
}

// TestStartBannerCountsMatchTheGitChip pins the compact counts to the same
// tokens the start screen's Git chip uses, so the two surfaces cannot drift.
func TestStartBannerCountsMatchTheGitChip(t *testing.T) {
	cases := []struct {
		name string
		st   gitops.Status
		want string
	}{
		{"clean", gitops.Status{IsRepo: true, Branch: "main"}, ""},
		{"unstaged only", gitops.Status{Unstaged: 2}, "*2"},
		{"staged only", gitops.Status{Staged: 1}, "+1"},
		{"untracked only", gitops.Status{Untracked: 3}, "?3"},
		{"all three", gitops.Status{Staged: 1, Unstaged: 2, Untracked: 3}, "*2 +1 ?3"},
	}
	for _, tc := range cases {
		if got := compactGitCounts(tc.st); got != tc.want {
			t.Errorf("%s: compactGitCounts = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// TestStartBannerWaitsForTheFirstGitRead keeps the banner from claiming "no
// Git repository" while the working tree is still being read, or when the
// read failed.
func TestStartBannerWaitsForTheFirstGitRead(t *testing.T) {
	dir := t.TempDir()
	pending := startBannerGitFor(gitops.Status{}, true, false, dir)
	if pending.repo || !pending.unknown {
		t.Fatalf("first read reported a settled non-repository state: %+v", pending)
	}
	settled := startBannerGitFor(gitops.Status{}, false, false, dir)
	if settled.repo || settled.unknown {
		t.Fatalf("settled non-repository state still reads unknown: %+v", settled)
	}
	failed := startBannerGitFor(gitops.Status{IsRepo: true, Branch: "main"}, false, true, dir)
	if failed.repo || !failed.unknown {
		t.Fatalf("failed read claimed a repository state: %+v", failed)
	}
	repo := startBannerGitFor(gitops.Status{IsRepo: true, Branch: "main", Unstaged: 1}, false, false, dir)
	if !repo.repo || repo.branch != "main" || repo.counts != "*1" {
		t.Fatalf("repository state = %+v, want branch main with *1", repo)
	}
	if noDir := startBannerGitFor(gitops.Status{IsRepo: true, Branch: "main"}, false, false, ""); !noDir.unknown {
		t.Fatalf("missing root read as settled: %+v", noDir)
	}
}
