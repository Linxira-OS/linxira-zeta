// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	defaultTermCols = 80
	defaultTermRows = 24

	defaultTermScrollback = 2000
	maxTermScrollback     = 50000
)

type termSize struct {
	cols int
	rows int
}

var errTermRPCUnavailable = errors.New("wavesrv connection is not ready")

// ── TSP capabilities and framing ────────────────────────────────────────────

// Host features the native shell advertises so hosted agent renderers can
// hand chrome back to the Terminal: the left rail command and the rule that
// the host owns the header and tab strip.
const (
	hostFeatureRail   = "host-rail"
	hostFeatureChrome = "host-chrome"
)

// nativeTSPFeatures lists the TSP hello features the native host and renderer
// implement. Features the native renderer cannot honor (stylesheets, surface
// font, scroll directives) stay off so guests keep their fallbacks. The
// annotator is only advertised when a real hook is wired.
func nativeTSPFeatures(annotator bool) []string {
	features := []string{
		sdk.TermFeatureBlobs,
		sdk.TermFeatureSettle,
		sdk.TermFeatureAdopt,
		sdk.TermFeatureDock,
		sdk.TermFeatureAside,
		sdk.TermFeatureReduceMotion,
		sdk.TermFeatureFlow,
		tsp.SurfaceInputFeature,
		hostFeatureRail,
		hostFeatureChrome,
	}
	if annotator {
		features = append(features, tsp.AnnotateFeature)
	}
	return features
}

// hostRailCommand applies a guest host query to Terminal chrome. The command
// is a fire-and-forget rail toggle: no verbs, no reply. Unknown commands and
// sides are ignored so older and newer guests stay compatible.
func (a *App) hostRailCommand(command string, fields map[string]any) bool {
	if strings.TrimSpace(command) != "rail.toggle" {
		return false
	}
	if raw, ok := fields["side"]; ok {
		side, ok := raw.(string)
		if !ok || !strings.EqualFold(strings.TrimSpace(side), "left") {
			return false
		}
	}
	open := -1
	if raw, ok := fields["open"]; ok {
		value, ok := raw.(bool)
		if !ok {
			return false
		}
		if value {
			open = 1
		} else {
			open = 0
		}
	}
	a.post(func() {
		switch open {
		case 1:
			a.setLeftRailOpen(true)
		case 0:
			a.setLeftRailOpen(false)
		default:
			a.toggleLeftRail()
		}
	})
	return true
}

// isLocalConnection mirrors the frontend's isSshConnName: an empty connection,
// local, local:* and wsl:// are local PTYs; everything else is remote.
func isLocalConnection(conn string) bool {
	conn = strings.TrimSpace(conn)
	return conn == "" || conn == "local" || strings.HasPrefix(conn, "local:") || strings.HasPrefix(conn, "wsl://")
}

func blockConnectionName(block *wavesrv.Block) string {
	if block == nil || block.Meta == nil {
		return ""
	}
	conn, _ := block.Meta["connection"].(string)
	return strings.TrimSpace(conn)
}

// terminalReplyFramingFor selects the TSP reply framing for a platform and
// block connection: stock ConPTY on local Windows PTYs, APC (OSC 877) for
// Linux/macOS and remote connections.
func terminalReplyFramingFor(goos string, block *wavesrv.Block) tsp.ReplyFraming {
	if goos == "windows" && isLocalConnection(blockConnectionName(block)) {
		return tsp.FramingConPTY
	}
	return tsp.FramingAPC
}

func terminalReplyFraming(block *wavesrv.Block) tsp.ReplyFraming {
	return terminalReplyFramingFor(runtime.GOOS, block)
}

// ── App settings (fullconfig) and terminal block options ────────────────────

// termConfigReply is the subset of wavesrv's getfullconfig reply the terminal
// runtime reads.
type termConfigReply struct {
	Settings    map[string]any            `json:"settings"`
	Connections map[string]map[string]any `json:"connections"`
}

type termBlockResolved struct {
	Scrollback          int
	DisableInlineImages bool
	CopyOnSelect        bool
	Connection          string
}

type appTermConfigState struct {
	mu           sync.Mutex
	loaded       bool
	attemptedRPC *wavesrv.RPC
	lastRPC      *wavesrv.RPC
	lastSnapshot *wavesrv.Snapshot
	lastFetch    time.Time
	refreshing   bool
	settings     map[string]any
	connections  map[string]map[string]any
	blockOptions map[string]termBlockResolved
}

var appTermConfigStates sync.Map // *App -> *appTermConfigState

func (a *App) termConfigState() *appTermConfigState {
	if value, ok := appTermConfigStates.Load(a); ok {
		return value.(*appTermConfigState)
	}
	state := &appTermConfigState{blockOptions: make(map[string]termBlockResolved)}
	actual, _ := appTermConfigStates.LoadOrStore(a, state)
	return actual.(*appTermConfigState)
}

func termNumberValue(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, !math.IsNaN(v) && !math.IsInf(v, 0)
	case float32:
		return float64(v), !math.IsNaN(float64(v)) && !math.IsInf(float64(v), 0)
	case int:
		return float64(v), true
	case int32:
		return float64(v), true
	case int64:
		return float64(v), true
	case uint:
		return float64(v), true
	case uint32:
		return float64(v), true
	case uint64:
		return float64(v), true
	case string:
		text := strings.TrimSpace(v)
		if text == "" {
			return 0, false
		}
		f, err := strconv.ParseFloat(text, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	default:
		return 0, false
	}
}

func termBoolValue(value any) (bool, bool) {
	switch v := value.(type) {
	case bool:
		return v, true
	case string:
		text := strings.TrimSpace(v)
		if text == "" {
			return false, false
		}
		b, err := strconv.ParseBool(text)
		if err != nil {
			return false, false
		}
		return b, true
	default:
		return false, false
	}
}

// resolveTermScrollback applies React's term:scrollback precedence: the global
// setting, then the block meta override, default 2000, clamped to 0..50000.
func resolveTermScrollback(settings map[string]any, block *wavesrv.Block) int {
	scrollback := defaultTermScrollback
	if value, ok := termNumberValue(settings["term:scrollback"]); ok {
		scrollback = int(math.Floor(value))
	}
	if block != nil && block.Meta != nil {
		if value, ok := termNumberValue(block.Meta["term:scrollback"]); ok {
			scrollback = int(math.Floor(value))
		}
	}
	if scrollback < 0 {
		scrollback = 0
	}
	if scrollback > maxTermScrollback {
		scrollback = maxTermScrollback
	}
	return scrollback
}

// resolveTermDisableInlineImages applies React's override precedence: block
// meta, then the connection config, then the global setting.
func resolveTermDisableInlineImages(settings map[string]any, connections map[string]map[string]any, block *wavesrv.Block) bool {
	if block != nil && block.Meta != nil {
		if value, ok := termBoolValue(block.Meta["term:disableinlineimages"]); ok {
			return value
		}
	}
	if conn := blockConnectionName(block); conn != "" && connections != nil {
		if connConfig := connections[conn]; connConfig != nil {
			if value, ok := termBoolValue(connConfig["term:disableinlineimages"]); ok {
				return value
			}
		}
	}
	if value, ok := termBoolValue(settings["term:disableinlineimages"]); ok {
		return value
	}
	return false
}

