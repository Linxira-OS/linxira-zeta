// SPDX-License-Identifier: Apache-2.0

// Package shell is Zeta Terminal's native MyGo workspace UI. It owns the
// workspace sidebar, tab bar, pane layout tree and native block rendering.
package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/command"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/guide"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/browser"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/gitops"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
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

// WindowHooks lets the native host integrate a shell window with multiple
// backend windows, the tray, and launch-at-login preferences.
type WindowHooks struct {
	// OpenWindow opens a new native window bound to an existing backend
	// window. screenX/screenY are <= 0 when no drop position was supplied.
	OpenWindow func(windowID string, screenX, screenY int)
	// DestroyWindow closes this native window without hide-to-tray or
	// backend cleanup; used after the backend already closed it.
	DestroyWindow func()
	// ShowWindow brings this window to the front (used by the tray).
	ShowWindow func()
	// Autostart gets and sets launch-at-login.
	Autostart    func() bool
	SetAutostart func(bool) error
	// CloseToTray gets and sets whether closing the window hides it to tray.
	CloseToTray    func() bool
	SetCloseToTray func(bool) error
	// LocaleChanged reports the resolved app:language tag so the host can
	// localize tray labels.
	LocaleChanged func(locale string)
}

// App owns the native Terminal window state.
type App struct {
	Client      *wavesrv.Client
	Win         *mygo.Window
	WindowID    string
	Hooks       WindowHooks
	StorageDir  string
	HomeDir     string
	CDPEndpoint string

	Snapshot           *ui.Signal[*wavesrv.Snapshot]
	Tabs               *ui.Signal[[]TabEntry]
	Workspaces         *ui.Signal[[]WorkspaceEntry]
	Error              *ui.Signal[string]
	Status             *ui.Signal[string]
	helpOpen           *ui.Signal[bool]
	helpLang           *ui.Signal[int]
	aboutOpen          *ui.Signal[bool]
	welcomeOpen        *ui.Signal[bool]
	welcomeLang        *ui.Signal[string]
	settingsDialogOpen *ui.Signal[bool]
	remoteSSHOpen      *ui.Signal[bool]
	remoteSSHHosts     *ui.Signal[[]remoteHostEntry]
	remoteSSHLoading   *ui.Signal[bool]
	remoteSSHError     *ui.Signal[string]
	remoteSSHForm      *ui.Signal[remoteHostFormState]
	remoteSSHFormError *ui.Signal[string]
	remoteSSHMutating  *ui.Signal[bool]
	remoteSSHRemove    *ui.Signal[remoteHostEntry]
	remoteSSHRemoveErr *ui.Signal[string]
	remoteSSHName      *ui.Signal[string]
	remoteSSHAddress   *ui.Signal[string]
	remoteSSHUser      *ui.Signal[string]
	remoteSSHPort      *ui.Signal[string]
	remoteSSHKeyPath   *ui.Signal[string]
	remoteSSHCwd       *ui.Signal[string]
	settingsSection    *ui.Signal[string]
	settingsRev        *ui.Signal[int]
	maximized          *ui.Signal[bool]
	locale             *ui.Signal[string]
	perfRev            *ui.Signal[int]
	perfQuery          *ui.Signal[string]
	killPID            *ui.Signal[int]
	killName           *ui.Signal[string]
	killErr            *ui.Signal[string]
	jobStatusRev       *ui.Signal[int]
	resourceRev        *ui.Signal[int]
	chordMode          *ui.Signal[string]
	cmdPalette         *command.State
	addMenuOpen        *ui.Signal[bool]
	addMenuHoverTimer  *time.Timer
	termSearchOpen     *ui.Signal[bool]
	termSearchQuery    *ui.Signal[string]
	termSearchTarget   *ui.Signal[string]
	termSearchRev      *ui.Signal[int]
	sessionOpen        *ui.Signal[bool]
	sessionRows        *ui.Signal[[]wavesrv.TerminalSession]
	sessionError       *ui.Signal[string]
	sessionLoading     *ui.Signal[bool]
	sessionBusy        *ui.Signal[string]
	sessionConfirmOpen *ui.Signal[bool]
	sessionConfirmJob  *ui.Signal[string]
	sessionLoadSeq     uint64

	configMu        sync.RWMutex
	configSettings  map[string]any
	configVersion   string
	configBuildTime string

	perfMu       sync.Mutex
	perfSnapshot sysmon.Snapshot
	perfReady    bool
	perfSampler  *sysmon.Sampler
	perfCancel   context.CancelFunc
	perfStarted  bool
	localeWatch  bool

	chordMu     sync.Mutex
	chordSeq    uint64
	chordCancel func()
	jobStatusMu sync.Mutex

	mu         sync.Mutex
	ctx        *ui.Context
	statusKey  i18n.Key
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
	termBlocks           map[string]*term.Block
	termTabs             map[string]string
	termPruneWatch       bool
	termSizes            map[string]termSize
	termSizeMu           sync.Mutex
	termRev              *ui.Signal[int]
	notifyGate           terminalNotifyGate
	termRPCs             map[string]*wavesrv.RPC
	tspHosts             map[string]*tsp.Host
	tspSnaps             map[string]*ui.Signal[tsp.HostSnapshot]
	hostsRev             *ui.Signal[int]
	tspPages             map[string]*tspPageState
	tspOpening           map[string]bool
	blockTitles          map[string]*ui.Signal[string]
	blockKey             map[string]string // blockID -> layout container identity
	splitSignals         map[string]*ui.Signal[float32]
	sidebarCollapsed     *ui.Signal[bool]
	focusedNode          *ui.Signal[string]
	renamingTabID        *ui.Signal[string]
	tabRenameDraft       *ui.Signal[string]
	renamingWorkspaceID  *ui.Signal[string]
	workspaceRenameDraft *ui.Signal[string]
	lastWindowTitle      string
	themeApplied         bool
	themeWatch           bool
	shellPrefsLoaded     bool
	savedShellPrefs      shellPrefs
	welcomeSeen          bool
	welcomeLangWatched   bool
	sidebarModeBridge    bool
	layoutPersistSeq     uint64
	layoutPersistTimer   *time.Timer
	browserMgr           *browser.Manager
	previews             map[string]*panels.PreviewModel
	previewTrees         map[string]*panels.FileTree
	sidebarMode          *ui.Signal[string]
	sidebarTree          *panels.FileTree
	sidebarTreeRoot      string
	gitService           *gitops.Service
	gitStatus            *ui.Signal[gitops.Status]
	gitBranches          *ui.Signal[[]gitops.Branch]
	gitLog               *ui.Signal[[]gitops.Commit]
	gitDiff              *ui.Signal[string]
	gitCommitMessage     *ui.Signal[string]
	gitBranchFilter      *ui.Signal[string]
	gitBranchSelected    *ui.Signal[string]
	gitDiffPath          *ui.Signal[string]
	gitDiffStaged        *ui.Signal[bool]
	gitSelectedCommit    *ui.Signal[string]
	gitPaneOpen          *ui.Signal[bool]
	gitPaneTab           *ui.Signal[string]
	layout               *ui.Signal[string]
	leftRailOpen         *ui.Signal[bool]
	leftRail             *leftRail
	gitLoading           *ui.Signal[bool]
	gitError             *ui.Signal[string]
	gitDir               string
	gitRefreshSeq        uint64
	settingsStates       map[string]*settingsState
	blockMenus           map[string]*ui.Signal[bool]
	connectionDialogs    map[string]*ui.Signal[bool]
	focusTargets         map[string]ui.Element
	jobStatuses          map[string]*wavesrv.BlockJobStatusData
	jobStatusRPC         map[string]*wavesrv.RPC

	// Resource hover panels are read on the UI thread (resourcePanels) while
	// controller statuses and the poller's block set are shared with the poll
	// goroutine under resourceMu.
	resourcePanels     map[string]*resourcePanelState
	resourceMu         sync.Mutex
	resourceStatuses   map[string]*wavesrv.ControllerStatusData
	resourceErrors     map[string]string
	resourcePollIDs    map[string]bool
	resourcePollCancel context.CancelFunc
	resourcePolling    bool
	resourcePruneWatch bool

	tabAnims          *widgets.TabAnimations
	paneTabAnims      *widgets.TabAnimations
	tabIndicator      *widgets.TabIndicator
	paneTabIndicators map[string]*widgets.TabIndicator
}

