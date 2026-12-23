// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

const (
	// filesFollowCwdMeta marks a preview block created by the Files widget as
	// following the active tab's first terminal cwd.
	filesFollowCwdMeta = "files:followcwd"
	// shellHasCurCwdRTKey mirrors the frontend's shell:hascurcwd runtime info.
	shellHasCurCwdRTKey = "shell:hascurcwd"
)

type cwdTrackerState struct {
	mu sync.Mutex
	// blockCwds is the last cmd:cwd successfully written per terminal block.
	blockCwds map[string]string
	// blockInFlight is the cmd:cwd currently being written per block.
	blockInFlight map[string]string
	// previewRoots is the last root observed/applied per followcwd preview.
	previewRoots map[string]string
	// previewInFlight is the root currently being written per preview block.
	previewInFlight map[string]string
	// runtimeInfoMarked records blocks whose shell:hascurcwd was reported.
	runtimeInfoMarked map[string]bool
	// remoteCwds records blocks whose cwd came from a remote OSC 7 report;
	// those paths belong to the remote filesystem and never root local Files.
	remoteCwds map[string]bool
}

var appCwdTrackers sync.Map // *App -> *cwdTrackerState

func (a *App) cwdTracker() *cwdTrackerState {
	if value, ok := appCwdTrackers.Load(a); ok {
		return value.(*cwdTrackerState)
	}
	state := &cwdTrackerState{
		blockCwds:         make(map[string]string),
		blockInFlight:     make(map[string]string),
		previewRoots:      make(map[string]string),
		previewInFlight:   make(map[string]string),
		runtimeInfoMarked: make(map[string]bool),
		remoteCwds:        make(map[string]bool),
	}
	actual, _ := appCwdTrackers.LoadOrStore(a, state)
	return actual.(*cwdTrackerState)
}

func isTerminalBlock(block *wavesrv.Block) bool {
	if block == nil || block.Meta == nil {
		return false
	}
	view, _ := block.Meta["view"].(string)
	return strings.EqualFold(strings.TrimSpace(view), "term")
}

func blockMetaCwd(meta map[string]any) string {
	if meta == nil {
		return ""
	}
	if value, ok := meta["cmd:cwd"].(string); ok {
		return strings.TrimSpace(value)
	}
	return ""
}

