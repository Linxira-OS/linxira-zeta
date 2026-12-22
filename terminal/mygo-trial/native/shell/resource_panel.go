// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"fmt"
	"math"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	resourcePollInterval         = 1500 * time.Millisecond
	resourcePollTimeout          = 3 * time.Second
	resourceHoverCloseDelay      = 250 * time.Millisecond
	resourceTopProcessLimit      = 8
	resourceRestartErrorText     = "resource limits require restarting the terminal"
	resourceUnsupportedErrorText = "hard resource limits are not supported"
)

var (
	resourcePopoverStyle = s.Of(
		s.Width(390), s.MaxHeight(s.Px(640)),
		s.Padding(theme.SpaceMD), s.Gap(theme.SpaceSM),
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(theme.GlassPanelBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.GlassBorder),
		s.Radius(theme.RadiusLG), s.Shadow(theme.OverlayShadow),
	)
	resourcePanelBodyStyle = s.Of(
		s.Width(s.Fill), s.Gap(theme.SpaceSM),
		s.Direction(s.Vertical), s.Align(s.Stretch),
	)
	resourcePanelHeaderStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)
	resourceMetricRowStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	)
	resourceTableHeaderStyle = s.Of(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS), s.Padding(0, 0),
	)
	resourceTableRowStyle = s.Of(
		s.Width(s.Fill), s.Height(24), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS),
		s.Radius(theme.RadiusSM),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
	resourceInputStyle = s.Of(
		s.Width(s.Fill), s.Height(theme.ControlSM), s.MinHeight(s.Px(0)),
		s.Padding(0, theme.SpaceSM), s.FontSize(theme.FontSM),
		s.Radius(theme.RadiusSM),
	)
)

// resourcePanelState is the main-thread state of one tab hover panel. The
// popover's open signal is also dismissed by MyGo itself (outside press and
// Escape); watchResourcePanel keeps the poller in step with that.
type resourcePanelState struct {
	scope           i18n.Key
	label           string
	tabID           string
	childID         string
	blockIDs        []string
	limitBlockID    string
	limitLabel      string
	limitLocal      bool
	inactive        bool
	inactiveLoaded  bool
	inactiveLoading bool
	inactiveErr     string

	open         *ui.Signal[bool]
	cpuDraft     *ui.Signal[string]
	memDraft     *ui.Signal[string]
	hoverGen     uint64
	closeTimer   *time.Timer
	watched      bool
	draftPrimed  bool
	draftTouched bool
	applying     bool

	noticeKey    i18n.Key
	noticeArg    string
	noticeDetail string
	noticeTone   theme.Tone
}

type resourceModeKind int

const (
	resourceModeNone resourceModeKind = iota
	resourceModeSystemd
	resourceModeWindows
	resourceModeUnsupported
	resourceModeOther
)

type resourceControllerSnapshot struct {
	Status *wavesrv.ControllerStatusData
	Err    string
	Loaded bool
}

// resourceTreeAggregate is the deduped process tree for one tab's terminal
// scopes. HasCPU/HasRSS say whether any row reported a reading; Partial*
// say that some rows did not, so a total never pretends a missing value is 0.
type resourceTreeAggregate struct {
	Roots        []int
	MissingRoots []int
	MatchedRoots int
	Rows         []sysmon.ProcessInfo
	CPU          float64
	RSSMB        float64
	HasCPU       bool
	HasRSS       bool
	PartialCPU   bool
	PartialRSS   bool
}

type resourceApplyOutcome struct {
	Status          *wavesrv.ControllerStatusData
	ErrText         string
	RestartRequired bool
	Unsupported     bool
}

// ── Pure aggregation and draft helpers ─────────────────────────────────────

// aggregateResourceTrees walks each shell PID's descendants by PPID, keeps
// the first visit of every PID (so sibling terminal scopes never double
// count a shared descendant), and tolerates cycles and stale roots.
func aggregateResourceTrees(roots []int, procs []sysmon.ProcessInfo) resourceTreeAggregate {
	var agg resourceTreeAggregate
	byPID := make(map[int]sysmon.ProcessInfo, len(procs))
	children := make(map[int][]int, len(procs))
	for _, proc := range procs {
		if proc.PID <= 0 {
			continue
		}
		if _, exists := byPID[proc.PID]; exists {
			continue
		}
		byPID[proc.PID] = proc
		children[proc.PPID] = append(children[proc.PPID], proc.PID)
	}
	seenRoots := make(map[int]bool, len(roots))
	queue := make([]int, 0, len(roots))
	for _, root := range roots {
		if root <= 0 || seenRoots[root] {
			continue
		}
		seenRoots[root] = true
		agg.Roots = append(agg.Roots, root)
		if _, ok := byPID[root]; !ok {
			agg.MissingRoots = append(agg.MissingRoots, root)
			continue
		}
		agg.MatchedRoots++
		queue = append(queue, root)
	}
	seen := make(map[int]bool, len(procs))
	for len(queue) > 0 {
		pid := queue[0]
		queue = queue[1:]
		if seen[pid] {
			continue
		}
		seen[pid] = true
		proc, ok := byPID[pid]
		if !ok {
			continue
		}
		agg.Rows = append(agg.Rows, proc)
		for _, child := range children[pid] {
			if !seen[child] {
				queue = append(queue, child)
			}
		}
	}
	for _, proc := range agg.Rows {
		if proc.HasCPU {
			agg.CPU += proc.CPU
			agg.HasCPU = true
		} else {
			agg.PartialCPU = true
		}
		if proc.HasRSS {
			agg.RSSMB += proc.RSSMB
			agg.HasRSS = true
		} else {
			agg.PartialRSS = true
		}
	}
	return agg
}

