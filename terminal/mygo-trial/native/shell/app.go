// SPDX-License-Identifier: Apache-2.0

// Package shell is Zeta Terminal's native MyGo workspace UI. It owns the
// workspace sidebar, tab bar, pane layout tree and native block rendering.
package shell

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/browser"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// TabEntry is a lightweight tab row model for the native tab bar.
type TabEntry struct {
	ID   string
	Name string
}

// WorkspaceEntry is a lightweight workspace row model.
type WorkspaceEntry struct {
	ID     string
	Name   string
	Active bool
}

// App owns the native Terminal window state.
type App struct {
	Client      *wavesrv.Client
	Win         *mygo.Window
	StorageDir  string
	HomeDir     string
	CDPEndpoint string

	Snapshot   *ui.Signal[*wavesrv.Snapshot]
	Tabs       *ui.Signal[[]TabEntry]
	Workspaces *ui.Signal[[]WorkspaceEntry]
	Error      *ui.Signal[string]
	Status     *ui.Signal[string]

	mu         sync.Mutex
	ctx        *ui.Context
	initial    *wavesrv.InitialView
	rpc        *wavesrv.RPC
	refreshing bool
	dirty      bool
	started    bool
	closed     bool
	readyOnce  sync.Once
	readyCh    chan struct{}
	cancel     context.CancelFunc

	// Main-thread owned block state, created lazily during view building.
	termBlocks            map[string]*term.Block
	termSizes             map[string]termSize
	termRPCs              map[string]*wavesrv.RPC
	tspHosts              map[string]*tsp.Host
	tspSnaps              map[string]*ui.Signal[tsp.HostSnapshot]
	blockTitles           map[string]*ui.Signal[string]
	blockKey              map[string]string // blockID -> layout container identity
	splitSignals          map[string]*ui.Signal[float32]
	sidebarWidth          *ui.Signal[float32]
	sidebarCollapsed      *ui.Signal[bool]
	focusedNode           *ui.Signal[string]
	renamingTabID         *ui.Signal[string]
	tabRenameDraft        *ui.Signal[string]
	renamingWorkspaceID   *ui.Signal[string]
	workspaceRenameDraft  *ui.Signal[string]
	lastWindowTitle       string
	themeApplied          bool
	themeWatch            bool
	shellPrefsLoaded      bool
	savedSidebarWidth     float32
	savedSidebarCollapsed bool
	layoutPersistSeq      uint64
	layoutPersistTimer    *time.Timer
	prefsPersistSeq       uint64
	prefsPersistTimer     *time.Timer
	browserMgr            *browser.Manager
	previews              map[string]*panels.PreviewModel
	previewTrees          map[string]*panels.FileTree
	settingsStates        map[string]*settingsState
}

// AttachWindow gives the app its native window and prepares browser
// automation. Call once after mygo.NewWindow returns.
func (a *App) AttachWindow(win *mygo.Window) {
	a.Win = win
	if win == nil {
		return
	}
	win.SetMenu(a.buildMenu())
	a.syncWindowTitle(a.Snapshot.Peek(), a.Workspaces.Peek())
	if a.browserMgr == nil {
		a.browserMgr = browser.NewManager(win, a.StorageDir)
		if endpoint := strings.TrimSpace(a.CDPEndpoint); endpoint != "" {
			a.browserMgr.SetCDPEndpoint(endpoint)
		}
	}
}

func (a *App) browserAutomation() *browser.Manager {
	if a.browserMgr != nil {
		return a.browserMgr
	}
	if a.Win == nil {
		return nil
	}
	a.browserMgr = browser.NewManager(a.Win, a.StorageDir)
	if endpoint := strings.TrimSpace(a.CDPEndpoint); endpoint != "" {
		a.browserMgr.SetCDPEndpoint(endpoint)
	}
	return a.browserMgr
}