// resolveTermReduceMotion combines the desktop's reduced-motion preference
// with the window:reducedmotion app setting, matching the React composite.
func resolveTermReduceMotion(settings map[string]any, desktop bool) bool {
	if desktop {
		return true
	}
	if value, ok := termBoolValue(settings["window:reducedmotion"]); ok {
		return value
	}
	return false
}

// resolveTermCopyOnSelect mirrors the React terminal wrapper, which reads the
// global term:copyonselect setting (default false). Pinned MyGo supports
// copy-on-select directly; term:trimtrailingwhitespace has no transform hook
// and is intentionally not applied.
func resolveTermCopyOnSelect(settings map[string]any) bool {
	value, _ := termBoolValue(settings["term:copyonselect"])
	return value
}

// resolveTermShiftEnterNewline mirrors React's getOverrideConfigAtom chain:
// block meta, then connection config, then global setting, default true.
func resolveTermShiftEnterNewline(settings map[string]any, connections map[string]map[string]any, block *wavesrv.Block) bool {
	if block != nil && block.Meta != nil {
		if value, ok := termBoolValue(block.Meta["term:shiftenternewline"]); ok {
			return value
		}
	}
	if conn := blockConnectionName(block); conn != "" && connections != nil {
		if connConfig := connections[conn]; connConfig != nil {
			if value, ok := termBoolValue(connConfig["term:shiftenternewline"]); ok {
				return value
			}
		}
	}
	if value, ok := termBoolValue(settings["term:shiftenternewline"]); ok {
		return value
	}
	return true
}

// resolveTermDurable mirrors backend jobcontroller.IsBlockTermDurable:
// eligible only for terminal shell blocks on remote connections (or blocks
// that already have a job), with block meta → connection → global precedence
// and a remote default of true.
func resolveTermDurable(settings map[string]any, connections map[string]map[string]any, block *wavesrv.Block) (eligible, configured bool) {
	if block == nil || block.Meta == nil {
		return false, false
	}
	view, _ := block.Meta["view"].(string)
	controller, _ := block.Meta["controller"].(string)
	if view != "term" || controller != "shell" {
		return false, false
	}
	if strings.TrimSpace(block.JobID) != "" {
		return true, true
	}
	conn := blockConnectionName(block)
	if isLocalConnection(conn) {
		return false, false
	}
	if value, ok := termBoolValue(block.Meta["term:durable"]); ok {
		return true, value
	}
	if connections != nil && conn != "" {
		if connConfig := connections[conn]; connConfig != nil {
			if value, ok := termBoolValue(connConfig["term:durable"]); ok {
				return true, value
			}
		}
	}
	if value, ok := termBoolValue(settings["term:durable"]); ok {
		return true, value
	}
	return true, true
}

// resolveTermCtrlVPaste mirrors React's shouldHandleCtrlVPaste: macOS never
// maps Ctrl+V to paste; an explicit app:ctrlvpaste setting wins; otherwise
// Windows defaults to paste and other platforms do not.
func resolveTermCtrlVPaste(goos string, settings map[string]any) bool {
	if goos == "darwin" {
		return false
	}
	if value, ok := termBoolValue(settings["app:ctrlvpaste"]); ok {
		return value
	}
	return goos == "windows"
}

// resolveTerminalKeybinds builds the terminal keybindings that mirror the
// React terminal wrapper on top of MyGo's defaults:
//   - Ctrl+Shift+C / Ctrl+Shift+V copy/paste on every platform;
//   - Cmd+C / Cmd+V / Cmd+K on macOS;
//   - Ctrl+V paste on Windows (or when app:ctrlvpaste enables it), with an
//     explicit disable unbinding MyGo's Windows default;
//   - Ctrl+K clear elsewhere, performable so full-screen programs keep it.
func resolveTerminalKeybinds(goos string, settings map[string]any) []term.Keybind {
	binds := []term.Keybind{
		{Mods: ui.Ctrl | ui.Shift, Key: ui.KeyC, Action: term.ActionCopy},
		{Mods: ui.Ctrl | ui.Shift, Key: ui.KeyV, Action: term.ActionPaste},
	}
	if goos == "darwin" {
		binds = append(binds,
			term.Keybind{Mods: ui.Super, Key: ui.KeyC, Action: term.ActionCopy},
			term.Keybind{Mods: ui.Super, Key: ui.KeyV, Action: term.ActionPaste},
			term.Keybind{Mods: ui.Super, Key: ui.KeyK, Action: term.ActionClearScreen, Performable: true},
		)
		return binds
	}
	binds = append(binds, term.Keybind{Mods: ui.Ctrl, Key: ui.KeyK, Action: term.ActionClearScreen, Performable: true})
	if resolveTermCtrlVPaste(goos, settings) {
		binds = append(binds,
			term.Keybind{Mods: ui.Ctrl, Key: ui.KeyV, Action: term.ActionPaste, Performable: true},
		)
		if goos == "windows" {
			binds = append(binds, term.Keybind{Mods: ui.Ctrl, Key: ui.KeyC, Action: term.ActionCopy, Performable: true})
		}
	} else if goos == "windows" {
		// Unbind MyGo's Windows default Ctrl+V paste when app:ctrlvpaste=false.
		binds = append(binds, term.Keybind{Mods: ui.Ctrl, Key: ui.KeyV, Action: term.ActionNone})
	}
	return binds
}

// terminalShiftEnterNewline reports whether a key press is Shift+Enter while
// term:shiftenternewline is enabled.
func terminalShiftEnterNewline(mods ui.Modifiers, key ui.Key, enabled bool) bool {
	return enabled && mods == ui.Shift && key == ui.KeyEnter
}

func resolveTermBlockOptions(settings map[string]any, connections map[string]map[string]any, block *wavesrv.Block) termBlockResolved {
	return termBlockResolved{
		Scrollback:          resolveTermScrollback(settings, block),
		DisableInlineImages: resolveTermDisableInlineImages(settings, connections, block),
		CopyOnSelect:        resolveTermCopyOnSelect(settings),
		Connection:          blockConnectionName(block),
	}
}

func (a *App) termConfigSnapshot() (map[string]any, map[string]map[string]any) {
	state := a.termConfigState()
	state.mu.Lock()
	defer state.mu.Unlock()
	return state.settings, state.connections
}

func (a *App) resolveTermBlock(block *wavesrv.Block) termBlockResolved {
	settings, connections := a.termConfigSnapshot()
	return resolveTermBlockOptions(settings, connections, block)
}

