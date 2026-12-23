// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func cwdTestSnapshot(tabID string, blocks map[string]*wavesrv.Block, layoutBlocks ...string) *wavesrv.Snapshot {
	children := make([]*wavesrv.LayoutNode, 0, len(layoutBlocks))
	for i, id := range layoutBlocks {
		children = append(children, &wavesrv.LayoutNode{
			ID:            "leaf-" + id,
			FlexDirection: "column",
			Size:          10,
			Data:          &wavesrv.LayoutData{BlockID: id},
		})
		_ = i
	}
	return &wavesrv.Snapshot{
		WorkspaceID: "ws-1", TabID: tabID, WindowID: "win-1",
		Window:    &wavesrv.Window{OID: "win-1", WorkspaceID: "ws-1"},
		Workspace: &wavesrv.Workspace{OID: "ws-1", Name: "Main", TabIDs: []string{tabID}, ActiveTabID: tabID},
		Tab:       &wavesrv.Tab{OID: tabID, Name: tabID, BlockIDs: layoutBlocks},
		Layout: &wavesrv.LayoutState{RootNode: &wavesrv.LayoutNode{
			ID: "root", FlexDirection: "row", Size: 10, Children: children,
		}},
		Blocks: blocks,
	}
}

func cwdTestBlock(ooid, view string, meta map[string]any) *wavesrv.Block {
	if meta == nil {
		meta = map[string]any{}
	}
	meta["view"] = view
	return &wavesrv.Block{OID: ooid, Meta: meta}
}

func TestActiveFilesRootUsesFirstTerminalInLayoutOrder(t *testing.T) {
	dirA := t.TempDir()
	dirB := t.TempDir()
	dirPreview := t.TempDir()
	blocks := map[string]*wavesrv.Block{
		"preview-1": cwdTestBlock("preview-1", "preview", map[string]any{"file": dirPreview}),
		"term-1":    cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"term-2":    cwdTestBlock("term-2", "term", map[string]any{"cmd:cwd": dirB}),
	}
	snap := cwdTestSnapshot("tab-1", blocks, "preview-1", "term-1", "term-2")
	// Focus on the preview leaf: a focused non-terminal must not move the root.
	snap.Layout.FocusedNodeID = "leaf-preview-1"
	app := NewApp(nil)
	defer app.Close()
	app.Snapshot.Set(snap)
	app.focusedNode.Set("leaf-preview-1")
	if got := app.workspaceDir(); got != dirA {
		t.Fatalf("workspaceDir = %q, want first terminal cwd %q", got, dirA)
	}
	if got := app.activeFilesRoot(); got != dirA {
		t.Fatalf("activeFilesRoot = %q, want %q", got, dirA)
	}
	// Focused second terminal also must not override the layout's first terminal.
	app.focusedNode.Set("leaf-term-2")
	if got := app.workspaceDir(); got != dirA {
		t.Fatalf("workspaceDir with focused second terminal = %q, want %q", got, dirA)
	}

	// Tab switch: the new tab's layout order determines the root.
	tab2Blocks := map[string]*wavesrv.Block{
		"term-1": cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"term-2": cwdTestBlock("term-2", "term", map[string]any{"cmd:cwd": dirB}),
	}
	app.Snapshot.Set(cwdTestSnapshot("tab-2", tab2Blocks, "term-2", "term-1"))
	if got := app.workspaceDir(); got != dirB {
		t.Fatalf("workspaceDir after tab switch = %q, want %q", got, dirB)
	}
}