// topResourceProcesses orders the attributed rows for the panel: rows with a
// CPU reading first (highest CPU), then by RSS and PID. The slice is copied.
func topResourceProcesses(rows []sysmon.ProcessInfo, limit int) []sysmon.ProcessInfo {
	out := append([]sysmon.ProcessInfo(nil), rows...)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.HasCPU != b.HasCPU {
			return a.HasCPU
		}
		if a.HasCPU && a.CPU != b.CPU {
			return a.CPU > b.CPU
		}
		if a.HasRSS != b.HasRSS {
			return a.HasRSS
		}
		if a.HasRSS && a.RSSMB != b.RSSMB {
			return a.RSSMB > b.RSSMB
		}
		return a.PID < b.PID
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

// parseResourceLimitDrafts validates the visual draft. Blank means 0
// (unlimited); CPU may be fractional; memory must be a whole MB count.
func parseResourceLimitDrafts(cpuRaw, memRaw string) (float64, int64, i18n.Key) {
	cpuRaw = strings.TrimSpace(cpuRaw)
	memRaw = strings.TrimSpace(memRaw)
	cpu := float64(0)
	if cpuRaw != "" {
		value, err := strconv.ParseFloat(cpuRaw, 64)
		if err != nil || math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
			return 0, 0, i18n.ResourceInvalidCPU
		}
		cpu = value
	}
	mem := int64(0)
	if memRaw != "" {
		value, err := strconv.ParseInt(memRaw, 10, 64)
		if err != nil || value < 0 {
			return 0, 0, i18n.ResourceInvalidMemory
		}
		mem = value
	}
	return cpu, mem, ""
}

func formatResourceNumber(value float64) string {
	if math.Trunc(value) == value {
		return strconv.FormatInt(int64(value), 10)
	}
	return strconv.FormatFloat(value, 'f', -1, 64)
}

func formatResourcePercent(value float64) string {
	return fmt.Sprintf("%.1f%%", value)
}

func formatResourceMemoryMB(value float64) string {
	if value >= 1024 {
		return fmt.Sprintf("%.1f GB", value/1024)
	}
	return fmt.Sprintf("%.1f MB", value)
}

func classifyResourceMode(raw string) resourceModeKind {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "systemd-scope":
		return resourceModeSystemd
	case "windows-job":
		return resourceModeWindows
	case "unsupported":
		return resourceModeUnsupported
	case "":
		return resourceModeNone
	default:
		return resourceModeOther
	}
}

func resourceRestartRequiredText(text string) bool {
	return strings.Contains(strings.ToLower(text), resourceRestartErrorText)
}

func resourceUnsupportedText(text string) bool {
	return strings.Contains(strings.ToLower(text), resourceUnsupportedErrorText)
}

// resourceLimitPlatformSupported reports whether the local OS has a real
// hard-cap mechanism. macOS is read-only, as ADR-0187 requires.
func resourceLimitPlatformSupported(goos string) bool {
	return goos == "linux" || goos == "windows"
}

// resourceLocalTerminalBlock reports whether the block runs on this machine.
// WSL is deliberately not local for hard caps (WSL and SSH report unsupported).
func resourceLocalTerminalBlock(block *wavesrv.Block) bool {
	conn := strings.ToLower(blockConnectionName(block))
	return conn == "" || conn == "local" || strings.HasPrefix(conn, "local:")
}

// resourceLimitSupportedFor combines the reported scope mode with the host
// platform and the block's connection. An empty mode is the supported
// unlimited state only for a local Windows/Linux terminal; on macOS or a
// remote connection it must not enable Apply.
func resourceLimitSupportedFor(goos string, status *wavesrv.ControllerStatusData, local bool) bool {
	if status == nil {
		return resourceLimitPlatformSupported(goos) && local
	}
	switch classifyResourceMode(status.ResourceMode) {
	case resourceModeSystemd, resourceModeWindows:
		return true
	case resourceModeUnsupported, resourceModeOther:
		return false
	default:
		return resourceLimitPlatformSupported(goos) && local
	}
}

func resourceLimitSupported(status *wavesrv.ControllerStatusData, local bool) bool {
	return resourceLimitSupportedFor(runtime.GOOS, status, local)
}

// ── Panel scope resolution ─────────────────────────────────────────────────

func (a *App) resourcePanelStateFor(key string) *resourcePanelState {
	if a.resourcePanels == nil {
		a.resourcePanels = make(map[string]*resourcePanelState)
	}
	state := a.resourcePanels[key]
	if state == nil {
		state = &resourcePanelState{
			open:     ui.NewSignal(false),
			cpuDraft: ui.NewSignal(""),
			memDraft: ui.NewSignal(""),
		}
		a.resourcePanels[key] = state
	}
	return state
}

func (a *App) resourceTabPanel(tab TabEntry, label string) *resourcePanelState {
	state := a.resourcePanelStateFor("tab:" + tab.ID)
	state.scope = i18n.ResourceScopeTab
	state.label = label
	state.tabID = tab.ID
	state.childID = ""
	a.refreshResourcePanelScope(state)
	return state
}

func (a *App) resourcePaneTabPanel(snap *wavesrv.Snapshot, pane *wavesrv.Block, childID, label string) *resourcePanelState {
	state := a.resourcePanelStateFor("pane:" + pane.OID + ":" + childID)
	state.scope = i18n.ResourceScopePaneTab
	state.label = label
	state.tabID = ""
	if snap != nil {
		state.tabID = snap.TabID
	}
	state.childID = childID
	a.refreshResourcePanelScope(state)
	return state
}