// loadTermConfigSync fetches the app settings before a terminal block is
// created, because MyGo applies scrollback and image limits only at creation.
// The call is cached per RPC connection and bounded so a stalled backend
// cannot block the UI.
func (a *App) loadTermConfigSync(snap *wavesrv.Snapshot) {
	rpc := a.rpcClient()
	if rpc == nil {
		return
	}
	state := a.termConfigState()
	state.mu.Lock()
	if state.loaded && state.lastRPC == rpc {
		if snap != nil {
			state.lastSnapshot = snap
		}
		state.mu.Unlock()
		return
	}
	if state.attemptedRPC == rpc {
		state.mu.Unlock()
		return
	}
	state.attemptedRPC = rpc
	state.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	var reply termConfigReply
	err := rpc.Call(ctx, "getfullconfig", nil, &reply)

	state.mu.Lock()
	state.lastFetch = time.Now()
	if snap != nil {
		state.lastSnapshot = snap
	}
	if err == nil {
		state.loaded = true
		state.lastRPC = rpc
		state.settings = reply.Settings
		state.connections = reply.Connections
	}
	state.mu.Unlock()
}

// refreshTermConfigAsync re-reads the app settings when a fresh workspace
// snapshot arrives (for example after a config event), throttled so streaming
// updates do not hammer the RPC.
func (a *App) refreshTermConfigAsync(snap *wavesrv.Snapshot) {
	rpc := a.rpcClient()
	if rpc == nil {
		return
	}
	state := a.termConfigState()
	state.mu.Lock()
	now := time.Now()
	if state.refreshing || state.lastSnapshot == snap ||
		(!state.lastFetch.IsZero() && now.Sub(state.lastFetch) < 500*time.Millisecond) {
		state.mu.Unlock()
		return
	}
	state.refreshing = true
	state.lastSnapshot = snap
	state.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		var reply termConfigReply
		err := rpc.Call(ctx, "getfullconfig", nil, &reply)
		cancel()
		a.post(func() {
			state.mu.Lock()
			state.refreshing = false
			state.lastFetch = time.Now()
			if err == nil {
				state.loaded = true
				state.lastRPC = rpc
				state.settings = reply.Settings
				state.connections = reply.Connections
			}
			state.mu.Unlock()
			if err == nil {
				a.applyTermConfig()
			}
		})
	}()
}

// currentUI returns the active MyGo UI context, or nil outside a window.
// ui.Current panics outside a window, so direct transport callers and tests
// need a probe that returns nil instead of relying on a nil return.
func currentUI() (ctx *ui.Context) {
	defer func() { _ = recover() }()
	return ui.Current()
}

func desktopReduceMotion() bool {
	c := currentUI()
	if c == nil {
		return false
	}
	return ui.Untrack(func() bool { return c.Preferences().ReduceMotion })
}

func windowHidden() bool {
	c := currentUI()
	if c == nil {
		return false
	}
	return ui.Untrack(func() bool { return c.WindowHidden().Get() })
}

// applyTermConfig updates live hosts (reduce-motion) and asks stale terminal
// blocks to rebuild when creation-time options changed.
func (a *App) applyTermConfig() {
	settings, _ := a.termConfigSnapshot()
	reduce := resolveTermReduceMotion(settings, desktopReduceMotion())
	for _, host := range a.tspHosts {
		if host != nil {
			host.SetReduceMotion(reduce)
		}
	}
	if a.Snapshot != nil && a.hasStaleTermBlockOptions() {
		a.Snapshot.Notify()
	}
}

func (a *App) hasStaleTermBlockOptions() bool {
	snap := a.currentSnapshot()
	if snap == nil {
		return false
	}
	state := a.termConfigState()
	state.mu.Lock()
	defer state.mu.Unlock()
	for id, block := range snap.Blocks {
		if block == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view != "term" {
			continue
		}
		used, ok := state.blockOptions[id]
		if !ok {
			continue
		}
		next := resolveTermBlockOptions(state.settings, state.connections, block)
		if next != used {
			return true
		}
	}
	return false
}

func (a *App) recordTermBlockOptions(blockID string, options termBlockResolved) {
	if blockID == "" {
		return
	}
	state := a.termConfigState()
	state.mu.Lock()
	state.blockOptions[blockID] = options
	state.mu.Unlock()
}

func (a *App) termBlockOptionsStale(blockID string, options termBlockResolved) bool {
	state := a.termConfigState()
	state.mu.Lock()
	defer state.mu.Unlock()
	used, ok := state.blockOptions[blockID]
	return ok && used != options
}

func (a *App) resetTerminalBlock(blockID string) {
	if blockID == "" {
		return
	}
	if b := a.termBlocks[blockID]; b != nil {
		_ = b.Close()
		delete(a.termBlocks, blockID)
	}
	delete(a.termTabs, blockID)
	if host := a.tspHosts[blockID]; host != nil {
		host.Dispose()
		termHostUIs.Delete(host)
		delete(a.tspHosts, blockID)
	}
	delete(a.tspSnaps, blockID)
	a.bumpTSPHostsRev()
	delete(a.termRPCs, blockID)
	delete(a.focusTargets, blockID)
	a.jobStatusMu.Lock()
	delete(a.jobStatuses, blockID)
	delete(a.jobStatusRPC, blockID)
	a.jobStatusMu.Unlock()
	state := a.termConfigState()
	state.mu.Lock()
	delete(state.blockOptions, blockID)
	state.mu.Unlock()
}

// ── Visibility and reduced motion ───────────────────────────────────────────

// layoutExposesBlock reports whether blockID is the active content of a leaf
// of the current (possibly magnified) layout tree.
func layoutExposesBlock(snap *wavesrv.Snapshot, blockID string) bool {
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil || blockID == "" {
		return false
	}
	node := snap.Layout.RootNode
	if snap.Layout.MagnifiedNodeID != "" {
		if target := findLayoutNodeByID(node, snap.Layout.MagnifiedNodeID); target != nil {
			node = target
		}
	}
	var walk func(*wavesrv.LayoutNode) bool
	walk = func(n *wavesrv.LayoutNode) bool {
		if n == nil {
			return false
		}
		if len(n.Children) == 0 {
			leafID := leafBlockID(n)
			if leafID == "" {
				return false
			}
			if block := snap.Blocks[leafID]; block != nil {
				if view, _ := block.Meta["view"].(string); view == "pane" {
					return wavesrv.ActiveBlockInPane(block) == blockID
				}
			}
			return leafID == blockID
		}
		for _, child := range n.Children {
			if walk(child) {
				return true
			}
		}
		return false
	}
	return walk(node)
}

func (a *App) terminalHostStateFor(snap *wavesrv.Snapshot, blockID string) (visible, reduce bool) {
	settings, _ := a.termConfigSnapshot()
	visible = !windowHidden() && layoutExposesBlock(snap, blockID)
	reduce = resolveTermReduceMotion(settings, desktopReduceMotion())
	return visible, reduce
}