// NewApp creates a native Terminal app for an already started wavesrv client.
func NewApp(client *wavesrv.Client) *App {
	return &App{
		Client:               client,
		Snapshot:             ui.NewSignal[*wavesrv.Snapshot](nil),
		Tabs:                 ui.NewSignalFunc([]TabEntry{}, equalTabs),
		Workspaces:           ui.NewSignalFunc([]WorkspaceEntry{}, equalWorkspaces),
		Error:                ui.NewSignal(""),
		Status:               ui.NewSignal("Connecting to wavesrv…"),
		termBlocks:           make(map[string]*term.Block),
		termSizes:            make(map[string]termSize),
		termRPCs:             make(map[string]*wavesrv.RPC),
		tspHosts:             make(map[string]*tsp.Host),
		tspSnaps:             make(map[string]*ui.Signal[tsp.HostSnapshot]),
		blockTitles:          make(map[string]*ui.Signal[string]),
		blockKey:             make(map[string]string),
		splitSignals:         make(map[string]*ui.Signal[float32]),
		sidebarWidth:         ui.NewSignal(float32(theme.SidebarWidth)),
		sidebarCollapsed:     ui.NewSignal(false),
		focusedNode:          ui.NewSignal(""),
		renamingTabID:        ui.NewSignal(""),
		tabRenameDraft:       ui.NewSignal(""),
		renamingWorkspaceID:  ui.NewSignal(""),
		workspaceRenameDraft: ui.NewSignal(""),
		readyCh:              make(chan struct{}),
		previews:             make(map[string]*panels.PreviewModel),
		previewTrees:         make(map[string]*panels.FileTree),
	}
}

// WaitReady waits until the first snapshot is loaded or ctx is done.
func (a *App) WaitReady(ctx context.Context) error {
	select {
	case <-a.readyCh:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Start begins the wavesrv connection/event loop. Call once from the native
// view on the main thread.
func (a *App) Start() {
	if !a.themeApplied {
		a.themeApplied = true
		if c := ui.Current(); c != nil {
			c.SetThemes(theme.LightTheme(), theme.DarkTheme())
		}
	}
	a.mu.Lock()
	if a.started || a.Client == nil {
		a.mu.Unlock()
		return
	}
	a.started = true
	a.ctx = ui.Current()
	ctx, cancel := context.WithCancel(context.Background())
	a.cancel = cancel
	a.mu.Unlock()
	go a.loop(ctx)
}

func (a *App) context() *ui.Context {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.ctx
}

// post runs f on the MyGo main thread when a UI context exists.
func (a *App) post(f func()) {
	if c := a.context(); c != nil {
		c.Post(f)
		return
	}
	f()
}

func (a *App) setError(err error) {
	if err == nil {
		a.Error.Set("")
		return
	}
	a.Error.Set(err.Error())
}

func (a *App) loop(ctx context.Context) {
	backoff := 250 * time.Millisecond
	var initial wavesrv.InitialView
	for {
		if ctx.Err() != nil {
			return
		}
		v, err := a.Client.InitialView(ctx)
		if err == nil {
			initial = v
			break
		}
		a.post(func() { a.Status.Set("Waiting for wavesrv…") })
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < 2*time.Second {
			backoff *= 2
		}
	}
	a.mu.Lock()
	a.initial = &initial
	a.mu.Unlock()
	a.post(func() { a.Status.Set("Loading workspace…") })
	a.requestRefresh()

	var rpc *wavesrv.RPC
	for {
		if ctx.Err() != nil {
			return
		}
		if rpc == nil {
			var err error
			rpc, err = a.Client.Dial(ctx, "tab:"+initial.TabID)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				select {
				case <-ctx.Done():
					return
				case <-time.After(500 * time.Millisecond):
				}
				continue
			}
			rpc.SetCommandHandler(a.handleWSHCommand)
			_ = rpc.AnnounceRoute("electron")
			a.mu.Lock()
			a.rpc = rpc
			a.mu.Unlock()
			subCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
			for _, ev := range []string{"waveobj:update", "workspace:update", "config", "blockclose", "controllerstatus"} {
				_ = rpc.Subscribe(subCtx, ev, nil, true)
			}
			cancel()
			a.requestRefresh()
		}
		select {
		case <-ctx.Done():
			if rpc != nil {
				_ = rpc.Close()
			}
			return
		case <-rpc.Done():
			rpc = nil
			a.mu.Lock()
			a.rpc = nil
			a.mu.Unlock()
			a.post(func() { a.Status.Set("Reconnecting to wavesrv…") })
		case ev, ok := <-rpc.Events():
			if !ok {
				continue
			}
			switch ev.Event {
			case "waveobj:update", "workspace:update", "config", "blockclose", "controllerstatus":
				a.requestRefresh()
			}
		}
	}
}

// requestRefresh schedules a background snapshot load, coalescing bursts.
func (a *App) requestRefresh() {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return
	}
	if a.refreshing {
		a.dirty = true
		a.mu.Unlock()
		return
	}
	a.refreshing = true
	a.mu.Unlock()
	go a.refreshLoop()
}