// refreshResourcePanelScope recomputes which terminal blocks the panel speaks
// for. It runs on render and again when a hover opens the panel so a focus
// change made since the last tab render is respected.
func (a *App) refreshResourcePanelScope(state *resourcePanelState) {
	if state == nil {
		return
	}
	state.inactive = false
	state.blockIDs = nil
	state.limitBlockID = ""
	state.limitLabel = ""
	snap := a.currentSnapshot()
	if snap == nil {
		state.inactive = true
		if state.scope == i18n.ResourceScopeTab {
			state.blockIDs = nil
		}
		return
	}
	switch state.scope {
	case i18n.ResourceScopePaneTab:
		if snap.TabID != state.tabID {
			state.inactive = true
			return
		}
		child := snap.Blocks[state.childID]
		if !isTerminalBlock(child) {
			state.limitLocal = false
			return
		}
		state.blockIDs = []string{state.childID}
		state.limitBlockID = state.childID
		state.limitLabel = a.blockTitleText(snap, state.childID)
		state.limitLocal = resourceLocalTerminalBlock(child)
	default:
		if snap.TabID != state.tabID {
			if state.inactiveLoaded {
				state.inactive = false
				return
			}
			state.inactive = true
			return
		}
		ids := terminalBlockIDsInActiveTab(snap)
		state.blockIDs = ids
		state.limitBlockID = a.tabResourceLimitTarget(snap, ids)
		state.limitLabel = a.blockTitleText(snap, state.limitBlockID)
		state.limitLocal = resourceLocalTerminalBlock(snap.Blocks[state.limitBlockID])
		state.inactiveLoaded = true
		state.inactiveErr = ""
		state.inactive = false
	}
	if state.open != nil && state.open.Peek() {
		a.refreshResourcePollSet()
	}
}

