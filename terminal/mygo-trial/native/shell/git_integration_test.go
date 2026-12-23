// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func TestWorkspaceDirPrefersFocusedBlockCwd(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot("term", map[string]any{"cmd:cwd": "/focused/repo"})
	snap.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "term", "cmd:cwd": "/other"}}
	app.Snapshot.Set(snap)
	if got := app.workspaceDir(); got != "/focused/repo" {
		t.Fatalf("workspaceDir = %q, want focused block cwd", got)
	}
}

func TestNativeShellFileTreeOpenPreview(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:preview-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dir := t.TempDir()
	file := filepath.Join(dir, "note.md")
	if err := os.WriteFile(file, []byte("# Note\n"), 0o644); err != nil {
		t.Fatalf("write note: %v", err)
	}
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"}))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	tt := ui.NewTester(app.View, 1100, 700)
	defer tt.Close()

	app.openTreeFile(file)
	waitForShellTestUI(t, tt, "file tree preview block", func() bool { return len(fake.callsOf("createblock")) >= 1 })
	calls := fake.callsOf("createblock")
	var payload struct {
		BlockDef struct {
			Meta map[string]any `json:"meta"`
		} `json:"blockdef"`
	}
	if err := json.Unmarshal(calls[0].Data, &payload); err != nil {
		t.Fatalf("decode createblock: %v", err)
	}
	if payload.BlockDef.Meta["view"] != "preview" || payload.BlockDef.Meta["file"] != file {
		t.Fatalf("preview block meta = %v, want file %q", payload.BlockDef.Meta, file)
	}
}

func TestNativeShellGitDockReusesRenderers(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "note.md"), []byte("# Note\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	snap := testSnapshot("notes", map[string]any{"cmd:cwd": dir, "title": "Main"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	app.gitDir = dir
	app.gitStatus.Set(gitops.Status{
		IsRepo: true, Root: dir, Branch: "main",
		Staged: 1, Unstaged: 1, Untracked: 0,
		Changes: []gitops.Change{
			{Path: "a.go", Status: "M", Staged: true},
			{Path: "b.go", Status: "M", Unstaged: true},
		},
		LastCommit: "abc123 Initial",
	})
	app.gitBranches.Set([]gitops.Branch{{Name: "main", Current: true, Subject: "Initial"}})
	app.gitLog.Set([]gitops.Commit{{OID: "abc123", Short: "abc123", Subject: "Initial commit", Author: "Ada", Date: "2026-12-22"}})
	app.gitDiff.Set("diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ -1 +1 @@\n-old\n+new\n")
	app.gitSelectedCommit.Set("abc123")

	app.gitPaneOpen.Set(true)
	app.gitPaneTab.Set("changes")
	tt := ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Changes", "Branches", "History", "Diff", "main", "a.go", "b.go", "Commit", "Staged 1"} {
		if !tt.HasText(want) {
			t.Fatalf("git changes dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()

	app.gitPaneTab.Set("branches")
	app.gitBranchFilter.Set("")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"main", "current", "Initial"} {
		if !tt.HasText(want) {
			t.Fatalf("git branches dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()

	app.gitPaneTab.Set("history")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Initial commit", "+new"} {
		if !tt.HasText(want) {
			t.Fatalf("git history dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()

	app.gitPaneTab.Set("diff")
	tt = ui.NewTester(app.View, 1400, 860)
	for _, want := range []string{"Diff", "a.go", "+new"} {
		if !tt.HasText(want) {
			t.Fatalf("git diff dock missing %q; texts=%v", want, tt.Texts())
		}
	}
	tt.Close()
}