func sameCwd(a, b string, local bool) bool {
	a = strings.TrimSpace(a)
	b = strings.TrimSpace(b)
	if a == "" || b == "" {
		return false
	}
	if !local {
		return a == b
	}
	a = filepath.Clean(a)
	b = filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

func existingDirPath(dir string) bool {
	info, err := os.Stat(dir)
	return err == nil && info.IsDir()
}

func remoteCwdAbsolute(p string) bool {
	if strings.HasPrefix(p, "/") || strings.HasPrefix(p, `\\`) {
		return true
	}
	return len(p) >= 3 && isASCIILetter(p[0]) && p[1] == ':' && (p[2] == '/' || p[2] == '\\')
}

func isASCIILetter(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

// cleanTerminalCwd normalizes a decoded OSC 7 path. Local paths use the host
// platform separators; remote paths keep their own filesystem shape.
func cleanTerminalCwd(cwd string, local bool) string {
	cwd = strings.TrimSpace(cwd)
	if cwd == "" {
		return ""
	}
	if local {
		return filepath.Clean(cwd)
	}
	return cwd
}

// orderedLayoutBlocks returns the current tab's active blocks in layout order,
// resolving pane leaves to their active child. Inactive pane children are not
// included because they are not visible in the tab.
func orderedLayoutBlocks(snap *wavesrv.Snapshot) []*wavesrv.Block {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil {
		return nil
	}
	leaves := leafNodes(snap.Layout.RootNode)
	out := make([]*wavesrv.Block, 0, len(leaves))
	for _, leaf := range leaves {
		id := leafBlockID(leaf)
		block := snap.Blocks[id]
		if block == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view == "pane" {
			active := paneActiveBlock(block)
			if child := snap.Blocks[active]; child != nil {
				out = append(out, child)
				continue
			}
		}
		out = append(out, block)
	}
	return out
}

func localBlockMetaDir(block *wavesrv.Block) string {
	if block == nil {
		return ""
	}
	if !isLocalConnection(blockConnectionName(block)) {
		return ""
	}
	return blockMetaDir(block.Meta)
}

// filesRootForSnapshot resolves the local directory the Files tree and git
// views should inspect. The first local terminal block in the tab's layout
// order wins, using its cmd:cwd (not the focused block: focusing a preview or
// another non-terminal block must not move the Files root). It falls back to
// other local block directories, then the process and app working directories.
func (a *App) filesRootForSnapshot(snap *wavesrv.Snapshot) string {
	if snap != nil {
		state := a.cwdTracker()
		for _, block := range orderedLayoutBlocks(snap) {
			if !isTerminalBlock(block) {
				continue
			}
			dir := blockMetaCwd(block.Meta)
			if dir == "" {
				continue
			}
			if isLocalConnection(blockConnectionName(block)) {
				return dir
			}
			// A remote terminal's cwd only roots the local Files tree when it
			// is still a real local directory (for example a block created
			// with a local starting directory) and it did not come from a
			// remote OSC 7 report.
			state.mu.Lock()
			remoteReported := state.remoteCwds[block.OID]
			state.mu.Unlock()
			if remoteReported {
				continue
			}
			cleaned := cleanTerminalCwd(dir, true)
			if cleaned != "" && filepath.IsAbs(cleaned) && existingDirPath(cleaned) {
				return dir
			}
		}
		for _, block := range orderedLayoutBlocks(snap) {
			if dir := localBlockMetaDir(block); dir != "" {
				return dir
			}
		}
		// Blocks outside the current layout (for example a singleton pane tab)
		// still participate in the fallback deterministically by OID.
		ids := make([]string, 0, len(snap.Blocks))
		for id := range snap.Blocks {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, id := range ids {
			if dir := localBlockMetaDir(snap.Blocks[id]); dir != "" {
				return dir
			}
		}
	}
	if wd, err := os.Getwd(); err == nil && strings.TrimSpace(wd) != "" {
		return wd
	}
	return strings.TrimSpace(a.WorkingDir())
}

// activeFilesRoot returns the local root for the Files tree and git views for
// the current snapshot.
func (a *App) activeFilesRoot() string {
	return a.filesRootForSnapshot(a.currentSnapshot())
}

// effectiveFilesRootForBlock returns the Files root once blockID's cmd:cwd is
// treated as cwd. It returns "" when blockID does not determine the root (for
// example a second terminal in a tab).
func effectiveFilesRootForBlock(snap *wavesrv.Snapshot, blockID, cwd string) string {
	if snap == nil {
		return ""
	}
	for _, block := range orderedLayoutBlocks(snap) {
		if !isTerminalBlock(block) || !isLocalConnection(blockConnectionName(block)) {
			continue
		}
		candidate := blockMetaCwd(block.Meta)
		if block.OID == blockID {
			candidate = cwd
		}
		if candidate != "" {
			return candidate
		}
	}
	return ""
}

func blockFollowsCwd(block *wavesrv.Block) bool {
	if block == nil || block.Meta == nil {
		return false
	}
	if view, _ := block.Meta["view"].(string); view != "preview" {
		return false
	}
	switch value := block.Meta[filesFollowCwdMeta].(type) {
	case bool:
		return value
	case string:
		return strings.EqualFold(strings.TrimSpace(value), "true")
	default:
		return false
	}
}

func (a *App) setBlockMeta(ctx context.Context, snap *wavesrv.Snapshot, blockID string, meta map[string]any) error {
	if rpc := a.rpcClient(); rpc != nil {
		return rpc.SetMeta(ctx, "block:"+blockID, meta)
	}
	if a.Client == nil {
		return errTermRPCUnavailable
	}
	if snap == nil || snap.WindowID == "" || snap.TabID == "" {
		return errors.New("workspace is not ready")
	}
	return a.Client.UpdateObjectMeta(ctx, snap.WindowID, snap.TabID, "block:"+blockID, meta)
}

// onTerminalCwd applies an OSC 7 working-directory report from a terminal
// block. Local paths must name an existing directory before cmd:cwd changes;
// remote paths update block metadata only and never become local Files roots.
// OSC 7 updates metadata, runtime info and the Files tree - it never writes a
// `cd` command into the PTY, because a live parent shell process cannot be
// chdir'd externally and injecting input would corrupt foreground programs.
func (a *App) onTerminalCwd(blockID, cwd string, local bool) {
	if a == nil {
		return
	}
	blockID = strings.TrimSpace(blockID)
	cwd = cleanTerminalCwd(cwd, local)
	if blockID == "" || cwd == "" {
		return
	}
	if local {
		if !filepath.IsAbs(cwd) || !existingDirPath(cwd) {
			return
		}
	} else if !remoteCwdAbsolute(cwd) {
		return
	}
	if a.rpcClient() == nil && a.Client == nil {
		return
	}
	snap := a.currentSnapshot()
	currentMeta := ""
	if snap != nil {
		if block := snap.Blocks[blockID]; block != nil {
			currentMeta = blockMetaCwd(block.Meta)
		}
	}
	state := a.cwdTracker()
	state.mu.Lock()
	if local {
		delete(state.remoteCwds, blockID)
	} else {
		state.remoteCwds[blockID] = true
	}
	state.mu.Unlock()
	if currentMeta != "" && sameCwd(currentMeta, cwd, local) {
		state.mu.Lock()
		state.blockCwds[blockID] = cwd
		state.mu.Unlock()
		a.markShellHasCurCwdOnce(blockID)
		if local && snap != nil {
			if root := effectiveFilesRootForBlock(snap, blockID, cwd); root != "" && sameCwd(root, cwd, true) {
				a.syncFollowCwdPreviewsWithRoot(snap, root)
			}
		}
		return
	}
	state.mu.Lock()
	if inFlight := state.blockInFlight[blockID]; inFlight != "" && sameCwd(inFlight, cwd, local) {
		state.mu.Unlock()
		return
	}
	if last := state.blockCwds[blockID]; last != "" && sameCwd(last, cwd, local) && currentMeta != "" {
		state.mu.Unlock()
		return
	}
	state.blockInFlight[blockID] = cwd
	state.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := a.setBlockMeta(ctx, snap, blockID, map[string]any{"cmd:cwd": cwd})
		state.mu.Lock()
		if inFlight := state.blockInFlight[blockID]; inFlight != "" && sameCwd(inFlight, cwd, local) {
			delete(state.blockInFlight, blockID)
		}
		if err == nil {
			state.blockCwds[blockID] = cwd
		}
		state.mu.Unlock()
		if err != nil {
			a.post(func() { a.Error.Set(err.Error()) })
			return
		}
		a.markShellHasCurCwdOnce(blockID)
		if local && snap != nil {
			if root := effectiveFilesRootForBlock(snap, blockID, cwd); root != "" && sameCwd(root, cwd, true) {
				a.syncFollowCwdPreviewsWithRoot(snap, root)
			}
		}
		if a.Client != nil {
			a.requestRefresh()
		}
	}()
}

func (a *App) markShellHasCurCwdOnce(blockID string) {
	state := a.cwdTracker()
	state.mu.Lock()
	if state.runtimeInfoMarked[blockID] {
		state.mu.Unlock()
		return
	}
	state.runtimeInfoMarked[blockID] = true
	state.mu.Unlock()
	go a.markShellHasCurCwd(blockID)
}

func (a *App) markShellHasCurCwd(blockID string) {
	rpc := a.rpcClient()
	if rpc == nil || strings.TrimSpace(blockID) == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Best effort: older wavesrv builds that do not implement setrtinfo must
	// still keep cmd:cwd updates working.
	_ = rpc.Call(ctx, "setrtinfo", map[string]any{
		"oref": "block:" + blockID,
		"data": map[string]any{shellHasCurCwdRTKey: true},
	}, nil)
}

// syncFollowCwdPreviews keeps every followcwd preview block in snap pointed at
// the active tab's local Files root. It is called from terminal and preview
// rendering (so snapshot refresh and tab switches converge) and directly from
// the OSC 7 path after a terminal cwd update.
func (a *App) syncFollowCwdPreviews(snap *wavesrv.Snapshot) {
	if a == nil {
		return
	}
	if snap == nil {
		snap = a.currentSnapshot()
	}
	if snap == nil {
		return
	}
	if a.rpcClient() == nil && a.Client == nil {
		return
	}
	root := a.filesRootForSnapshot(snap)
	if strings.TrimSpace(root) == "" {
		return
	}
	root = cleanTerminalCwd(root, true)
	if root == "" || !filepath.IsAbs(root) || !existingDirPath(root) {
		return
	}
	a.syncFollowCwdPreviewsWithRoot(snap, root)
}

func (a *App) syncFollowCwdPreviewsWithRoot(snap *wavesrv.Snapshot, root string) {
	if a == nil || snap == nil {
		return
	}
	root = cleanTerminalCwd(root, true)
	if root == "" || !filepath.IsAbs(root) || !existingDirPath(root) {
		return
	}
	blocks := make([]*wavesrv.Block, 0, 4)
	for _, block := range snap.Blocks {
		if blockFollowsCwd(block) {
			blocks = append(blocks, block)
		}
	}
	if len(blocks) == 0 {
		return
	}
	sort.Slice(blocks, func(i, j int) bool { return blocks[i].OID < blocks[j].OID })
	state := a.cwdTracker()
	for _, block := range blocks {
		blockID := block.OID
		current, _ := block.Meta["file"].(string)
		current = strings.TrimSpace(current)

		state.mu.Lock()
		seenRoot, seen := state.previewRoots[blockID]
		inFlight := state.previewInFlight[blockID]
		if sameCwd(current, root, true) {
			state.previewRoots[blockID] = root
			if inFlight != "" && sameCwd(inFlight, root, true) {
				delete(state.previewInFlight, blockID)
			}
			state.mu.Unlock()
			continue
		}
		if seen && sameCwd(seenRoot, root, true) {
			// The terminal root did not change. Leave the block alone even if
			// the user opened a file or another directory in the tree.
			state.mu.Unlock()
			continue
		}
		if inFlight != "" {
			// Wait for the in-flight update to refresh the snapshot before
			// applying a newer root; avoids out-of-order SetMeta writes.
			state.mu.Unlock()
			continue
		}
		state.previewInFlight[blockID] = root
		state.mu.Unlock()
		a.updatePreviewFileMeta(snap, blockID, root)
	}
}

func (a *App) updatePreviewFileMeta(snap *wavesrv.Snapshot, blockID, root string) {
	state := a.cwdTracker()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := a.setBlockMeta(ctx, snap, blockID, map[string]any{"file": root})
		state.mu.Lock()
		if inFlight := state.previewInFlight[blockID]; inFlight != "" && sameCwd(inFlight, root, true) {
			delete(state.previewInFlight, blockID)
		}
		if err == nil {
			state.previewRoots[blockID] = root
		}
		state.mu.Unlock()
		if err != nil {
			a.post(func() { a.Error.Set(err.Error()) })
			return
		}
		if a.Client != nil {
			a.requestRefresh()
		}
	}()
}