func (a *App) refreshLoop() {
	for {
		a.mu.Lock()
		if a.closed {
			a.refreshing = false
			a.mu.Unlock()
			return
		}
		a.dirty = false
		a.mu.Unlock()

		snap, tabs, workspaces, err := a.load()
		a.post(func() {
			if err != nil {
				a.setError(err)
				a.Status.Set("wavesrv unavailable")
			} else {
				a.Error.Set("")
				a.Snapshot.Set(snap)
				a.Tabs.Set(tabs)
				a.Workspaces.Set(workspaces)
				a.reconcileRenameState(tabs, workspaces)
				a.Status.Set("")
				a.syncWindowTitle(snap, workspaces)
				a.readyOnce.Do(func() { close(a.readyCh) })
			}
		})

		a.mu.Lock()
		if !a.dirty || a.closed {
			a.refreshing = false
			a.mu.Unlock()
			return
		}
		a.mu.Unlock()
	}
}

func (a *App) load() (*wavesrv.Snapshot, []TabEntry, []WorkspaceEntry, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	view, err := a.Client.InitialView(ctx)
	if err != nil {
		return nil, nil, nil, err
	}
	snap, err := a.Client.LoadSnapshot(ctx, view)
	if err != nil {
		return nil, nil, nil, err
	}
	// The native shell has no onboarding modal: on a fresh profile, ask the
	// backend to apply the starter layout once instead of leaving an empty tab.
	if shouldBootstrapStarter(view, snap) {
		if err := a.Client.Service(ctx, "client", "AgreeTos", nil, nil); err == nil {
			if nextView, err := a.Client.InitialView(ctx); err == nil {
				view = nextView
			}
			if nextSnap, err := a.Client.LoadSnapshot(ctx, view); err == nil {
				snap = nextSnap
			}
		}
	}
	if snap.Layout != nil && len(snap.Layout.PendingActions) > 0 {
		applyLayoutActions(snap.Layout, snap.Layout.PendingActions)
		if err := a.persistLayout(ctx, snap); err != nil {
			return nil, nil, nil, fmt.Errorf("persist layout: %w", err)
		}
	}
	tabs := make([]TabEntry, 0, len(snap.Workspace.TabIDs))
	for _, id := range snap.Workspace.TabIDs {
		name := "Terminal"
		if t, err := a.Client.GetTab(ctx, id); err == nil && strings.TrimSpace(t.Name) != "" {
			name = t.Name
		} else if id == snap.TabID && snap.Tab != nil && strings.TrimSpace(snap.Tab.Name) != "" {
			name = snap.Tab.Name
		}
		tabs = append(tabs, TabEntry{ID: id, Name: name})
	}
	wsList, _ := a.Client.ListWorkspaces(ctx)
	workspaces := make([]WorkspaceEntry, 0, len(wsList))
	for _, entry := range wsList {
		ws, err := a.Client.GetWorkspace(ctx, entry.WorkspaceID)
		if err != nil {
			continue
		}
		name := strings.TrimSpace(ws.Name)
		if name == "" {
			name = "Workspace"
		}
		workspaces = append(workspaces, WorkspaceEntry{ID: ws.OID, Name: name, Active: ws.OID == snap.WorkspaceID})
	}
	if len(workspaces) == 0 && snap.Workspace != nil {
		name := strings.TrimSpace(snap.Workspace.Name)
		if name == "" {
			name = "Workspace"
		}
		workspaces = append(workspaces, WorkspaceEntry{ID: snap.Workspace.OID, Name: name, Active: true})
	}
	sort.SliceStable(workspaces, func(i, j int) bool { return workspaces[i].Name < workspaces[j].Name })
	return snap, tabs, workspaces, nil
}

// RefreshAsync triggers a refresh from a UI handler.
func (a *App) RefreshAsync() { a.requestRefresh() }