// syncTerminalVisibility propagates the current tab/pane visibility and
// reduced-motion state to every live TSP host.
func (a *App) syncTerminalVisibility(snap *wavesrv.Snapshot) {
	hidden := windowHidden()
	settings, _ := a.termConfigSnapshot()
	reduce := resolveTermReduceMotion(settings, desktopReduceMotion())
	for id, host := range a.tspHosts {
		if host == nil {
			continue
		}
		host.SetVisible(!hidden && layoutExposesBlock(snap, id))
		host.SetReduceMotion(reduce)
	}
}

type terminalHostWatchState struct {
	Visible bool
	Reduce  bool
}

// watchTerminalHost follows window visibility, layout/tab changes and the
// desktop reduced-motion preference while the terminal block stays mounted.
func (a *App) watchTerminalHost(blockID string, host *tsp.Host) {
	c := currentUI()
	if c == nil || host == nil {
		return
	}
	ui.Watch(func() terminalHostWatchState {
		snap := a.Snapshot.Get()
		hidden := c.WindowHidden().Get()
		prefs := c.Preferences()
		settings, _ := a.termConfigSnapshot()
		return terminalHostWatchState{
			Visible: !hidden && layoutExposesBlock(snap, blockID),
			Reduce:  resolveTermReduceMotion(settings, prefs.ReduceMotion),
		}
	}, func(state terminalHostWatchState, _ terminalHostWatchState) {
		host.SetVisible(state.Visible)
		host.SetReduceMotion(state.Reduce)
	})
	ui.OnCleanup(func() {
		if a.Snapshot != nil && !layoutExposesBlock(a.Snapshot.Peek(), blockID) {
			host.SetVisible(false)
		}
	})
}

// ── Per-host native UI state ────────────────────────────────────────────────

type imageViewerState struct {
	open   *ui.Signal[bool]
	index  *ui.Signal[int]
	images []*tsp.Node
	host   *tsp.Host
}

type termHostUIState struct {
	exitText          *ui.Signal[string]
	viewer            *imageViewerState
	renderer          *tsp.Renderer
	rendererSurfaceID string
	rendererRev       int
}

var termHostUIs sync.Map // *tsp.Host -> *termHostUIState

func termHostUIFor(host *tsp.Host) *termHostUIState {
	if host == nil {
		return nil
	}
	if value, ok := termHostUIs.Load(host); ok {
		return value.(*termHostUIState)
	}
	state := &termHostUIState{
		exitText:    ui.NewSignal(""),
		rendererRev: -1,
		viewer: &imageViewerState{
			open:  ui.NewSignal(false),
			index: ui.NewSignal(0),
			host:  host,
		},
	}
	actual, _ := termHostUIs.LoadOrStore(host, state)
	return actual.(*termHostUIState)
}

func terminalExitMessage(code int) string {
	if code == 0 {
		return "Terminal disconnected"
	}
	return fmt.Sprintf("Terminal exited with code %d", code)
}

func (a *App) onTerminalExit(host *tsp.Host, code int) {
	if host == nil {
		return
	}
	state := termHostUIFor(host)
	message := terminalExitMessage(code)
	a.post(func() { state.exitText.Set(message) })
}

// renderTerminalExitStatus shows a status row when the connected PTY ends or
// disconnects instead of leaving a silently frozen terminal.
func (a *App) renderTerminalExitStatus(host *tsp.Host) {
	if host == nil {
		return
	}
	state := termHostUIFor(host)
	ui.Dynamic(func() {
		message := state.exitText.Get()
		if message == "" {
			return
		}
		ui.Row().Style(
			s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM), s.NoShrink(true),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.Background(s.Palette.Surface),
			s.BorderWidth(theme.Hairline, 0, 0, 0), s.BorderColor(s.Palette.Border),
		).Children(func() {
			ui.Text(message).Style(muted, s.FontSize(theme.FontSM), s.Grow(1), s.SingleLine(true))
		})
	})
}

// ── Wavesrv terminal transport ──────────────────────────────────────────────

// appTermRPC resolves the active wavesrv RPC per call so a terminal block
// created before wavesrv connects, or one that survives a reconnect, routes
// input, resize and TSP replies through the current connection instead of a
// nil or closed one captured at view construction.
type appTermRPC struct {
	app *App
}

func (r appTermRPC) ControllerInput(ctx context.Context, blockID string, input []byte) error {
	rpc := r.app.rpcClient()
	if rpc == nil {
		return errTermRPCUnavailable
	}
	return rpc.ControllerInput(ctx, blockID, input)
}

func (r appTermRPC) ControllerInputRaw(ctx context.Context, blockID string, extra map[string]any) error {
	rpc := r.app.rpcClient()
	if rpc == nil {
		return errTermRPCUnavailable
	}
	return rpc.ControllerInputRaw(ctx, blockID, extra)
}

func (a *App) termSize(blockID string) (int, int) {
	a.termSizeMu.Lock()
	size, ok := a.termSizes[blockID]
	a.termSizeMu.Unlock()
	if ok && size.cols > 0 && size.rows > 0 {
		return size.cols, size.rows
	}
	return defaultTermCols, defaultTermRows
}

func (a *App) rememberTermSize(blockID string, cols, rows int) {
	if blockID == "" || cols <= 0 || rows <= 0 {
		return
	}
	a.termSizeMu.Lock()
	a.termSizes[blockID] = termSize{cols: cols, rows: rows}
	a.termSizeMu.Unlock()
}

// maybeResyncTerminal asks wavesrv to attach the block controller once per
// RPC connection. A reconnect or a late RPC attach therefore resyncs on the
// next render with the last known terminal grid size.
func (a *App) maybeResyncTerminal(blockID, tabID string) {
	rpc := a.rpcClient()
	if rpc == nil || blockID == "" || tabID == "" {
		return
	}
	if a.termRPCs[blockID] == rpc {
		return
	}
	a.termRPCs[blockID] = rpc
	cols, rows := a.termSize(blockID)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = rpc.ResyncTerminal(ctx, tabID, blockID, cols, rows)
	}()
}

// registerTerminalPruneWatch releases a terminal's transport when its block
// leaves the active workspace or its tab closes. A closed pane tab or deleted
// block otherwise keeps the Conn poll goroutine and its open `/wave/file`
// response alive forever. A block in another open tab is left alone: the
// snapshot describes only the active tab, so absence there does not mean the
// block is gone.
func (a *App) registerTerminalPruneWatch() {
	if a == nil || a.termPruneWatch {
		return
	}
	a.termPruneWatch = true
	ui.Watch(func() string {
		snap := a.Snapshot.Get()
		if snap == nil {
			return ""
		}
		keys := make([]string, 0, len(snap.Blocks)+len(a.Tabs.Get())+1)
		keys = append(keys, "tab:"+snap.TabID)
		for _, tab := range a.Tabs.Get() {
			keys = append(keys, "livetab:"+tab.ID)
		}
		for blockID := range snap.Blocks {
			keys = append(keys, "block:"+blockID)
		}
		sort.Strings(keys)
		return strings.Join(keys, "\x00")
	}, func(current, previous string) {
		if current == previous {
			return
		}
		snap := a.Snapshot.Peek()
		if snap == nil {
			return
		}
		liveTabs := make(map[string]bool, len(a.Tabs.Peek()))
		for _, tab := range a.Tabs.Peek() {
			liveTabs[tab.ID] = true
		}
		for blockID, tabID := range a.termTabs {
			if tabID == snap.TabID {
				if snap.Blocks[blockID] == nil {
					a.resetTerminalBlock(blockID)
				}
				continue
			}
			// A transport for a tab that no longer exists can never be
			// rendered again; release it instead of polling for the app's
			// whole lifetime over a closed tab.
			if len(liveTabs) > 0 && !liveTabs[tabID] {
				a.resetTerminalBlock(blockID)
			}
		}
	})
}