// terminalBlockIDsInActiveTab lists every terminal scope in the loaded tab,
// in layout order, including inactive tabs inside pane blocks.
func terminalBlockIDsInActiveTab(snap *wavesrv.Snapshot) []string {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil {
		return nil
	}
	var ids []string
	seen := make(map[string]bool)
	add := func(id string) {
		if id == "" || seen[id] {
			return
		}
		block := snap.Blocks[id]
		if !isTerminalBlock(block) {
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}
	var walk func(node *wavesrv.LayoutNode)
	walk = func(node *wavesrv.LayoutNode) {
		if node == nil {
			return
		}
		if len(node.Children) == 0 {
			if node.Data == nil {
				return
			}
			leaf := snap.Blocks[node.Data.BlockID]
			if leaf != nil {
				if view, _ := leaf.Meta["view"].(string); view == "pane" {
					for _, child := range leaf.SubBlockIDs {
						add(child)
					}
					return
				}
			}
			add(node.Data.BlockID)
			return
		}
		for _, child := range node.Children {
			walk(child)
		}
	}
	walk(snap.Layout.RootNode)
	return ids
}

func (a *App) tabResourceLimitTarget(snap *wavesrv.Snapshot, terminalIDs []string) string {
	if snap == nil || len(terminalIDs) == 0 {
		return ""
	}
	focused := focusedActiveBlockID(snap, a.focusedNode.Peek())
	if isTerminalBlock(snap.Blocks[focused]) {
		return focused
	}
	return terminalIDs[0]
}

// resourcePerformanceSnapshot returns the latest sampler frame for process
// attribution without cloning slices the sampler replaces wholesale. The
// rows are read-only here, as in performanceOverview.
func (a *App) resourcePerformanceSnapshot() (sysmon.Snapshot, bool) {
	a.perfMu.Lock()
	defer a.perfMu.Unlock()
	return a.perfSnapshot, a.perfReady
}

// ── Status cache and polling ───────────────────────────────────────────────

func (a *App) resourceControllerSnapshot(blockID string) resourceControllerSnapshot {
	out := resourceControllerSnapshot{}
	if blockID == "" {
		return out
	}
	a.resourceMu.Lock()
	status := a.resourceStatuses[blockID]
	errText := a.resourceErrors[blockID]
	a.resourceMu.Unlock()
	if status != nil {
		copied := *status
		out.Status = &copied
		out.Loaded = true
	}
	out.Err = errText
	return out
}

func (a *App) storeResourceStatus(blockID string, status *wavesrv.ControllerStatusData, err error) {
	if blockID == "" {
		return
	}
	a.resourceMu.Lock()
	if a.resourceStatuses == nil {
		a.resourceStatuses = make(map[string]*wavesrv.ControllerStatusData)
	}
	if a.resourceErrors == nil {
		a.resourceErrors = make(map[string]string)
	}
	if err != nil {
		a.resourceErrors[blockID] = err.Error()
	} else {
		delete(a.resourceErrors, blockID)
		if status != nil {
			copied := *status
			if copied.BlockID == "" {
				copied.BlockID = blockID
			}
			a.resourceStatuses[blockID] = &copied
		}
	}
	a.resourceMu.Unlock()
	a.bumpResourceRev()
	a.primeOpenResourceDrafts()
}

func (a *App) bumpResourceRev() {
	if a == nil || a.resourceRev == nil {
		return
	}
	a.resourceRev.Set(a.resourceRev.Peek() + 1)
}

// watchResourcePanel follows the popover's open signal, which MyGo itself
// clears on Escape or an outside press. The poller runs only while at least
// one watched panel is open.
func (a *App) watchResourcePanel(state *resourcePanelState) {
	if state == nil || state.watched || state.open == nil {
		return
	}
	state.watched = true
	ui.Watch(func() bool { return state.open.Get() }, func(open, prev bool) {
		if open == prev {
			return
		}
		if open {
			a.primeResourceDrafts(state)
		}
		a.refreshResourcePollSet()
	})
}

func (a *App) refreshResourcePollSet() {
	if a == nil {
		return
	}
	closed := a.isClosed()
	ids := make(map[string]bool)
	for _, state := range a.resourcePanels {
		if state == nil || state.open == nil || !state.open.Peek() {
			continue
		}
		for _, id := range state.blockIDs {
			if id != "" {
				ids[id] = true
			}
		}
	}
	var startCtx context.Context
	var startCancel context.CancelFunc
	var stopCancel context.CancelFunc
	a.resourceMu.Lock()
	a.resourcePollIDs = ids
	if len(ids) > 0 && a.Client != nil && !a.resourcePolling && !closed {
		startCtx, startCancel = context.WithCancel(context.Background())
		a.resourcePollCancel = startCancel
		a.resourcePolling = true
	}
	if (len(ids) == 0 || a.Client == nil) && a.resourcePolling {
		stopCancel = a.resourcePollCancel
		a.resourcePollCancel = nil
		a.resourcePolling = false
	}
	a.resourceMu.Unlock()
	if stopCancel != nil {
		stopCancel()
	}
	if startCtx != nil {
		go a.resourcePollLoop(startCtx)
	}
}

func (a *App) stopResourcePolling() {
	a.resourceMu.Lock()
	cancel := a.resourcePollCancel
	a.resourcePollCancel = nil
	a.resourcePolling = false
	a.resourcePollIDs = make(map[string]bool)
	a.resourceMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

func (a *App) resourcePollLoop(ctx context.Context) {
	ticker := time.NewTicker(resourcePollInterval)
	defer ticker.Stop()
	for {
		a.pollResourceStatusesOnce(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (a *App) pollResourceStatusesOnce(ctx context.Context) {
	a.resourceMu.Lock()
	ids := make([]string, 0, len(a.resourcePollIDs))
	for id := range a.resourcePollIDs {
		ids = append(ids, id)
	}
	a.resourceMu.Unlock()
	sort.Strings(ids)
	for _, id := range ids {
		if ctx.Err() != nil || a.isClosed() || a.Client == nil {
			return
		}
		reqCtx, cancel := context.WithTimeout(ctx, resourcePollTimeout)
		status, err := a.Client.ControllerStatus(reqCtx, id)
		cancel()
		if ctx.Err() != nil {
			return
		}
		a.post(func() {
			if a.isClosed() {
				return
			}
			a.storeResourceStatus(id, status, err)
		})
	}
}

func (a *App) closeResourcePanels() {
	a.stopResourcePolling()
	for _, state := range a.resourcePanels {
		if state != nil && state.closeTimer != nil {
			state.closeTimer.Stop()
			state.closeTimer = nil
		}
	}
}

// ── Hover and apply behavior ───────────────────────────────────────────────

func (a *App) resourcePanelHover(state *resourcePanelState, in bool) {
	if state == nil || state.open == nil {
		return
	}
	if in {
		state.hoverGen++
		if state.closeTimer != nil {
			state.closeTimer.Stop()
			state.closeTimer = nil
		}
		if !state.open.Peek() {
			state.draftPrimed = false
			state.draftTouched = false
			state.noticeKey = ""
			state.noticeArg = ""
			state.noticeDetail = ""
			state.noticeTone = ""
			for _, other := range a.resourcePanels {
				if other != nil && other != state && other.open != nil && other.open.Peek() {
					other.open.Set(false)
				}
			}
			a.refreshResourcePanelScope(state)
			a.primeResourceDrafts(state)
			a.ensurePerformanceSampler()
			state.open.Set(true)
			a.ensureInactiveResourceBlocks(state)
		}
		return
	}
	gen := state.hoverGen
	if state.closeTimer != nil {
		state.closeTimer.Stop()
	}
	state.closeTimer = time.AfterFunc(resourceHoverCloseDelay, func() {
		a.post(func() {
			if a.isClosed() || state.hoverGen != gen {
				return
			}
			if state.open.Peek() {
				state.open.Set(false)
			}
		})
	})
}

// registerResourcePanelPruneWatch closes a hover panel whose tab or pane tab
// left the workspace, so a removed surface never keeps its poller running.
func (a *App) registerResourcePanelPruneWatch() {
	if a == nil || a.resourcePruneWatch {
		return
	}
	a.resourcePruneWatch = true
	ui.Watch(func() string {
		keys := make([]string, 0, len(a.Tabs.Peek())+8)
		for _, tab := range a.Tabs.Get() {
			keys = append(keys, "tab:"+tab.ID)
		}
		snap := a.Snapshot.Get()
		if snap != nil {
			for _, block := range snap.Blocks {
				if block == nil {
					continue
				}
				view, _ := block.Meta["view"].(string)
				if view != "pane" {
					continue
				}
				for _, childID := range block.SubBlockIDs {
					keys = append(keys, "pane:"+block.OID+":"+childID)
				}
			}
		}
		sort.Strings(keys)
		return strings.Join(keys, "\x00")
	}, func(current, previous string) {
		if current == previous {
			return
		}
		valid := make(map[string]bool)
		for _, key := range strings.Split(current, "\x00") {
			if key != "" {
				valid[key] = true
			}
		}
		for key, state := range a.resourcePanels {
			if state == nil || state.open == nil || !state.open.Peek() {
				continue
			}
			if !strings.HasPrefix(key, "tab:") && !strings.HasPrefix(key, "pane:") {
				continue
			}
			if !valid[key] {
				state.open.Set(false)
			}
		}
	})
}

// ensureInactiveResourceBlocks loads the terminal block identities of a tab
// that is not the active snapshot. The snapshot API only resolves the current
// tab, so an inactive hovered tab fetches its own tab/layout/block metadata
// once per open; the controller poller then treats it like any other scope.
func (a *App) ensureInactiveResourceBlocks(state *resourcePanelState) {
	if state == nil || state.scope != i18n.ResourceScopeTab || !state.inactive ||
		state.inactiveLoaded || state.inactiveLoading || state.tabID == "" || a.Client == nil {
		return
	}
	if snap := a.currentSnapshot(); snap != nil && snap.TabID == state.tabID {
		a.refreshResourcePanelScope(state)
		return
	}
	state.inactiveLoading = true
	state.inactiveErr = ""
	a.bumpResourceRev()
	tabID := state.tabID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		ids, titles, locals, errText := a.loadInactiveTabTerminals(ctx, tabID)
		a.post(func() {
			if a.isClosed() {
				return
			}
			state.inactiveLoading = false
			if snap := a.currentSnapshot(); snap != nil && snap.TabID == tabID {
				a.refreshResourcePanelScope(state)
				return
			}
			if errText != "" {
				state.inactiveErr = errText
				a.bumpResourceRev()
				return
			}
			state.inactiveLoaded = true
			state.inactive = false
			state.blockIDs = ids
			state.limitBlockID = ""
			state.limitLabel = ""
			if len(ids) > 0 {
				state.limitBlockID = ids[0]
				state.limitLabel = titles[ids[0]]
				state.limitLocal = locals[ids[0]]
				if state.limitLabel == "" {
					state.limitLabel = a.t(i18n.BlockTerminal)
				}
			}
			a.primeResourceDrafts(state)
			a.refreshResourcePollSet()
			a.bumpResourceRev()
		})
	}()
}

func (a *App) loadInactiveTabTerminals(ctx context.Context, tabID string) ([]string, map[string]string, map[string]bool, string) {
	tab, err := a.Client.GetTab(ctx, tabID)
	if err != nil {
		return nil, nil, nil, err.Error()
	}
	blockIDs := append([]string(nil), tab.BlockIDs...)
	seen := make(map[string]bool, len(blockIDs))
	for _, id := range blockIDs {
		seen[id] = true
	}
	if tab.LayoutState != "" {
		if layout, err := a.Client.GetLayout(ctx, tab.LayoutState); err == nil && layout != nil {
			var walk func(node *wavesrv.LayoutNode)
			walk = func(node *wavesrv.LayoutNode) {
				if node == nil {
					return
				}
				if node.Data != nil && node.Data.BlockID != "" && !seen[node.Data.BlockID] {
					seen[node.Data.BlockID] = true
					blockIDs = append(blockIDs, node.Data.BlockID)
				}
				for _, child := range node.Children {
					walk(child)
				}
			}
			walk(layout.RootNode)
		}
	}
	ids := make([]string, 0, 4)
	titles := make(map[string]string, 4)
	locals := make(map[string]bool, 4)
	for _, id := range blockIDs {
		if ctx.Err() != nil {
			return nil, nil, nil, ctx.Err().Error()
		}
		block, err := a.Client.GetBlock(ctx, id)
		if err != nil || !isTerminalBlock(block) {
			continue
		}
		ids = append(ids, id)
		title := ""
		if block != nil {
			for _, key := range []string{"title", "name"} {
				if value, ok := block.Meta[key].(string); ok && strings.TrimSpace(value) != "" {
					title = value
					break
				}
			}
		}
		titles[id] = title
		locals[id] = resourceLocalTerminalBlock(block)
	}
	return ids, titles, locals, ""
}

func (a *App) primeOpenResourceDrafts() {
	for _, state := range a.resourcePanels {
		if state != nil && state.open != nil && state.open.Peek() {
			a.primeResourceDrafts(state)
		}
	}
}

func (a *App) primeResourceDrafts(state *resourcePanelState) {
	if state == nil || state.draftPrimed || state.draftTouched || state.limitBlockID == "" {
		return
	}
	snapshot := a.resourceControllerSnapshot(state.limitBlockID)
	if !snapshot.Loaded || snapshot.Status == nil {
		return
	}
	state.draftPrimed = true
	switch classifyResourceMode(snapshot.Status.ResourceMode) {
	case resourceModeSystemd, resourceModeWindows:
		state.cpuDraft.Set(formatResourceNumber(snapshot.Status.ResourceCPUCores))
		state.memDraft.Set(strconv.FormatInt(snapshot.Status.ResourceMemoryMB, 10))
	case resourceModeNone:
		if resourceLimitSupported(snapshot.Status, state.limitLocal) {
			state.cpuDraft.Set("0")
			state.memDraft.Set("0")
		}
	}
}

func (a *App) applyResourceLimitsState(state *resourcePanelState) {
	if state == nil || state.applying {
		return
	}
	state.draftTouched = true
	target := state.limitBlockID
	if target == "" {
		state.noticeKey = i18n.ResourceNoLimitTarget
		state.noticeTone = theme.ToneWarning
		a.bumpResourceRev()
		return
	}
	cpu, memoryMB, invalidKey := parseResourceLimitDrafts(state.cpuDraft.Peek(), state.memDraft.Peek())
	if invalidKey != "" {
		state.noticeKey = invalidKey
		state.noticeArg = ""
		state.noticeDetail = ""
		state.noticeTone = theme.ToneError
		a.bumpResourceRev()
		return
	}
	if a.Client == nil {
		state.noticeKey = i18n.ResourceApplyErrorFormat
		state.noticeArg = "wavesrv client is not ready"
		state.noticeTone = theme.ToneError
		a.bumpResourceRev()
		return
	}
	state.applying = true
	state.noticeKey = ""
	state.noticeArg = ""
	state.noticeDetail = ""
	a.bumpResourceRev()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
		defer cancel()
		outcome := a.setResourceLimitsRPC(ctx, target, cpu, memoryMB)
		a.post(func() {
			if a.isClosed() {
				return
			}
			state.applying = false
			if outcome.Status != nil {
				a.storeResourceStatus(target, outcome.Status, nil)
			}
			switch {
			case outcome.RestartRequired:
				state.noticeKey = i18n.ResourceRestartRequiredNotice
				state.noticeArg = ""
				state.noticeDetail = outcome.ErrText
				state.noticeTone = theme.ToneWarning
			case outcome.Unsupported:
				state.noticeKey = i18n.ResourceUnsupportedErrorFormat
				state.noticeArg = outcome.ErrText
				state.noticeDetail = ""
				state.noticeTone = theme.ToneError
			case outcome.ErrText != "":
				state.noticeKey = i18n.ResourceApplyErrorFormat
				state.noticeArg = outcome.ErrText
				state.noticeDetail = ""
				state.noticeTone = theme.ToneError
			case outcome.Status != nil && classifyResourceMode(outcome.Status.ResourceMode) != resourceModeNone &&
				classifyResourceMode(outcome.Status.ResourceMode) != resourceModeUnsupported:
				state.noticeKey = i18n.ResourceAppliedFormat
				state.noticeArg = a.resourceLimitSummary(outcome.Status, state.limitLocal)
				state.noticeDetail = ""
				state.noticeTone = theme.ToneSuccess
			default:
				state.noticeKey = i18n.ResourceApplyAccepted
				state.noticeArg = ""
				state.noticeDetail = ""
				state.noticeTone = theme.ToneSuccess
			}
			a.bumpResourceRev()
			// Refresh from the backend rather than trusting drafts as caps.
			a.refreshResourcePollSet()
		})
	}()
}

func (a *App) setResourceLimitsRPC(ctx context.Context, blockID string, cpu float64, memoryMB int64) resourceApplyOutcome {
	status, err := a.Client.SetResourceLimits(ctx, blockID, cpu, memoryMB)
	if err != nil {
		text := err.Error()
		return resourceApplyOutcome{
			ErrText:         text,
			RestartRequired: resourceRestartRequiredText(text),
			Unsupported:     resourceUnsupportedText(text),
		}
	}
	if status != nil && status.BlockID == "" {
		copied := *status
		copied.BlockID = blockID
		status = &copied
	}
	return resourceApplyOutcome{Status: status}
}

// ── Panel rendering ────────────────────────────────────────────────────────

func (a *App) renderResourcePanel(panel ui.Element, state *resourcePanelState) {
	panel.Style(resourcePopoverStyle)
	panel.Label(a.tf(i18n.ResourcePanelTitleFormat, state.label))
	panel.OnHover(func(in bool) {
		if in {
			state.hoverGen++
			if state.closeTimer != nil {
				state.closeTimer.Stop()
				state.closeTimer = nil
			}
			if !state.open.Peek() {
				state.open.Set(true)
			}
			return
		}
		a.resourcePanelHover(state, false)
	})
	ui.Dynamic(func() {
		_ = a.locale.Get()
		_ = a.resourceRev.Get()
		a.renderResourcePanelBody(state)
	})
}

func (a *App) renderResourcePanelBody(state *resourcePanelState) {
	ui.Column().Style(resourcePanelBodyStyle).Children(func() {
		ui.Row().Style(resourcePanelHeaderStyle).Children(func() {
			ui.Icon(widgets.Icons.CPU).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.Accent),
			)
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
				ui.Text(a.tf(i18n.ResourcePanelTitleFormat, state.label)).Style(
					s.FontSize(theme.FontMD), s.FontWeight(s.Semibold),
					s.SingleLine(true), s.MinWidth(s.Px(0)),
				)
				ui.Text(a.t(state.scope)).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			})
		})
		if state.inactive {
			if state.inactiveLoading {
				ui.Text(a.t(i18n.ResourceConnecting)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
				return
			}
			ui.Text(a.t(i18n.ResourceInactiveTab)).Style(
				s.FontSize(theme.FontSM), muted, s.Wrap(true),
			)
			if state.inactiveErr != "" {
				ui.Text(a.tf(i18n.ResourceControllerErrorFormat, state.inactiveErr)).Style(
					s.FontSize(theme.FontXS), theme.TextMuted, s.Wrap(true),
				)
			}
			return
		}
		if len(state.blockIDs) == 0 {
			ui.Text(a.t(i18n.ResourceNoTerminal)).Style(
				s.FontSize(theme.FontSM), muted, s.Wrap(true),
			)
			return
		}
		a.renderResourceUsage(state)
		ui.Box().Style(s.Width(s.Fill), s.Height(theme.Hairline), s.Background(theme.BorderSubtle))
		a.renderResourceLimits(state)
	})
}