func (a *App) runAsync(fn func(ctx context.Context) error) {
	if a.Client == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := fn(ctx)
		if err != nil {
			a.post(func() { a.Error.Set(err.Error()) })
			return
		}
		a.requestRefresh()
	}()
}

func (a *App) currentSnapshot() *wavesrv.Snapshot {
	snap := a.Snapshot.Peek()
	return snap
}

func (a *App) switchWorkspace(id string) {
	snap := a.currentSnapshot()
	if snap == nil || id == "" || id == snap.WorkspaceID {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		_, err := a.Client.SwitchWorkspace(ctx, snap.WindowID, id)
		return err
	})
}

func (a *App) createTab() {
	snap := a.currentSnapshot()
	if snap == nil {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		_, err := a.Client.CreateTab(ctx, snap.WorkspaceID, "", true)
		return err
	})
}

func (a *App) setActiveTab(id string) {
	snap := a.currentSnapshot()
	if snap == nil || id == "" || id == snap.TabID {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		return a.Client.SetActiveTab(ctx, snap.WorkspaceID, id)
	})
}

func (a *App) closeTab(id string) {
	snap := a.currentSnapshot()
	if snap == nil || id == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		out, err := a.Client.CloseTab(ctx, snap.WorkspaceID, id, true)
		if err != nil {
			return err
		}
		if out != nil && out.CloseWindow {
			a.post(func() {
				if a.Win != nil {
					a.Win.Close()
				}
			})
		}
		return nil
	})
}

func (a *App) closeOtherTabs(keepID string) {
	snap := a.currentSnapshot()
	tabs := a.Tabs.Peek()
	if snap == nil || keepID == "" || len(tabs) <= 1 {
		return
	}
	keep := TabEntry{}
	found := false
	others := make([]string, 0, len(tabs)-1)
	for _, tab := range tabs {
		if tab.ID == keepID {
			keep = tab
			found = true
		} else {
			others = append(others, tab.ID)
		}
	}
	if !found || len(others) == 0 {
		return
	}
	a.Tabs.Set([]TabEntry{keep})
	a.runAsync(func(ctx context.Context) error {
		for _, id := range others {
			if _, err := a.Client.CloseTab(ctx, snap.WorkspaceID, id, true); err != nil {
				return err
			}
		}
		return nil
	})
}

func (a *App) setPaneActive(paneID, childID string) {
	snap := a.currentSnapshot()
	if snap == nil || paneID == "" || childID == "" {
		return
	}
	a.runAsync(func(ctx context.Context) error {
		if rpc := a.rpcClient(); rpc != nil {
			return rpc.SetMeta(ctx, "block:"+paneID, map[string]any{"pane:active": childID})
		}
		return a.Client.UpdateObjectMeta(ctx, snap.WindowID, snap.TabID, "block:"+paneID, map[string]any{"pane:active": childID})
	})
}

func (a *App) rpcClient() *wavesrv.RPC {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.rpc
}

// Close releases block connections and the RPC websocket.
func (a *App) Close() {
	a.mu.Lock()
	if a.closed {
		a.mu.Unlock()
		return
	}
	a.closed = true
	cancel := a.cancel
	rpc := a.rpc
	a.rpc = nil
	if a.layoutPersistTimer != nil {
		a.layoutPersistTimer.Stop()
	}
	if a.prefsPersistTimer != nil {
		a.prefsPersistTimer.Stop()
	}
	a.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	if rpc != nil {
		_ = rpc.Close()
	}
	if a.browserMgr != nil {
		a.browserMgr.Close()
	}
	for _, host := range a.tspHosts {
		host.Dispose()
	}
	for _, b := range a.termBlocks {
		_ = b.Close()
	}
}

func (a *App) blockTitle(blockID, fallback string) *ui.Signal[string] {
	sig := a.blockTitles[blockID]
	if sig == nil {
		title := strings.TrimSpace(fallback)
		if title == "" {
			title = "Terminal"
		}
		sig = ui.NewSignal(title)
		a.blockTitles[blockID] = sig
	}
	return sig
}

func equalTabs(a, b []TabEntry) bool {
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

func equalWorkspaces(a, b []WorkspaceEntry) bool {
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

func (a *App) termHTTPHeader() http.Header {
	h := make(http.Header)
	h.Set(wavesrv.AuthKeyHeader(), a.Client.AuthKey())
	return h
}