// resetTerminalTransport drops the live stream and TSP host after a controller
// restart or a durability/connection change. The next render attaches a fresh
// Conn at offset 0 and a new host, so no offset or surface from the ended
// session survives into the new one.
func (a *App) resetTerminalTransport(blockID string) {
	a.post(func() {
		a.resetTerminalBlock(blockID)
		if a.termRev != nil {
			a.termRev.Set(a.termRev.Peek() + 1)
		}
	})
}

// newTerminalTransport builds the native TSP host and wavesrv PTY connection
// for a block with RPC routing that follows the active connection. It is
// independent of the MyGo terminal plugin so connection and reconnect
// behavior stays testable without the native VT library.
func (a *App) newTerminalTransport(block *wavesrv.Block, dark bool) (*tsp.Host, *ui.Signal[tsp.HostSnapshot], *term.Conn, error) {
	snap := a.currentSnapshot()
	a.loadTermConfigSync(snap)
	settings, _ := a.termConfigSnapshot()
	reduceMotion := resolveTermReduceMotion(settings, desktopReduceMotion())
	visible := true
	if snap != nil {
		visible = !windowHidden() && layoutExposesBlock(snap, block.OID)
	}

	var sig *ui.Signal[tsp.HostSnapshot]
	rpc := appTermRPC{app: a}
	host := tsp.NewHost(tsp.HostOptions{
		Send: func(data string) {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_ = rpc.ControllerInput(ctx, block.OID, []byte(data))
		},
		Cols: func() int {
			cols, _ := a.termSize(block.OID)
			return cols
		},
		Dark:         dark,
		ReduceMotion: reduceMotion,
		Visible:      &visible,
		Features:     nativeTSPFeatures(false),
		ReplyFraming: terminalReplyFraming(block),
		OnHostQuery:  a.hostRailCommand,
		OnSnapshot: func(snapshot tsp.HostSnapshot) {
			a.post(func() {
				if sig != nil {
					sig.Set(snapshot)
				}
			})
		},
	})
	sig = ui.NewSignalFunc(host.Snapshot(), hostSnapshotEqual)
	a.tspHosts[block.OID] = host
	a.tspSnaps[block.OID] = sig
	a.bumpTSPHostsRev()

	localConn := isLocalConnection(blockConnectionName(block))
	conn, err := term.NewConn(term.ConnConfig{
		HTTPClient: a.Client.HTTPClient(),
		FileURL:    a.Client.TermFileURL(block.OID),
		Header:     a.termHTTPHeader(),
		BlockID:    block.OID,
		RPC:        rpc,
		Filter: func(raw []byte) []byte {
			vt, _ := host.Accept(raw)
			return vt
		},
		OnCellSize: func(cols, rows, cellW, cellH int) {
			// A font change keeps the grid but changes the cells; report it
			// even when OnResize does not fire.
			host.Resize(cols, tsp.CellSize{W: float64(cellW), H: float64(cellH)})
		},
		OnCwd: func(cwd string) {
			local := localConn
			if snap := a.currentSnapshot(); snap != nil {
				if current := snap.Blocks[block.OID]; current != nil {
					local = isLocalConnection(blockConnectionName(current))
				}
			}
			a.onTerminalCwd(block.OID, cwd, local)
		},
		OnNotification: func(n term.Notification) {
			a.post(func() { a.showTerminalNotification(block, n) })
		},
		Context: context.Background(),
	})
	if err != nil {
		return host, sig, nil, err
	}
	return host, sig, conn, nil
}

func (a *App) ensureTerminal(snap *wavesrv.Snapshot, block *wavesrv.Block) (*term.Block, *tsp.Host, *ui.Signal[tsp.HostSnapshot], error) {
	a.loadTermConfigSync(snap)
	resolved := a.resolveTermBlock(block)
	if b := a.termBlocks[block.OID]; b != nil {
		if a.termBlockOptionsStale(block.OID, resolved) {
			a.resetTerminalBlock(block.OID)
		} else {
			a.termTabs[block.OID] = snap.TabID
			a.maybeResyncTerminal(block.OID, snap.TabID)
			return b, a.tspHosts[block.OID], a.tspSnaps[block.OID], nil
		}
	}
	titleSig := a.blockTitle(block.OID, blockTitleText(snap, block.OID))
	dark := true
	if c := currentUI(); c != nil {
		dark = c.Theme().Dark
	}
	host, sig, conn, err := a.newTerminalTransport(block, dark)
	if err != nil {
		return nil, host, sig, err
	}
	if visible, reduce := a.terminalHostStateFor(snap, block.OID); true {
		host.SetVisible(visible)
		host.SetReduceMotion(reduce)
	}
	termHostUIFor(host)
	settings, _ := a.termConfigSnapshot()
	keybinds := resolveTerminalKeybinds(runtime.GOOS, settings)
	var tb *term.Block
	tb, err = term.NewBlock(term.BlockOptions{
		Conn:                conn,
		Scrollback:          resolved.Scrollback,
		DisableInlineImages: resolved.DisableInlineImages,
		CopyOnSelect:        resolved.CopyOnSelect,
		Keybinds:            keybinds,
		NoExitMessage:       true,
		OnKey: func(mods ui.Modifiers, key ui.Key) bool {
			current := block
			if snap := a.currentSnapshot(); snap != nil && snap.Blocks[block.OID] != nil {
				current = snap.Blocks[block.OID]
			}
			return a.handleTerminalKey(current, tb, mods, key)
		},
		OnTitle: func(title string) {
			if strings.TrimSpace(title) != "" {
				a.post(func() { titleSig.Set(title) })
			}
		},
		OnExit: func(code int) {
			a.onTerminalExit(host, code)
		},
		OnResize: func(cols, rows int) {
			// MyGo calls this after every view update, not only on a size
			// change, and its Conn already carries each real resize to
			// wavesrv. Recording the grid and telling the TSP surface is all
			// this may do: a second termsize RPC per keypress would make the
			// shell redraw its prompt on a new line.
			if current := a.termBlocks[block.OID]; current != nil && current.Conn() != conn {
				return // a replaced terminal's view still reports its last grid
			}
			a.rememberTermSize(block.OID, cols, rows)
			// Forward the view's real cell size: TSP resolves `ch`
			// extents and figure rasters through it, and the guest
			// gets it in hello/resize. Before this the surface assumed
			// 8×16 even when the font made cells 9×18.
			var cell []tsp.CellSize
			if w, h := conn.CellSize(); w > 0 && h > 0 {
				cell = append(cell, tsp.CellSize{W: float64(w), H: float64(h)})
			}
			host.Resize(cols, cell...)
		},
	})
	if err != nil {
		_ = conn.Close()
		return nil, host, sig, err
	}
	a.termBlocks[block.OID] = tb
	a.termTabs[block.OID] = snap.TabID
	a.recordTermBlockOptions(block.OID, resolved)
	a.syncTerminalVisibility(snap)
	a.maybeResyncTerminal(block.OID, snap.TabID)
	return tb, host, sig, nil
}