// AttachWindow gives the app its native window and prepares browser
// automation. Call once after mygo.NewWindow returns.
func (a *App) AttachWindow(win *mygo.Window) {
	a.Win = win
	if win == nil {
		return
	}
	win.OnMaximize(func() {
		if a.maximized != nil {
			a.maximized.Set(true)
		}
	})
	win.OnUnmaximize(func() {
		if a.maximized != nil {
			a.maximized.Set(false)
		}
	})
	win.OnRestore(func() {
		if a.maximized != nil {
			a.maximized.Set(win.IsMaximized())
		}
	})
	if a.maximized != nil {
		a.maximized.Set(win.IsMaximized())
	}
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
		Status:               ui.NewSignal(i18n.T(i18n.DefaultLocale, i18n.StatusConnecting)),
		helpOpen:             ui.NewSignal(false),
		helpLang:             ui.NewSignal(guide.Index(guide.DetectLanguage(os.Getenv))),
		aboutOpen:            ui.NewSignal(false),
		welcomeOpen:          ui.NewSignal(false),
		welcomeLang:          ui.NewSignal(i18n.DefaultLocale),
		settingsDialogOpen:   ui.NewSignal(false),
		remoteSSHOpen:        ui.NewSignal(false),
		remoteSSHHosts:       ui.NewSignalFunc([]remoteHostEntry{}, remoteHostsEqual),
		remoteSSHLoading:     ui.NewSignal(false),
		remoteSSHError:       ui.NewSignal(""),
		remoteSSHForm:        ui.NewSignal(remoteHostFormState{}),
		remoteSSHFormError:   ui.NewSignal(""),
		remoteSSHMutating:    ui.NewSignal(false),
		remoteSSHRemove:      ui.NewSignal(remoteHostEntry{}),
		remoteSSHRemoveErr:   ui.NewSignal(""),
		remoteSSHName:        ui.NewSignal(""),
		remoteSSHAddress:     ui.NewSignal(""),
		remoteSSHUser:        ui.NewSignal(""),
		remoteSSHPort:        ui.NewSignal(""),
		remoteSSHKeyPath:     ui.NewSignal(""),
		remoteSSHCwd:         ui.NewSignal(""),
		settingsSection:      ui.NewSignal("terminal-general"),
		settingsRev:          ui.NewSignal(0),
		maximized:            ui.NewSignal(false),
		locale:               ui.NewSignal(i18n.DefaultLocale),
		perfRev:              ui.NewSignal(0),
		perfQuery:            ui.NewSignal(""),
		killPID:              ui.NewSignal(0),
		killName:             ui.NewSignal(""),
		killErr:              ui.NewSignal(""),
		jobStatusRev:         ui.NewSignal(0),
		resourceRev:          ui.NewSignal(0),
		chordMode:            ui.NewSignal(""),
		cmdPalette:           command.NewState(),
		addMenuOpen:          ui.NewSignal(false),
		termSearchOpen:       ui.NewSignal(false),
		termSearchQuery:      ui.NewSignal(""),
		termSearchTarget:     ui.NewSignal(""),
		termSearchRev:        ui.NewSignal(0),
		statusKey:            i18n.StatusConnecting,
		configSettings:       make(map[string]any),
		termBlocks:           make(map[string]*term.Block),
		termTabs:             make(map[string]string),
		termSizes:            make(map[string]termSize),
		termRev:              ui.NewSignal(0),
		termRPCs:             make(map[string]*wavesrv.RPC),
		tspHosts:             make(map[string]*tsp.Host),
		tspSnaps:             make(map[string]*ui.Signal[tsp.HostSnapshot]),
		hostsRev:             ui.NewSignal(0).OwnedWrite(),
		tspPages:             make(map[string]*tspPageState),
		tspOpening:           make(map[string]bool),
		blockTitles:          make(map[string]*ui.Signal[string]),
		blockKey:             make(map[string]string),
		splitSignals:         make(map[string]*ui.Signal[float32]),
		sidebarCollapsed:     ui.NewSignal(false),
		focusedNode:          ui.NewSignal(""),
		renamingTabID:        ui.NewSignal(""),
		tabRenameDraft:       ui.NewSignal(""),
		renamingWorkspaceID:  ui.NewSignal(""),
		workspaceRenameDraft: ui.NewSignal(""),
		readyCh:              make(chan struct{}),
		previews:             make(map[string]*panels.PreviewModel),
		previewTrees:         make(map[string]*panels.FileTree),
		sidebarMode:          ui.NewSignal("workspaces"),
		gitService:           gitops.New(),
		gitStatus:            ui.NewSignalFunc(gitops.Status{}, equalGitStatus),
		gitBranches:          ui.NewSignalFunc([]gitops.Branch{}, equalBranches),
		gitLog:               ui.NewSignalFunc([]gitops.Commit{}, equalCommits),
		gitDiff:              ui.NewSignal(""),
		gitCommitMessage:     ui.NewSignal(""),
		gitBranchFilter:      ui.NewSignal(""),
		gitBranchSelected:    ui.NewSignal(""),
		gitDiffPath:          ui.NewSignal(""),
		gitDiffStaged:        ui.NewSignal(false),
		gitSelectedCommit:    ui.NewSignal(""),
		gitPaneOpen:          ui.NewSignal(false),
		gitPaneTab:           ui.NewSignal("history"),
		layout:               ui.NewSignal(layoutTiled),
		leftRailOpen:         ui.NewSignal(false),
		leftRail:             newLeftRail(),
		gitLoading:           ui.NewSignal(false),
		gitError:             ui.NewSignal(""),
		blockMenus:           make(map[string]*ui.Signal[bool]),
		connectionDialogs:    make(map[string]*ui.Signal[bool]),
		focusTargets:         make(map[string]ui.Element),
		jobStatuses:          make(map[string]*wavesrv.BlockJobStatusData),
		jobStatusRPC:         make(map[string]*wavesrv.RPC),
		resourcePanels:       make(map[string]*resourcePanelState),
		resourceStatuses:     make(map[string]*wavesrv.ControllerStatusData),
		resourceErrors:       make(map[string]string),
		resourcePollIDs:      make(map[string]bool),
		paneTabIndicators:    make(map[string]*widgets.TabIndicator),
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
	if c := ui.Current(); c != nil {
		a.mu.Lock()
		a.ctx = c
		a.mu.Unlock()
	}
	a.mu.Lock()
	if a.started || a.Client == nil {
		a.mu.Unlock()
		return
	}
	a.started = true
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
		v, err := a.Client.InitialViewForWindow(ctx, a.backendWindowID())
		if err == nil {
			initial = v
			break
		}
		a.post(func() { a.setStatus(i18n.StatusWaiting) })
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
	if a.WindowID == "" {
		a.WindowID = initial.WindowID
	}
	a.initial = &initial
	a.mu.Unlock()
	a.post(func() { a.setStatus(i18n.StatusLoading) })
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
			for _, ev := range []string{"waveobj:update", "workspace:update", "config", "blockclose", "controllerstatus", "block:jobstatus"} {
				_ = rpc.Subscribe(subCtx, ev, nil, true)
			}
			cancel()
			go a.refreshConfig(rpc)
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
			a.post(func() { a.setStatus(i18n.StatusReconnecting) })
		case ev, ok := <-rpc.Events():
			if !ok {
				continue
			}
			switch ev.Event {
			case "waveobj:update", "workspace:update", "blockclose", "controllerstatus":
				a.requestRefresh()
			case "config":
				a.applyConfigEvent(ev)
				a.requestRefresh()
			case "block:jobstatus":
				a.handleBlockJobStatusEvent(ev)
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
				a.setStatus(i18n.StatusUnavailable)
			} else {
				a.Error.Set("")
				a.Snapshot.Set(snap)
				a.Tabs.Set(tabs)
				a.Workspaces.Set(workspaces)
				a.reconcileRenameState(tabs, workspaces)
				a.setStatus("")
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
	view, err := a.Client.InitialViewForWindow(ctx, a.backendWindowID())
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
		name := a.t(i18n.BlockTerminal)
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

func (a *App) backendWindowID() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.WindowID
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
				a.closeWindowAfterBackendClosed()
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
	a.mu.Unlock()
	a.perfMu.Lock()
	perfCancel := a.perfCancel
	a.perfCancel = nil
	a.perfStarted = false
	a.perfMu.Unlock()
	if perfCancel != nil {
		perfCancel()
	}
	a.closeResourcePanels()
	if cancel != nil {
		cancel()
	}
	a.clearSplitChord()
	if rpc != nil {
		_ = rpc.Close()
	}
	if a.browserMgr != nil {
		a.browserMgr.Close()
	}
	if a.leftRail != nil && a.leftRail.view != nil {
		a.leftRail.view.Destroy()
		a.leftRail.view = nil
	}
	for id, host := range a.tspHosts {
		if host != nil {
			host.Dispose()
			termHostUIs.Delete(host)
		}
		delete(a.tspHosts, id)
		delete(a.tspSnaps, id)
	}
	a.bumpTSPHostsRev()
	a.tspPages = make(map[string]*tspPageState)
	for _, b := range a.termBlocks {
		_ = b.Close()
	}
}

// bumpTSPHostsRev notifies detached TSP pages that the terminal-host registry
// changed so restored splits can bind after their owning host registers.
func (a *App) bumpTSPHostsRev() {
	if a == nil || a.hostsRev == nil {
		return
	}
	a.hostsRev.Set(a.hostsRev.Peek() + 1)
}

func (a *App) blockTitle(blockID, fallback string) *ui.Signal[string] {
	sig := a.blockTitles[blockID]
	if sig == nil {
		title := strings.TrimSpace(fallback)
		if title == "" {
			title = a.t(i18n.BlockTerminal)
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

// currentLocale resolves the active UI language from the app:language
// setting, falling back to English for unknown values.
func (a *App) currentLocale() string {
	if a == nil || a.locale == nil {
		return i18n.DefaultLocale
	}
	return i18n.Resolve(a.locale.Peek())
}

// Locale returns the resolved UI locale for this window.
func (a *App) Locale() string {
	return a.currentLocale()
}

func (a *App) t(key i18n.Key) string {
	return i18n.T(a.currentLocale(), key)
}

func (a *App) tf(key i18n.Key, args ...any) string {
	return i18n.Tf(a.currentLocale(), key, args...)
}

func (a *App) setStatus(key i18n.Key) {
	a.mu.Lock()
	a.statusKey = key
	a.mu.Unlock()
	if key == "" {
		a.Status.Set("")
		return
	}
	a.Status.Set(a.t(key))
}

func (a *App) setLocale(tag string) {
	if a == nil || a.locale == nil {
		return
	}
	resolved := i18n.Resolve(tag)
	if a.locale.Peek() == resolved {
		return
	}
	a.locale.Set(resolved)
	if a.helpLang != nil {
		a.helpLang.Set(guide.Index(resolved))
	}
	if a.welcomeLang != nil && a.welcomeLang.Peek() != resolved {
		a.welcomeLang.Set(resolved)
	}
	if a.Hooks.LocaleChanged != nil {
		a.Hooks.LocaleChanged(resolved)
	}
	a.mu.Lock()
	statusKey := a.statusKey
	a.mu.Unlock()
	if statusKey != "" && a.Status != nil {
		a.Status.Set(a.t(statusKey))
	}
}

// applyFullConfig caches the full configuration settings and syncs the UI
// language from app:language. Missing or unknown tags fall back to English.
func (a *App) applyFullConfig(settings map[string]any, version, buildTime string) {
	if a == nil {
		return
	}
	copied := make(map[string]any, len(settings))
	for key, val := range settings {
		copied[key] = val
	}
	a.configMu.Lock()
	a.configSettings = copied
	if v := strings.TrimSpace(version); v != "" {
		a.configVersion = v
	}
	if v := strings.TrimSpace(buildTime); v != "" {
		a.configBuildTime = v
	}
	a.configMu.Unlock()
	lang := ""
	if raw, ok := copied["app:language"].(string); ok {
		lang = raw
	}
	a.setLocale(i18n.Resolve(lang))
	a.applyWindowLayout(configStringValue(copied, layoutSettingKey))
}

func (a *App) configString(key string) string {
	a.configMu.RLock()
	defer a.configMu.RUnlock()
	if raw, ok := a.configSettings[key].(string); ok {
		return strings.TrimSpace(raw)
	}
	return ""
}

func (a *App) configBool(key string) bool {
	a.configMu.RLock()
	raw := a.configSettings[key]
	a.configMu.RUnlock()
	value, _ := termBoolValue(raw)
	return value
}

func (a *App) disableCtrlShiftArrows() bool {
	return a.configBool("app:disablectrlshiftarrows")
}

func (a *App) versionInfo() (version, buildTime string) {
	a.configMu.RLock()
	version = strings.TrimSpace(a.configVersion)
	buildTime = strings.TrimSpace(a.configBuildTime)
	a.configMu.RUnlock()
	if version == "" {
		if v := strings.TrimSpace(mygo.App.Version()); v != "" {
			version = v
		} else if info, ok := debug.ReadBuildInfo(); ok && info != nil {
			if v := strings.TrimSpace(info.Main.Version); v != "" && v != "(devel)" {
				version = v
			}
		}
	}
	if version == "" {
		version = "dev"
	}
	return version, buildTime
}

func defaultNewBlockViewFor(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "term", "terminal":
		return "term"
	case "web", "browser":
		return "web"
	case "preview", "files":
		return "preview"
	case "waveconfig", "settings":
		return "waveconfig"
	case "sysinfo", "performance":
		return "sysinfo"
	case "processviewer", "processes":
		return "processviewer"
	case "help":
		return "help"
	case "tips":
		return "tips"
	case NotesViewID:
		return NotesViewID
	case NotebookViewID:
		return NotebookViewID
	case KanbanView:
		return KanbanView
	case CanvasView:
		return CanvasView
	case DatabaseViewName:
		return DatabaseViewName
	default:
		return "term"
	}
}

func (a *App) defaultNewBlockView() string {
	return defaultNewBlockViewFor(a.configString("app:defaultnewblock"))
}

// applyLanguageSetting switches the native UI language immediately and pushes
// the short agent language tag to running agent sessions when supported.
func (a *App) applyLanguageSetting(tag string) {
	a.setLocale(i18n.Resolve(tag))
	agentLang := i18n.AgentLanguage(tag)
	if agentLang == "" || a.Client == nil {
		return
	}
	client := a.Client
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = client.Service(ctx, "agent", "SetAllConfigOption", nil, nil, "language", agentLang)
	}()
}

func (a *App) applySavedSettings(updates map[string]any, st *settingsState) {
	if len(updates) > 0 {
		a.configMu.Lock()
		if a.configSettings == nil {
			a.configSettings = make(map[string]any)
		}
		for key, val := range updates {
			a.configSettings[key] = val
		}
		a.configMu.Unlock()
	}
	if st != nil {
		if st.settings == nil {
			st.settings = make(map[string]any)
		}
		for key, val := range updates {
			st.settings[key] = val
		}
		st.saveErr = ""
		st.err = ""
	}
	if raw, ok := updates[layoutSettingKey]; ok {
		if text, ok := scalarSettingString(raw); ok {
			a.applyWindowLayout(text)
		}
	}
	a.bumpSettingsRev()
}

func (a *App) bumpSettingsRev() {
	if a.settingsRev == nil {
		return
	}
	a.settingsRev.Set(a.settingsRev.Peek() + 1)
}

func (a *App) loadFullConfig(ctx context.Context, rpc *wavesrv.RPC) (fullConfigReply, error) {
	var reply fullConfigReply
	if rpc == nil {
		return reply, errors.New("wavesrv connection is not ready")
	}
	if err := rpc.Call(ctx, "getfullconfig", nil, &reply); err != nil {
		return reply, err
	}
	return reply, nil
}

func (a *App) refreshConfig(rpc *wavesrv.RPC) {
	if rpc == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	reply, err := a.loadFullConfig(ctx, rpc)
	if err != nil {
		return
	}
	a.post(func() {
		a.applyFullConfig(reply.Settings, reply.Version, reply.BuildTime)
	})
}

func parseConfigEvent(ev wavesrv.WaveEvent) (fullConfigReply, bool) {
	if ev.Data == nil {
		return fullConfigReply{}, false
	}
	raw, err := json.Marshal(ev.Data)
	if err != nil {
		return fullConfigReply{}, false
	}
	var wrapper struct {
		FullConfig *fullConfigReply `json:"fullconfig"`
	}
	if err := json.Unmarshal(raw, &wrapper); err != nil || wrapper.FullConfig == nil {
		return fullConfigReply{}, false
	}
	return *wrapper.FullConfig, true
}

func (a *App) applyConfigEvent(ev wavesrv.WaveEvent) {
	if reply, ok := parseConfigEvent(ev); ok {
		a.post(func() {
			a.applyFullConfig(reply.Settings, reply.Version, reply.BuildTime)
		})
		return
	}
	if rpc := a.rpcClient(); rpc != nil {
		go a.refreshConfig(rpc)
	}
}

func parseBlockJobStatusEvent(data any) (*wavesrv.BlockJobStatusData, bool) {
	if data == nil {
		return nil, false
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, false
	}
	var status wavesrv.BlockJobStatusData
	if err := json.Unmarshal(raw, &status); err != nil || strings.TrimSpace(status.BlockID) == "" {
		return nil, false
	}
	return &status, true
}

func (a *App) handleBlockJobStatusEvent(ev wavesrv.WaveEvent) {
	status, ok := parseBlockJobStatusEvent(ev.Data)
	if !ok {
		return
	}
	a.post(func() { a.setBlockJobStatus(status) })
}

// ensureBlockJobStatus fetches a block's durable/job status once per RPC
// connection. Later changes arrive through the block:jobstatus event.
func (a *App) ensureBlockJobStatus(block *wavesrv.Block) {
	if block == nil || block.OID == "" {
		return
	}
	rpc := a.rpcClient()
	if rpc == nil {
		return
	}
	a.jobStatusMu.Lock()
	if a.jobStatusRPC == nil {
		a.jobStatusRPC = make(map[string]*wavesrv.RPC)
	}
	if a.jobStatusRPC[block.OID] == rpc {
		a.jobStatusMu.Unlock()
		return
	}
	a.jobStatusRPC[block.OID] = rpc
	a.jobStatusMu.Unlock()
	blockID := block.OID
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		status, err := rpc.BlockJobStatus(ctx, blockID)
		if err != nil || status == nil {
			return
		}
		a.post(func() { a.setBlockJobStatus(status) })
	}()
}

func (a *App) setBlockJobStatus(status *wavesrv.BlockJobStatusData) {
	if status == nil || strings.TrimSpace(status.BlockID) == "" {
		return
	}
	copied := *status
	a.jobStatusMu.Lock()
	if a.jobStatuses == nil {
		a.jobStatuses = make(map[string]*wavesrv.BlockJobStatusData)
	}
	a.jobStatuses[copied.BlockID] = &copied
	a.jobStatusMu.Unlock()
	if a.jobStatusRev != nil {
		a.jobStatusRev.Set(a.jobStatusRev.Peek() + 1)
	}
}

func (a *App) blockJobStatus(blockID string) *wavesrv.BlockJobStatusData {
	a.jobStatusMu.Lock()
	defer a.jobStatusMu.Unlock()
	status := a.jobStatuses[blockID]
	if status == nil {
		return nil
	}
	copied := *status
	return &copied
}

// HasRunningTerminals reports whether this app currently holds at least one
// live shell/terminal controller. Durable sessions report through their job
// status; standard shells report through their controller status when the
// backend has exposed it. A caller can use this before hiding a window to
// tray so a running terminal is not silently orphaned.
func (a *App) HasRunningTerminals() bool {
	a.resourceMu.Lock()
	statuses := make([]*wavesrv.ControllerStatusData, 0, len(a.resourceStatuses))
	for _, status := range a.resourceStatuses {
		if status != nil {
			statuses = append(statuses, status)
		}
	}
	a.resourceMu.Unlock()

	for _, status := range statuses {
		procStatus := strings.ToLower(strings.TrimSpace(status.ShellProcStatus))
		if procStatus == "running" || procStatus == "started" || status.ShellProcPid > 0 {
			return true
		}
	}

	a.jobStatusMu.Lock()
	jobStatuses := make([]*wavesrv.BlockJobStatusData, 0, len(a.jobStatuses))
	for _, status := range a.jobStatuses {
		if status != nil {
			jobStatuses = append(jobStatuses, status)
		}
	}
	a.jobStatusMu.Unlock()

	for _, status := range jobStatuses {
		if strings.TrimSpace(status.JobID) == "" {
			continue
		}
		switch strings.ToLower(strings.TrimSpace(status.Status)) {
		case "done":
			continue
		default:
			return true
		}
	}
	return false
}

func (a *App) termHTTPHeader() http.Header {
	h := make(http.Header)
	h.Set(wavesrv.AuthKeyHeader(), a.Client.AuthKey())
	return h
}