func TestActiveFilesRootResolvesPaneActiveChildAndSkipsRemote(t *testing.T) {
	dirA := t.TempDir()
	dirB := t.TempDir()
	dirPreview := t.TempDir()
	blocks := map[string]*wavesrv.Block{
		"pane-1": &wavesrv.Block{
			OID:         "pane-1",
			SubBlockIDs: []string{"pane-preview", "pane-term"},
			Meta:        map[string]any{"view": "pane", "pane:active": "pane-term"},
		},
		"pane-preview": cwdTestBlock("pane-preview", "preview", map[string]any{"file": dirPreview}),
		"pane-term":    cwdTestBlock("pane-term", "term", map[string]any{"cmd:cwd": dirA}),
		"term-remote":  cwdTestBlock("term-remote", "term", map[string]any{"connection": "ssh://box", "cmd:cwd": "/remote/repo"}),
		"term-local":   cwdTestBlock("term-local", "term", map[string]any{"cmd:cwd": dirB}),
	}
	app := NewApp(nil)
	defer app.Close()
	app.Snapshot.Set(cwdTestSnapshot("tab-1", blocks, "pane-1", "term-remote", "term-local"))
	if got := app.workspaceDir(); got != dirA {
		t.Fatalf("workspaceDir active pane child = %q, want %q", got, dirA)
	}

	// A remote terminal with a remote-only path must never supply a local
	// Files root; the next local terminal wins.
	blocks2 := map[string]*wavesrv.Block{
		"term-remote": cwdTestBlock("term-remote", "term", map[string]any{"connection": "ssh://box", "cmd:cwd": filepath.Join(dirA, "remote-only")}),
		"term-local":  cwdTestBlock("term-local", "term", map[string]any{"cmd:cwd": dirB}),
	}
	app.Snapshot.Set(cwdTestSnapshot("tab-1", blocks2, "term-remote", "term-local"))
	if got := app.workspaceDir(); got != dirB {
		t.Fatalf("workspaceDir with remote first = %q, want local %q", got, dirB)
	}

	// Fallback: without a terminal block, other local block dirs are used.
	blocks3 := map[string]*wavesrv.Block{
		"notes-1": cwdTestBlock("notes-1", "notes", map[string]any{"cmd:cwd": dirB}),
	}
	app.Snapshot.Set(cwdTestSnapshot("tab-1", blocks3, "notes-1"))
	if got := app.workspaceDir(); got != dirB {
		t.Fatalf("workspaceDir fallback = %q, want %q", got, dirB)
	}
}

func testSetMetaCalls(t *testing.T, calls []shellRPCCall) []struct {
	ORef string
	Meta map[string]any
} {
	t.Helper()
	out := make([]struct {
		ORef string
		Meta map[string]any
	}, 0, len(calls))
	for _, call := range calls {
		var payload struct {
			ORef string         `json:"oref"`
			Meta map[string]any `json:"meta"`
		}
		if err := json.Unmarshal(call.Data, &payload); err != nil {
			t.Fatalf("decode setmeta: %v", err)
		}
		out = append(out, struct {
			ORef string
			Meta map[string]any
		}{payload.ORef, payload.Meta})
	}
	return out
}

func countSetMetaFor(calls []shellRPCCall, oref string, meta map[string]any) int {
	count := 0
	for _, call := range calls {
		var payload struct {
			ORef string         `json:"oref"`
			Meta map[string]any `json:"meta"`
		}
		if json.Unmarshal(call.Data, &payload) != nil || payload.ORef != oref {
			continue
		}
		match := true
		for k, v := range meta {
			if payload.Meta[k] != v {
				match = false
				break
			}
		}
		if match {
			count++
		}
	}
	return count
}