// terminalNotifyDedupeWindow is how long a repeated notification keeps quiet.
// Shells that report the same thing on every prompt (a working directory, a
// reused title) must not turn that into a balloon per command line.
const terminalNotifyDedupeWindow = 2 * time.Second

// terminalNotifyGate collapses a notification whose title and body repeat
// within terminalNotifyDedupeWindow. It is owned by the main thread, like the
// rest of the terminal notification path.
type terminalNotifyGate struct {
	title string
	body  string
	at    time.Time
}

// allow records the notification and reports whether it should be shown.
func (g *terminalNotifyGate) allow(title, body string, now time.Time) bool {
	if title == g.title && body == g.body && now.Sub(g.at) < terminalNotifyDedupeWindow {
		return false
	}
	g.title, g.body, g.at = title, body, now
	return true
}

// resolveTerminalNotification normalizes a terminal notification and decides
// whether it is worth showing. An explicit ID keeps its identity, so the
// platform replaces the notification it already shows instead of stacking a
// new one; notifications without an ID are the ones a shell repeats, so a
// repeat of the previous title and body is dropped.
func (a *App) resolveTerminalNotification(n term.Notification) (id, title, body string, show bool) {
	title = strings.TrimSpace(n.Title)
	body = strings.TrimSpace(n.Body)
	if title == "" {
		title = "Zetacode"
	}
	id = strings.TrimSpace(n.ID)
	if id == "" {
		if !a.notifyGate.allow(title, body, time.Now()) {
			return "", "", "", false
		}
		id = fmt.Sprintf("notice-%d", time.Now().UnixNano())
	}
	return id, title, body, true
}

func (a *App) showTerminalNotification(block *wavesrv.Block, n term.Notification) {
	if block == nil || !mygo.NotificationsSupported() {
		return
	}
	settings, _ := a.termConfigSnapshot()
	if !boolSettingString(settings["term:desktopnotifications"], true) {
		return
	}
	id, title, body, show := a.resolveTerminalNotification(n)
	if !show {
		return
	}
	err := mygo.NewNotification(mygo.NotificationOptions{
		ID:     "zeta-terminal:" + block.OID + ":" + id,
		Title:  title,
		Body:   body,
		Group:  "zeta-terminal:" + block.OID,
		Silent: strings.EqualFold(n.Sound, "silent"),
		Level:  mygo.NotificationActive,
	}).Show()
	if err != nil && !errors.Is(err, mygo.ErrNotificationsDenied) {
		log.Printf("terminal notification: %v", err)
	}
}

var (
	// terminalViewportStyle is the one flexible row of a terminal block: the
	// terminal view or the TSP surface fills it and nothing may grow it.
	terminalViewportStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Overflow(s.Clip),
	)
	// terminalViewSlotStyle holds the native VT view exactly in the viewport.
	terminalViewSlotStyle = s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Overflow(s.Clip),
	)
)

func (a *App) renderTerminalBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	a.refreshTermConfigAsync(snap)
	a.ensureBlockJobStatus(block)
	a.syncFollowCwdPreviews(snap)
	tb, host, sig, err := a.ensureTerminal(snap, block)
	if err != nil {
		ui.Column().Style(blockStyle).Children(func() {
			a.renderTerminalStatusBar(block, nil)
			ui.Column().Style(blockContentStyle, s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM)).Children(func() {
				ui.Text("Native terminal unavailable").Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
				ui.Text(err.Error()).Style(muted, s.FontSize(theme.FontSM)).Selectable()
			})
		})
		a.renderConnectionDialog(block.OID)
		return
	}
	a.watchTerminalHost(block.OID, host)
	a.syncTerminalVisibility(snap)
	active := func() bool {
		snapshot := sig.Get()
		return snapshot.Active && activeTSPSurface(snapshot) != nil
	}
	ui.Column().Style(blockContentStyle, s.Align(s.Stretch), s.Overflow(s.Clip)).Children(func() {
		a.renderTerminalStatusBar(block, tb)
		// The terminal viewport takes exactly the room the fixed chrome
		// (status bar, exit row) leaves, so the VT grid never grows past the
		// visible pane and the view cannot scroll on each key.
		ui.Column().Style(terminalViewportStyle).Children(func() {
			ui.Show(active, func() {
				a.renderTSPHost(block.OID, host, sig)
			}, func() {
				ui.Column().Style(terminalViewSlotStyle).Children(func() {
					view := tb.View().Style(s.Width(s.Fill), s.Height(s.Fill))
					if a.focusTargets != nil {
						a.focusTargets[block.OID] = view
					}
				})
			})
		})
		a.renderTerminalExitStatus(host)
	})
	a.renderConnectionDialog(block.OID)
}

// handleTerminalKey runs before MyGo's terminal keybinds and encoding. It
// mirrors React's terminal key handler for shell-level chords and focus keys
// that a focused native terminal would otherwise send to the program.
func (a *App) handleTerminalKey(block *wavesrv.Block, tb *term.Block, mods ui.Modifiers, key ui.Key) bool {
	if a.chordMode != nil && a.chordMode.Peek() == chordSplit {
		return a.handleChordKey(mods, key)
	}
	if mods == ui.Cmd && key == ui.KeyI {
		a.refocusFocusedBlock()
		return true
	}
	if mods == ui.Cmd && key == ui.KeyG {
		if block != nil && block.OID != "" {
			a.openConnectionDialog(block.OID)
		} else {
			a.openConnectionSelector()
		}
		return true
	}
	if mods == ui.Ctrl|ui.Shift && key == ui.KeyS {
		a.beginSplitChord()
		return true
	}
	if mods == ui.Ctrl|ui.Shift && !a.disableCtrlShiftArrows() {
		if dir := ctrlShiftFocusDirection(key); dir != "" {
			a.focusDirection(dir)
			return true
		}
	}
	if mods == ui.Shift && key == ui.KeyEnter {
		settings, connections := a.termConfigSnapshot()
		if terminalShiftEnterNewline(mods, key, resolveTermShiftEnterNewline(settings, connections, block)) {
			if tb != nil {
				tb.Send([]byte("\n"))
			}
			return true
		}
	}
	return false
}