func (a *App) renderResourceUsage(state *resourcePanelState) {
	snapshots := make([]resourceControllerSnapshot, 0, len(state.blockIDs))
	roots := make([]int, 0, len(state.blockIDs))
	loaded := 0
	pending := 0
	for _, id := range state.blockIDs {
		snapshot := a.resourceControllerSnapshot(id)
		snapshots = append(snapshots, snapshot)
		if snapshot.Loaded {
			loaded++
			if snapshot.Status != nil && snapshot.Status.ShellProcPid > 0 {
				roots = append(roots, snapshot.Status.ShellProcPid)
			}
		} else if snapshot.Err == "" {
			pending++
		}
	}
	if loaded == 0 {
		if pending > 0 {
			ui.Text(a.t(i18n.ResourceConnecting)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			return
		}
		ui.Text(a.t(i18n.ResourceUnavailable)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Medium),
			s.TextColor(theme.ToneText(theme.ToneError)),
		)
		for _, snapshot := range snapshots {
			if snapshot.Err != "" {
				ui.Text(a.tf(i18n.ResourceControllerErrorFormat, snapshot.Err)).Style(
					s.FontSize(theme.FontXS), theme.TextMuted, s.Wrap(true),
				)
			}
		}
		return
	}
	if pending > 0 {
		ui.Text(a.t(i18n.ResourceSomeConnecting)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
	}
	for _, snapshot := range snapshots {
		if snapshot.Err != "" {
			ui.Text(a.tf(i18n.ResourceControllerErrorFormat, snapshot.Err)).Style(
				s.FontSize(theme.FontXS), theme.TextMuted, s.Wrap(true),
			)
		}
	}
	if len(roots) == 0 {
		ui.Text(a.t(i18n.ResourceNoShellPID)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		return
	}
	perfSnap, ready := a.resourcePerformanceSnapshot()
	if !ready {
		ui.Text(a.t(i18n.ResourceWaitingSample)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		return
	}
	agg := aggregateResourceTrees(roots, perfSnap.Processes)
	if len(agg.Rows) == 0 {
		ui.Text(a.t(i18n.ResourceNoTree)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		return
	}
	cpuText := a.t(i18n.ResourceCPUUnavailable)
	if agg.HasCPU {
		cpuText = formatResourcePercent(agg.CPU)
	}
	memText := a.t(i18n.ResourceCPUUnavailable)
	if agg.HasRSS {
		memText = formatResourceMemoryMB(agg.RSSMB)
	}
	ui.Row().Style(resourceMetricRowStyle).Children(func() {
		ui.Text(a.t(i18n.ResourceCPU)).Style(s.Width(72), s.FontSize(theme.FontSM), muted)
		ui.Text(cpuText).Style(
			s.Grow(1), s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
	})
	ui.Row().Style(resourceMetricRowStyle).Children(func() {
		ui.Text(a.t(i18n.ResourceMemory)).Style(s.Width(72), s.FontSize(theme.FontSM), muted)
		ui.Text(memText).Style(
			s.Grow(1), s.FontSize(theme.FontMD), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
	})
	ui.Text(a.tf(i18n.ResourceProcessCountFormat, len(agg.Rows))).Style(
		s.FontSize(theme.FontXS), muted, s.SingleLine(true),
	)
	if agg.PartialCPU || agg.PartialRSS {
		ui.Text(a.t(i18n.ResourcePartialData)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
	}
	top := topResourceProcesses(agg.Rows, resourceTopProcessLimit)
	widgets.SectionLabel(a.t(i18n.ResourceTopProcesses))
	ui.Row().Style(resourceTableHeaderStyle).Children(func() {
		ui.Text(a.t(i18n.ResourceProcess)).Style(
			s.Grow(1), s.FontSize(theme.FontXS), muted, s.SingleLine(true),
		)
		ui.Text(a.t(i18n.ProcessCPUPercent)).Style(
			s.Width(58), s.FontSize(theme.FontXS), muted, s.TextAlign(s.End), s.SingleLine(true),
		)
		ui.Text(a.t(i18n.ProcessMemoryRSS)).Style(
			s.Width(82), s.FontSize(theme.FontXS), muted, s.TextAlign(s.End), s.SingleLine(true),
		)
	})
	for _, proc := range top {
		proc := proc
		cpu := "—"
		if proc.HasCPU {
			cpu = formatResourcePercent(proc.CPU)
		}
		rss := "—"
		if proc.HasRSS {
			rss = formatResourceMemoryMB(proc.RSSMB)
		}
		ui.Row().Style(resourceTableRowStyle).Children(func() {
			ui.Text(proc.Name).Tooltip(fmt.Sprintf("PID %d", proc.PID)).Style(
				s.Grow(1), s.FontSize(theme.FontSM), s.SingleLine(true), s.MinWidth(s.Px(0)),
			)
			ui.Text(cpu).Style(
				s.Width(58), s.FontSize(theme.FontXS), theme.TextMuted,
				s.TextAlign(s.End), s.SingleLine(true),
			)
			ui.Text(rss).Style(
				s.Width(82), s.FontSize(theme.FontXS), theme.TextMuted,
				s.TextAlign(s.End), s.SingleLine(true),
			)
		})
	}
}

func (a *App) renderResourceLimits(state *resourcePanelState) {
	widgets.SectionLabel(a.t(i18n.ResourceLimits))
	if state.limitBlockID == "" {
		ui.Text(a.t(i18n.ResourceNoLimitTarget)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		return
	}
	target := a.resourceControllerSnapshot(state.limitBlockID)
	targetLabel := strings.TrimSpace(state.limitLabel)
	if targetLabel == "" {
		targetLabel = shortID(state.limitBlockID)
	}
	ui.Text(a.tf(i18n.ResourceLimitTargetFormat, fmt.Sprintf("%s (%s)", targetLabel, shortID(state.limitBlockID)))).
		Tooltip(state.limitBlockID).
		Style(s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true))
	mode := resourceModeNone
	if target.Status != nil {
		mode = classifyResourceMode(target.Status.ResourceMode)
	}
	capable := resourceLimitSupported(target.Status, state.limitLocal)
	ui.Text(a.tf(i18n.ResourceModeFormat, a.resourceModeLabel(target.Status))).Style(
		s.FontSize(theme.FontXS), muted, s.Wrap(true),
	)
	ui.Text(a.tf(i18n.ResourceCurrentFormat, a.resourceLimitSummary(target.Status, state.limitLocal))).Style(
		s.FontSize(theme.FontXS), muted, s.Wrap(true),
	)
	if !target.Loaded && target.Err == "" {
		ui.Text(a.t(i18n.ResourceConnecting)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
	}
	if target.Err != "" {
		ui.Text(a.tf(i18n.ResourceControllerErrorFormat, target.Err)).Style(
			s.FontSize(theme.FontXS), s.TextColor(theme.ToneText(theme.ToneError)), s.Wrap(true),
		)
	}
	if target.Status != nil && strings.TrimSpace(target.Status.ResourceError) != "" {
		errorText := strings.TrimSpace(target.Status.ResourceError)
		if resourceRestartRequiredText(errorText) {
			ui.Text(a.t(i18n.ResourceRestartRequired)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				s.TextColor(theme.ToneText(theme.ToneWarning)),
			)
			ui.Text(errorText).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		} else if mode == resourceModeUnsupported {
			ui.Text(a.tf(i18n.ResourceUnsupportedErrorFormat, errorText)).Style(
				s.FontSize(theme.FontXS), s.TextColor(theme.ToneText(theme.ToneError)), s.Wrap(true),
			)
		} else {
			ui.Text(a.tf(i18n.ResourceControllerErrorFormat, errorText)).Style(
				s.FontSize(theme.FontXS), s.TextColor(theme.ToneText(theme.ToneError)), s.Wrap(true),
			)
		}
	}
	if !capable && (target.Status == nil || strings.TrimSpace(target.Status.ResourceError) == "") {
		ui.Text(a.t(i18n.ResourceUnsupportedReason)).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
	}
	inputDisabled := !capable || state.applying
	ui.Row().Style(resourceMetricRowStyle).Children(func() {
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
			ui.Text(a.t(i18n.ResourceCPUcores)).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			cpuInput := ui.TextInput(state.cpuDraft).
				OnChange(func() { state.draftTouched = true }).
				Placeholder("0").
				Label(a.t(i18n.ResourceCPUcores)).
				Style(resourceInputStyle)
			if inputDisabled {
				cpuInput.Disabled(true)
			}
		})
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
			ui.Text(a.t(i18n.ResourceMemoryMB)).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			memInput := ui.TextInput(state.memDraft).
				OnChange(func() { state.draftTouched = true }).
				Placeholder("0").
				Label(a.t(i18n.ResourceMemoryMB)).
				Style(resourceInputStyle)
			if inputDisabled {
				memInput.Disabled(true)
			}
		})
	})
	ui.Text(a.t(i18n.ResourceUnlimitedHint)).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))

	applyDisabled := target.Loaded && target.Err == "" && capable && !state.applying
	applyLabel := a.t(i18n.ResourceApply)
	if state.applying {
		applyLabel = a.t(i18n.ResourceApplying)
	}
	apply := ui.PrimaryButton(applyLabel).
		Style(s.Height(theme.ControlSM), s.Padding(0, theme.SpaceMD),
			s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM)).
		OnClick(func() { a.applyResourceLimitsState(state) })
	if !applyDisabled {
		reason := i18n.ResourceApplyDisabledStatus
		if !capable {
			reason = i18n.ResourceApplyUnsupported
		}
		apply = apply.Disabled(true).Tooltip(a.t(reason))
	}
	if state.noticeKey != "" {
		text := a.t(state.noticeKey)
		if state.noticeArg != "" {
			text = a.tf(state.noticeKey, state.noticeArg)
		}
		tone := state.noticeTone
		if tone == "" {
			tone = theme.ToneMuted
		}
		ui.Text(text).Style(
			s.FontSize(theme.FontXS), s.FontWeight(s.Medium),
			s.TextColor(theme.ToneText(tone)), s.Wrap(true),
		)
		if state.noticeDetail != "" {
			ui.Text(state.noticeDetail).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
	}
	restartNeeded := state.noticeKey == i18n.ResourceRestartRequiredNotice ||
		(target.Status != nil && resourceRestartRequiredText(target.Status.ResourceError))
	if restartNeeded {
		ui.Button(a.t(i18n.TerminalRestart)).OnClick(func() {
			blockID := state.limitBlockID
			if blockID == "" {
				return
			}
			state.noticeKey = i18n.ResourceRestartRequiredNotice
			state.noticeDetail = ""
			state.noticeTone = theme.ToneWarning
			a.restartTerminalBlock(blockID)
			if state.open != nil {
				state.open.Set(false)
			}
			a.bumpResourceRev()
		})
	}
}

func (a *App) resourceModeLabel(status *wavesrv.ControllerStatusData) string {
	if status == nil {
		return a.t(i18n.ResourceModeNone)
	}
	switch classifyResourceMode(status.ResourceMode) {
	case resourceModeSystemd:
		return a.t(i18n.ResourceModeSystemd)
	case resourceModeWindows:
		return a.t(i18n.ResourceModeWindows)
	case resourceModeUnsupported:
		return a.t(i18n.ResourceModeUnsupported)
	case resourceModeNone:
		return a.t(i18n.ResourceModeNone)
	default:
		return status.ResourceMode
	}
}

func (a *App) resourceLimitSummary(status *wavesrv.ControllerStatusData, local bool) string {
	if status == nil {
		return a.t(i18n.ResourceCurrentUnknown)
	}
	if status.ResourceMode == "" {
		if resourceLimitSupported(status, local) {
			return a.t(i18n.ResourceUnlimited)
		}
		return a.t(i18n.ResourceNotEnforced)
	}
	switch classifyResourceMode(status.ResourceMode) {
	case resourceModeSystemd, resourceModeWindows:
		cpu := a.t(i18n.ResourceUnlimited)
		if status.ResourceCPUCores > 0 {
			cpu = a.tf(i18n.ResourceCPULimitFormat, formatResourceNumber(status.ResourceCPUCores))
		}
		memory := a.t(i18n.ResourceUnlimited)
		if status.ResourceMemoryMB > 0 {
			memory = a.tf(i18n.ResourceMemoryLimitFormat, strconv.FormatInt(status.ResourceMemoryMB, 10))
		}
		return cpu + " · " + memory
	case resourceModeUnsupported:
		return a.t(i18n.ResourceNotEnforced)
	default:
		return a.t(i18n.ResourceCurrentUnknown)
	}
}