func TestFollowCwdPreviewSyncAndStability(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dirA := t.TempDir()
	dirB := t.TempDir()
	dirC := t.TempDir()
	fileInB := filepath.Join(dirB, "note.md")
	if err := os.WriteFile(fileInB, []byte("# note"), 0o600); err != nil {
		t.Fatal(err)
	}
	blocks := map[string]*wavesrv.Block{
		"term-1":      cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"preview-f1":  cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
		"preview-f2":  cwdTestBlock("preview-f2", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
		"preview-not": cwdTestBlock("preview-not", "preview", map[string]any{"file": dirA}),
	}
	snap := cwdTestSnapshot("tab-1", blocks, "term-1", "preview-f1", "preview-f2", "preview-not")
	app.Snapshot.Set(snap)

	// Baseline: previews already rooted at the first terminal's cwd are stable.
	app.syncFollowCwdPreviews(snap)
	if calls := fake.callsOf("setmeta"); len(calls) != 0 {
		t.Fatalf("baseline sync wrote setmeta: %v", calls)
	}

	// Terminal cwd changes: each followcwd preview moves to the new root once.
	blocksB := map[string]*wavesrv.Block{
		"term-1":      cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirB}),
		"preview-f1":  cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
		"preview-f2":  cwdTestBlock("preview-f2", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
		"preview-not": cwdTestBlock("preview-not", "preview", map[string]any{"file": dirA}),
	}
	snapB := cwdTestSnapshot("tab-1", blocksB, "term-1", "preview-f1", "preview-f2", "preview-not")
	app.Snapshot.Set(snapB)
	app.syncFollowCwdPreviews(snapB)
	app.syncFollowCwdPreviews(snapB) // repeated render must dedupe
	waitForShellTest(t, "followcwd preview updates", func() bool {
		calls := fake.callsOf("setmeta")
		return totalFollowMeta(calls, dirB) >= 2
	})
	metaCalls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	for _, oref := range []string{"block:preview-f1", "block:preview-f2"} {
		if countSetMetaFor(fake.callsOf("setmeta"), oref, map[string]any{"file": dirB}) != 1 {
			t.Fatalf("%s setmeta = %v, want one file=%s update", oref, metaCalls, dirB)
		}
	}
	if countSetMetaFor(fake.callsOf("setmeta"), "block:preview-not", map[string]any{"file": dirB}) != 0 {
		t.Fatalf("non-followcwd preview was updated: %v", metaCalls)
	}

	// The user clicks a file inside the followed directory: snapshot now has a
	// file path, but the root did not change, so the preview must stay stable.
	blocksClick := map[string]*wavesrv.Block{
		"term-1":      cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirB}),
		"preview-f1":  cwdTestBlock("preview-f1", "preview", map[string]any{"file": fileInB, filesFollowCwdMeta: true}),
		"preview-f2":  cwdTestBlock("preview-f2", "preview", map[string]any{"file": dirB, filesFollowCwdMeta: true}),
		"preview-not": cwdTestBlock("preview-not", "preview", map[string]any{"file": dirA}),
	}
	snapClick := cwdTestSnapshot("tab-1", blocksClick, "term-1", "preview-f1", "preview-f2", "preview-not")
	app.Snapshot.Set(snapClick)
	before := len(fake.callsOf("setmeta"))
	app.syncFollowCwdPreviews(snapClick)
	waitBrief()
	if got := len(fake.callsOf("setmeta")); got != before {
		t.Fatalf("clicked file preview was reset on unchanged cwd: calls %v", testSetMetaCalls(t, fake.callsOf("setmeta")))
	}

	// Next terminal cwd change moves the previews again even from a file path.
	blocksC := map[string]*wavesrv.Block{
		"term-1":      cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirC}),
		"preview-f1":  cwdTestBlock("preview-f1", "preview", map[string]any{"file": fileInB, filesFollowCwdMeta: true}),
		"preview-f2":  cwdTestBlock("preview-f2", "preview", map[string]any{"file": dirB, filesFollowCwdMeta: true}),
		"preview-not": cwdTestBlock("preview-not", "preview", map[string]any{"file": dirA}),
	}
	snapC := cwdTestSnapshot("tab-1", blocksC, "term-1", "preview-f1", "preview-f2", "preview-not")
	app.Snapshot.Set(snapC)
	app.syncFollowCwdPreviews(snapC)
	waitForShellTest(t, "followcwd preview updates to dirC", func() bool {
		calls := fake.callsOf("setmeta")
		return totalFollowMeta(calls, dirC) >= 2
	})
	for _, oref := range []string{"block:preview-f1", "block:preview-f2"} {
		if countSetMetaFor(fake.callsOf("setmeta"), oref, map[string]any{"file": dirC}) != 1 {
			t.Fatalf("%s missing file=%s update: %v", oref, dirC, testSetMetaCalls(t, fake.callsOf("setmeta")))
		}
	}

	// Invalid/missing cwd keeps previews stable.
	invalid := filepath.Join(dirA, "missing-cwd")
	blocksInvalid := map[string]*wavesrv.Block{
		"term-1":     cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": invalid}),
		"preview-f1": cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirC, filesFollowCwdMeta: true}),
	}
	snapInvalid := cwdTestSnapshot("tab-1", blocksInvalid, "term-1", "preview-f1")
	app.Snapshot.Set(snapInvalid)
	before = len(fake.callsOf("setmeta"))
	app.syncFollowCwdPreviews(snapInvalid)
	waitBrief()
	if got := len(fake.callsOf("setmeta")); got != before {
		t.Fatalf("invalid cwd changed previews: %v", testSetMetaCalls(t, fake.callsOf("setmeta")))
	}
}