func ctrlShiftFocusDirection(key ui.Key) string {
	switch key {
	case ui.KeyLeft, ui.KeyH:
		return paneDirectionLeft
	case ui.KeyRight, ui.KeyL:
		return paneDirectionRight
	case ui.KeyUp, ui.KeyK:
		return paneDirectionUp
	case ui.KeyDown, ui.KeyJ:
		return paneDirectionDown
	default:
		return ""
	}
}

func (a *App) terminalMenuSignal(blockID string) *ui.Signal[bool] {
	if a.blockMenus == nil {
		a.blockMenus = make(map[string]*ui.Signal[bool])
	}
	sig := a.blockMenus[blockID]
	if sig == nil {
		sig = ui.NewSignal(false)
		a.blockMenus[blockID] = sig
	}
	return sig
}

func (a *App) connectionDialogSignal(blockID string) *ui.Signal[bool] {
	if a.connectionDialogs == nil {
		a.connectionDialogs = make(map[string]*ui.Signal[bool])
	}
	sig := a.connectionDialogs[blockID]
	if sig == nil {
		sig = ui.NewSignal(false)
		a.connectionDialogs[blockID] = sig
	}
	return sig
}

func (a *App) terminalConnectionLabel(conn string) string {
	conn = strings.TrimSpace(conn)
	if conn == "" || conn == "local" {
		return a.t(i18n.TerminalConnectionLocal)
	}
	return conn
}

func terminalStatusLabel(locale string, settings map[string]any, connections map[string]map[string]any, block *wavesrv.Block, status *wavesrv.BlockJobStatusData) (string, theme.Tone) {
	if status != nil && strings.TrimSpace(status.JobID) != "" {
		switch strings.ToLower(strings.TrimSpace(status.Status)) {
		case "connected":
			return i18n.T(locale, i18n.TerminalDurableAttached), theme.ToneSuccess
		case "disconnected":
			return i18n.T(locale, i18n.TerminalDurableDetached), theme.ToneWarning
		case "init":
			return i18n.T(locale, i18n.TerminalDurableStarting), theme.ToneMuted
		case "done":
			tone := theme.ToneMuted
			if strings.TrimSpace(status.StartupError) != "" {
				tone = theme.ToneError
			}
			return i18n.T(locale, i18n.TerminalDurableEnded), tone
		default:
			if statusText := strings.TrimSpace(status.Status); statusText != "" {
				return i18n.Tf(locale, i18n.TerminalJobStatusFormat, statusText), theme.ToneMuted
			}
		}
	}
	eligible, configured := resolveTermDurable(settings, connections, block)
	if !eligible || !configured {
		return i18n.T(locale, i18n.TerminalStandardSession), theme.ToneMuted
	}
	return i18n.T(locale, i18n.TerminalDurableAwaiting), theme.ToneMuted
}

// renderTerminalStatusBar shows connection, durable/job and actions chrome
// above the terminal view. It is rendered even when the native VT view is
// unavailable so connection and restart actions stay reachable.
func (a *App) renderTerminalStatusBar(block *wavesrv.Block, tb *term.Block) {
	if block == nil {
		return
	}
	blockID := block.OID
	menuSig := a.terminalMenuSignal(blockID)
	row := ui.Row().Style(
		s.Width(s.Fill), s.Height(theme.PaneBarHeight), s.Padding(0, theme.SpaceSM),
		s.NoShrink(true),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	).ContextMenu(a.terminalActionsMenu(blockID, tb))
	row.Children(func() {
		ui.Button(a.terminalConnectionLabel(blockConnectionName(block))).
			Style(
				s.Height(theme.ControlXS), s.Padding(0, theme.SpaceXS),
				s.FontSize(theme.FontXS), s.Radius(theme.RadiusSM),
			).
			Tooltip(a.t(i18n.TerminalConnection)).
			OnClick(func() {
				a.openConnectionDialog(blockID)
			})
		ui.Dynamic(func() {
			_ = a.jobStatusRev.Get()
			settings, connections := a.termConfigSnapshot()
			status := a.blockJobStatus(blockID)
			label, tone := terminalStatusLabel(a.currentLocale(), settings, connections, block, status)
			if label == "" {
				return
			}
			ui.Row().Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
			).Children(func() {
				widgets.StatusDot(tone)
				ui.Text(label).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			})
		})
		ui.Box().Style(s.Grow(1))
		ui.PopoverMenuButton("⋯", a.terminalActionsMenu(blockID, tb), ui.PopoverMenuButtonOptions{Open: menuSig}).
			Label(a.t(i18n.TerminalActions)).
			Tooltip(a.t(i18n.TerminalActions))
		widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() { a.closeBlockByID(blockID) })
	})
}

func (a *App) terminalActionsMenu(blockID string, tb *term.Block) func(m *ui.Menu) {
	return func(m *ui.Menu) {
		widgets.StyleMenu(m)
		snap := a.currentSnapshot()
		var block *wavesrv.Block
		if snap != nil {
			block = snap.Blocks[blockID]
		}
		if block == nil {
			return
		}
		m.Item(a.t(i18n.TerminalConnectionSwitch)).
			Icon(widgets.MenuIconFor(widgets.Icons.Link)).
			Shortcut(ui.Cmd, ui.KeyG).
			OnClick(func() { a.openConnectionDialog(blockID) })
		m.Item(a.t(i18n.MenuPaste)).Disabled(tb == nil).
			Icon(widgets.MenuIconFor(widgets.Icons.Copy)).
			Shortcut(terminalPasteMods(), ui.KeyV).
			OnClick(func() { a.pasteIntoTerminal(tb) })
		m.Item(a.t(i18n.TerminalClear)).Disabled(tb == nil).
			Icon(widgets.MenuIconFor(widgets.Icons.Clear)).
			Shortcut(ui.Cmd, ui.KeyK).
			OnClick(func() {
				if tb != nil {
					tb.Clear()
				}
			})
		m.Item(a.t(i18n.TerminalRestart)).
			Icon(widgets.MenuIconFor(widgets.Icons.Reload)).
			OnClick(func() { a.restartTerminalBlock(blockID) })
		m.Item(a.t(i18n.SessionSelectorTitle)).
			Icon(widgets.MenuIconFor(widgets.Icons.History)).
			OnClick(a.openSessionSelector)
		settings, connections := a.termConfigSnapshot()
		if eligible, configured := resolveTermDurable(settings, connections, block); eligible {
			m.Separator()
			if configured {
				m.Item(a.t(i18n.TerminalRestartStandard)).
					Icon(widgets.MenuIconFor(widgets.Icons.Terminal)).
					OnClick(func() { a.setBlockDurable(blockID, false) })
			} else {
				m.Item(a.t(i18n.TerminalRestartDurable)).
					Icon(widgets.MenuIconFor(widgets.Icons.Clock)).
					OnClick(func() { a.setBlockDurable(blockID, true) })
			}
		}
		// Guest pages appear only while the host has a live surface to show;
		// choosing one focuses the open page instead of opening a second.
		if choices := a.tspPageChoices(blockID); len(choices) > 0 {
			m.Separator()
			for _, choice := range choices {
				choice := choice
				title := a.surfaceTitleFor(choice.Surface)
				item := m.Item(title).Icon(widgets.MenuIconFor(widgets.Icons.File))
				if choice.BlockID != "" {
					item.Checked(true).Subtitle(a.t(i18n.TspPageFocus))
				} else {
					item.Subtitle(a.t(i18n.TspPageOpen))
				}
				item.OnClick(func() { a.openTSPPage(blockID, choice.Surface) })
			}
		}
		m.Separator()
		m.Item(a.t(i18n.CommonClose)).
			Icon(widgets.MenuIconFor(widgets.Icons.Close)).
			Shortcut(ui.Cmd, ui.KeyW).
			OnClick(func() { a.closeBlockByID(blockID) })
	}
}

// terminalPasteMods matches the terminal wrapper: Cmd+V on macOS and
// Ctrl+Shift+V elsewhere (Ctrl+V is Windows-only optional paste).
func terminalPasteMods() ui.Modifiers {
	if runtime.GOOS == "darwin" {
		return ui.Cmd
	}
	return ui.Ctrl | ui.Shift
}

func (a *App) pasteIntoTerminal(tb *term.Block) {
	if tb == nil {
		return
	}
	c := currentUI()
	if c == nil {
		return
	}
	if text := c.Clipboard().Text(); text != "" {
		tb.Paste(text)
	}
}

type connectionChoice struct {
	Value string
	Label string
}

func (a *App) connectionChoices() []connectionChoice {
	_, connections := a.termConfigSnapshot()
	choices := []connectionChoice{{Value: "", Label: a.t(i18n.TerminalConnectionLocal)}}
	names := make([]string, 0, len(connections))
	for name, cfg := range connections {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" {
			continue
		}
		if hidden, _ := termBoolValue(cfg["display:hidden"]); hidden {
			continue
		}
		names = append(names, name)
	}
	sort.Slice(names, func(i, j int) bool {
		oi, _ := termNumberValue(connections[names[i]]["display:order"])
		oj, _ := termNumberValue(connections[names[j]]["display:order"])
		if oi != oj {
			return oi < oj
		}
		return names[i] < names[j]
	})
	for _, name := range names {
		choices = append(choices, connectionChoice{Value: name, Label: name})
	}
	return choices
}

func (a *App) openConnectionSelector() {
	snap := a.currentSnapshot()
	if snap == nil {
		return
	}
	blockID := focusedActiveBlockID(snap, a.focusedNode.Peek())
	block := snap.Blocks[blockID]
	if block == nil {
		return
	}
	if view, _ := block.Meta["view"].(string); view != "term" {
		return
	}
	a.openConnectionDialog(blockID)
}

func (a *App) openConnectionDialog(blockID string) {
	blockID = strings.TrimSpace(blockID)
	if blockID == "" {
		return
	}
	a.connectionDialogSignal(blockID).Set(true)
}

func (a *App) renderConnectionDialog(blockID string) {
	if blockID == "" {
		return
	}
	sig := a.connectionDialogSignal(blockID)
	ui.Dialog(sig, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(460)), s.MaxHeight(s.Px(520)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.TerminalConnection))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.TerminalConnection)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { sig.Set(false) })
		})
		ui.ScrollView().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
			ui.Dynamic(func() {
				current := ""
				if snap := a.currentSnapshot(); snap != nil && snap.Blocks[blockID] != nil {
					current = blockConnectionName(snap.Blocks[blockID])
				}
				ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
					for _, choice := range a.connectionChoices() {
						choice := choice
						ui.Row().Style(
							s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
						).Children(func() {
							ui.Button(choice.Label).OnClick(func() {
								sig.Set(false)
								a.setBlockConnection(blockID, choice.Value)
							})
							if choice.Value == current {
								ui.Text("✓").Style(s.FontSize(theme.FontSM), s.TextColor(s.Palette.Accent))
							}
						})
					}
				})
			})
		})
	})
}

func (a *App) setBlockConnection(blockID, conn string) {
	blockID = strings.TrimSpace(blockID)
	conn = strings.TrimSpace(conn)
	if blockID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errTermRPCUnavailable
		}
		meta := map[string]any{"connection": nil}
		if conn != "" {
			meta["connection"] = conn
		}
		if err := rpc.SetMeta(ctx, "block:"+blockID, meta); err != nil {
			return err
		}
		snap := a.currentSnapshot()
		if snap == nil || snap.TabID == "" {
			return errors.New("workspace tab is not ready")
		}
		cols, rows := a.termSize(blockID)
		if err := rpc.RestartTerminal(ctx, snap.TabID, blockID, cols, rows); err != nil {
			return err
		}
		a.resetTerminalTransport(blockID)
		return nil
	})
}

func (a *App) setBlockDurable(blockID string, durable bool) {
	blockID = strings.TrimSpace(blockID)
	if blockID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errTermRPCUnavailable
		}
		if err := rpc.SetMeta(ctx, "block:"+blockID, map[string]any{"term:durable": durable}); err != nil {
			return err
		}
		snap := a.currentSnapshot()
		if snap == nil || snap.TabID == "" {
			return errors.New("workspace tab is not ready")
		}
		cols, rows := a.termSize(blockID)
		if err := rpc.RestartTerminal(ctx, snap.TabID, blockID, cols, rows); err != nil {
			return err
		}
		a.resetTerminalTransport(blockID)
		return nil
	})
}

func (a *App) restartTerminalBlock(blockID string) {
	blockID = strings.TrimSpace(blockID)
	if blockID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		rpc := a.rpcClient()
		if rpc == nil {
			return errTermRPCUnavailable
		}
		snap := a.currentSnapshot()
		if snap == nil || snap.TabID == "" {
			return errors.New("workspace tab is not ready")
		}
		cols, rows := a.termSize(blockID)
		if err := rpc.RestartTerminal(ctx, snap.TabID, blockID, cols, rows); err != nil {
			return err
		}
		a.resetTerminalTransport(blockID)
		return nil
	})
}

func activeTSPSurface(snapshot tsp.HostSnapshot) *tsp.Surface {
	if !snapshot.Active || len(snapshot.Surfaces) == 0 {
		return nil
	}
	for i := range snapshot.Surfaces {
		surface := &snapshot.Surfaces[i]
		if surface.ID == snapshot.ActiveSurfaceID && !surface.Kept && snapshot.Detached[surface.ID] == "" {
			return surface
		}
	}
	for i := range snapshot.Surfaces {
		surface := &snapshot.Surfaces[i]
		if !surface.Kept && snapshot.Detached[surface.ID] == "" {
			return surface
		}
	}
	return nil
}

func hostSnapshotEqual(a, b tsp.HostSnapshot) bool {
	return a.Revision == b.Revision && a.Active == b.Active && a.Fallback == b.Fallback && a.HelloSeen == b.HelloSeen && a.ActiveSurfaceID == b.ActiveSurfaceID
}