func totalFollowMeta(calls []shellRPCCall, root string) int {
	n := 0
	for _, call := range calls {
		var payload struct {
			ORef string         `json:"oref"`
			Meta map[string]any `json:"meta"`
		}
		if json.Unmarshal(call.Data, &payload) == nil && payload.Meta["file"] == root {
			n++
		}
	}
	return n
}

func waitBrief() {
	// The async writers complete within a few scheduling turns on the fake RPC.
	time.Sleep(30 * time.Millisecond)
}

func TestOnTerminalCwdUpdatesMetaRuntimeAndPreviews(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dirA := t.TempDir()
	dirB := t.TempDir()
	blocks := map[string]*wavesrv.Block{
		"term-1":     cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"preview-f1": cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
	}
	app.Snapshot.Set(cwdTestSnapshot("tab-1", blocks, "term-1", "preview-f1"))

	app.onTerminalCwd("term-1", dirB, true)
	waitForShellTest(t, "terminal cwd setmeta", func() bool {
		calls := fake.callsOf("setmeta")
		return countSetMetaFor(calls, "block:term-1", map[string]any{"cmd:cwd": dirB}) >= 1 &&
			countSetMetaFor(calls, "block:preview-f1", map[string]any{"file": dirB}) >= 1
	})
	metaCalls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if countSetMetaFor(fake.callsOf("setmeta"), "block:term-1", map[string]any{"cmd:cwd": dirB}) != 1 {
		t.Fatalf("cmd:cwd setmeta calls = %v", metaCalls)
	}
	if countSetMetaFor(fake.callsOf("setmeta"), "block:preview-f1", map[string]any{"file": dirB}) != 1 {
		t.Fatalf("preview follow setmeta calls = %v", metaCalls)
	}
	waitForShellTest(t, "shell:hascurcwd runtime info", func() bool {
		for _, call := range fake.callsOf("setrtinfo") {
			var payload struct {
				ORef string         `json:"oref"`
				Data map[string]any `json:"data"`
			}
			if json.Unmarshal(call.Data, &payload) == nil &&
				payload.ORef == "block:term-1" && payload.Data["shell:hascurcwd"] == true {
				return true
			}
		}
		return false
	})

	// Duplicate report with the same path must not repeat SetMeta (snapshot
	// still shows the old cmd:cwd, so this exercises the in-memory dedupe).
	before := len(fake.callsOf("setmeta"))
	app.onTerminalCwd("term-1", dirB, true)
	waitBrief()
	if got := len(fake.callsOf("setmeta")); got != before {
		t.Fatalf("duplicate OSC 7 produced setmeta calls: %v", testSetMetaCalls(t, fake.callsOf("setmeta")))
	}

	// A nonexistent or non-directory local path is ignored.
	missing := filepath.Join(dirA, "no-such-dir")
	app.onTerminalCwd("term-1", missing, true)
	notDir := filepath.Join(dirA, "file.txt")
	if err := os.WriteFile(notDir, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	app.onTerminalCwd("term-1", notDir, true)
	waitBrief()
	if got := len(fake.callsOf("setmeta")); got != before {
		t.Fatalf("invalid local cwd produced setmeta calls: %v", testSetMetaCalls(t, fake.callsOf("setmeta")))
	}

	// A remote report updates metadata but never becomes a local Files root.
	remoteBlocks := map[string]*wavesrv.Block{
		"term-remote": cwdTestBlock("term-remote", "term", map[string]any{"connection": "ssh://box", "cmd:cwd": dirA}),
		"term-1":      cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"preview-f1":  cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
	}
	app.Snapshot.Set(cwdTestSnapshot("tab-1", remoteBlocks, "term-remote", "term-1", "preview-f1"))
	if got := app.workspaceDir(); got != dirA {
		t.Fatalf("workspaceDir must skip remote terminal, got %q", got)
	}
	app.onTerminalCwd("term-remote", "/remote/work", false)
	waitForShellTest(t, "remote cmd:cwd setmeta", func() bool {
		return countSetMetaFor(fake.callsOf("setmeta"), "block:term-remote", map[string]any{"cmd:cwd": "/remote/work"}) == 1
	})
	waitBrief()
	if countSetMetaFor(fake.callsOf("setmeta"), "block:preview-f1", map[string]any{"file": "/remote/work"}) != 0 {
		t.Fatalf("remote cwd leaked into preview root: %v", testSetMetaCalls(t, fake.callsOf("setmeta")))
	}
}

func TestFollowCwdPreviewSyncRunsFromRenderedSnapshotRefresh(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.HomeDir = t.TempDir()
	dirA := t.TempDir()
	dirB := t.TempDir()
	snapA := cwdTestSnapshot("tab-1", map[string]*wavesrv.Block{
		"term-1":     cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirA}),
		"preview-f1": cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
	}, "term-1", "preview-f1")
	app.Snapshot.Set(snapA)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if calls := fake.callsOf("setmeta"); len(calls) != 0 {
		t.Fatalf("baseline render wrote setmeta: %v", calls)
	}

	snapB := cwdTestSnapshot("tab-1", map[string]*wavesrv.Block{
		"term-1":     cwdTestBlock("term-1", "term", map[string]any{"cmd:cwd": dirB}),
		"preview-f1": cwdTestBlock("preview-f1", "preview", map[string]any{"file": dirA, filesFollowCwdMeta: true}),
	}, "term-1", "preview-f1")
	app.Snapshot.Set(snapB)
	waitForShellTestUI(t, tt, "render-driven followcwd setmeta", func() bool {
		return countSetMetaFor(fake.callsOf("setmeta"), "block:preview-f1", map[string]any{"file": dirB}) == 1
	})
}

func TestFindZetaIDEBinaryPrefersBundleBesideExecutable(t *testing.T) {
	dir := t.TempDir()
	bundledName := "zetaide"
	if runtime.GOOS == "windows" {
		bundledName = "zetaide.exe"
	}
	bundled := filepath.Join(dir, bundledName)
	if err := os.WriteFile(bundled, []byte("bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	lookPath := func(string) (string, error) { return filepath.Join("PATH", bundledName), nil }
	if got := findZetaIDEBinary(dir, lookPath); got != bundled {
		t.Fatalf("bundled lookup = %q, want %q", got, bundled)
	}
	// Empty directory falls back to PATH.
	if got := findZetaIDEBinary(t.TempDir(), lookPath); got != filepath.Join("PATH", bundledName) {
		t.Fatalf("PATH fallback = %q", got)
	}
	if got := findZetaIDEBinary(t.TempDir(), func(string) (string, error) { return "", errors.New("missing") }); got != "" {
		t.Fatalf("missing binary = %q, want empty", got)
	}
	if got := findZetaIDEBinary("", lookPath); !strings.HasSuffix(got, bundledName) {
		t.Fatalf("empty exe dir fallback = %q", got)
	}
}
