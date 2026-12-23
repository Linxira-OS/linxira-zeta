// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/shell"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// zeta-mark-32.png is a package-local copy of assets/zeta-mark-32.png so the
// tray can carry Zeta's own cluster logo without loading external files.
//
//go:embed tray-32.png
var trayIconPNG []byte

type nativeHostPrefs struct {
	CloseToTray *bool `json:"closeToTray,omitempty"`
}

type openWindowOptions struct {
	Hidden   bool
	StateKey string
	ScreenX  int
	ScreenY  int
}

type nativeWindowSession struct {
	id     string
	app    *shell.App
	win    *mygo.Window
	hidden bool
	closed bool
}

type nativeHost struct {
	client      *wavesrv.Client
	storageDir  string
	homeDir     string
	cdpEndpoint string

	mu       sync.Mutex
	windows  map[string]*nativeWindowSession
	order    []string
	activeID string

	tray      *mygo.Tray
	trayReady bool
	quitting  bool
	smoke     bool
	smokeCh   chan error

	closeToTray bool
	locale      string
	startErr    error

	// Backend control hooks are installed by the native entrypoint. They let
	// the tray manage the embedded wavesrv without exposing process details to
	// the shell package.
	backendRefresh func() error
	backendRestart func() error
	backendStop    func() error
}

func newNativeHost(client *wavesrv.Client, storageDir, homeDir, cdpEndpoint string) *nativeHost {
	host := &nativeHost{
		client:      client,
		storageDir:  storageDir,
		homeDir:     homeDir,
		cdpEndpoint: cdpEndpoint,
		windows:     make(map[string]*nativeWindowSession),
		closeToTray: loadHostPrefs(storageDir),
		locale:      i18n.DefaultLocale,
	}
	return host
}

// SetBackendControl installs the embedded-backend lifecycle actions used by
// the tray menu. Any action may be nil when the host has no embedded backend.
func (host *nativeHost) SetBackendControl(refresh, restart, stop func() error) {
	host.mu.Lock()
	host.backendRefresh = refresh
	host.backendRestart = restart
	host.backendStop = stop
	host.mu.Unlock()
}

func (host *nativeHost) backendAction(action func() error) {
	if action == nil {
		return
	}
	go func() {
		if err := action(); err != nil {
			log.Printf("Zeta Terminal: backend action: %v", err)
		}
	}()
}

func (host *nativeHost) hostPrefsPath() string {
	if host.storageDir == "" {
		return ""
	}
	return filepath.Join(host.storageDir, "native-host.json")
}

func loadHostPrefs(storageDir string) bool {
	closeToTray := true
	if storageDir == "" {
		return closeToTray
	}
	data, err := os.ReadFile(filepath.Join(storageDir, "native-host.json"))
	if err != nil {
		return closeToTray
	}
	var prefs nativeHostPrefs
	if err := json.Unmarshal(data, &prefs); err == nil && prefs.CloseToTray != nil {
		closeToTray = *prefs.CloseToTray
	}
	return closeToTray
}

func writeHostPrefs(storageDir string, closeToTray bool) error {
	if storageDir == "" {
		return nil
	}
	path := filepath.Join(storageDir, "native-host.json")
	if err := os.MkdirAll(storageDir, 0o700); err != nil {
		return err
	}
	val := closeToTray
	data, err := json.Marshal(nativeHostPrefs{CloseToTray: &val})
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (host *nativeHost) post(fn func()) {
	mygo.RunOnMain(fn)
}

func (host *nativeHost) currentLocale() string {
	host.mu.Lock()
	id := host.activeID
	host.mu.Unlock()
	if id != "" {
		if session := host.session(id); session != nil && session.app != nil {
			return session.app.Locale()
		}
	}
	return host.locale
}

func (host *nativeHost) setLocale(locale string) {
	if locale == "" {
		locale = i18n.DefaultLocale
	}
	host.locale = locale
	if host.trayReady && host.tray != nil {
		host.tray.SetToolTip(i18n.T(locale, i18n.TrayTooltip))
		if runtime.GOOS == "linux" {
			host.tray.SetMenu(host.buildTrayMenu(locale))
		}
	}
}

func (host *nativeHost) t(key i18n.Key) string {
	return i18n.T(host.currentLocale(), key)
}

func (host *nativeHost) closeToTrayEnabled() bool {
	return host.closeToTray
}

func (host *nativeHost) setCloseToTray(enabled bool) error {
	host.closeToTray = enabled
	if err := writeHostPrefs(host.storageDir, enabled); err != nil {
		log.Printf("Zeta Terminal: save tray preference: %v", err)
	}
	if runtime.GOOS == "linux" && host.trayReady && host.tray != nil {
		host.tray.SetMenu(host.buildTrayMenu(host.currentLocale()))
	}
	return nil
}

func (host *nativeHost) setAutostart(enabled bool) error {
	if err := mygo.App.SetOpenAtLogin(enabled); err != nil {
		log.Printf("Zeta Terminal: set open at login: %v", err)
		return err
	}
	if runtime.GOOS == "linux" && host.trayReady && host.tray != nil {
		host.tray.SetMenu(host.buildTrayMenu(host.currentLocale()))
	}
	return nil
}

func (host *nativeHost) buildTrayMenu(locale string) *mygo.Menu {
	t := func(key i18n.Key) string { return i18n.T(locale, key) }
	return mygo.NewMenu([]*mygo.MenuItem{
		{Label: t(i18n.TrayOpen), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.showOrCreateWindow()
		}},
		{Label: t(i18n.TrayNewWindow), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.createWindowAndOpen()
		}},
		mygo.Separator(),
		{Label: t(i18n.TraySettings), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.openSettingsFromTray()
		}},
		mygo.Separator(),
		{Label: t(i18n.TrayServeRefresh), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.mu.Lock()
			action := host.backendRefresh
			host.mu.Unlock()
			host.backendAction(action)
		}},
		{Label: t(i18n.TrayServeRestart), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.mu.Lock()
			action := host.backendRestart
			host.mu.Unlock()
			host.backendAction(action)
		}},
		{Label: t(i18n.TrayServeStop), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.mu.Lock()
			action := host.backendStop
			host.mu.Unlock()
			host.backendAction(action)
		}},
		mygo.Separator(),
		{
			Label:   t(i18n.TrayStartAtLogin),
			Type:    mygo.MenuItemCheckbox,
			Checked: mygo.App.OpenAtLogin(),
			Click: func(item *mygo.MenuItem, _ *mygo.Window) {
				if err := host.setAutostart(item.Checked); err != nil {
					item.SetChecked(!item.Checked)
				}
			},
		},
		{
			Label:   t(i18n.TrayCloseToTray),
			Type:    mygo.MenuItemCheckbox,
			Checked: host.closeToTrayEnabled(),
			Click: func(item *mygo.MenuItem, _ *mygo.Window) {
				_ = host.setCloseToTray(item.Checked)
			},
		},
		mygo.Separator(),
		{Label: t(i18n.TrayQuit), Click: func(_ *mygo.MenuItem, _ *mygo.Window) {
			host.quit()
		}},
	})
}

func (host *nativeHost) createTray() {
	if host.tray != nil || host.smoke {
		return
	}
	opts := mygo.TrayOptions{
		ID:             "zeta-terminal",
		Icon:           trayIconPNG,
		IconIsTemplate: false,
		ToolTip:        host.t(i18n.TrayTooltip),
	}
	if runtime.GOOS == "linux" {
		// Linux StatusNotifierItem panels differ on click semantics; a
		// persistent menu guarantees Open/Settings/Quit are reachable.
		opts.Menu = host.buildTrayMenu(host.currentLocale())
	}
	tray, err := mygo.NewTray(opts)
	if err != nil {
		log.Printf("Zeta Terminal: system tray unavailable: %v", err)
		return
	}
	host.tray = tray
	host.trayReady = true
	tray.OnClick(host.showOrCreateWindow)
	if runtime.GOOS != "linux" {
		tray.OnRightClick(func() {
			menu := host.buildTrayMenu(host.currentLocale())
			tray.SetMenu(menu)
			tray.PopUpMenu()
			tray.SetMenu(nil)
		})
	}
}

func (host *nativeHost) start(smoke bool, smokeCh chan error) {
	host.smoke = smoke
	host.smokeCh = smokeCh
	if smoke {
		host.closeToTray = false
	} else {
		host.createTray()
	}
	launchedAtLogin := !smoke && mygo.App.WasOpenedAtLogin()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		initial, err := host.client.InitialView(ctx)
		if err != nil {
			host.post(func() {
				host.startErr = fmt.Errorf("load initial workspace: %w", err)
				mygo.App.Quit()
			})
			return
		}
		hidden := smoke || (launchedAtLogin && host.trayReady)
		host.post(func() {
			session := host.openWindow(initial.WindowID, openWindowOptions{
				Hidden: hidden, StateKey: "main",
			})
			if session == nil {
				mygo.App.Quit()
				return
			}
			if smoke {
				host.runSmoke(session)
			}
		})
	}()
}

func (host *nativeHost) runSmoke(session *nativeWindowSession) {
	if host.smokeCh == nil || session == nil || session.app == nil {
		return
	}
	ch := host.smokeCh
	go func() {
		waitCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := session.app.WaitReady(waitCtx); err != nil {
			ch <- fmt.Errorf("native UI did not load the workspace: %w", err)
		} else {
			log.Print("MyGo native smoke passed: workspace snapshot loaded")
			ch <- nil
		}
		mygo.RunOnMain(mygo.App.Quit)
	}()
}

func (host *nativeHost) openWindow(windowID string, opts openWindowOptions) *nativeWindowSession {
	if windowID == "" {
		return nil
	}
	if existing := host.session(windowID); existing != nil {
		if !opts.Hidden {
			host.showWindow(windowID)
		}
		return existing
	}
	app := shell.NewApp(host.client)
	app.WindowID = windowID
	app.StorageDir = host.storageDir
	app.HomeDir = host.homeDir
	app.CDPEndpoint = host.cdpEndpoint
	app.Hooks = shell.WindowHooks{
		OpenWindow: func(newWindowID string, screenX, screenY int) {
			host.openWindowAt(newWindowID, screenX, screenY)
		},
		DestroyWindow: func() {
			host.destroyWindow(windowID)
		},
		ShowWindow: func() {
			host.showWindow(windowID)
		},
		Autostart: func() bool {
			return mygo.App.OpenAtLogin()
		},
		SetAutostart: func(enabled bool) error {
			return host.setAutostart(enabled)
		},
		CloseToTray: func() bool {
			return host.closeToTrayEnabled()
		},
		SetCloseToTray: func(enabled bool) error {
			return host.setCloseToTray(enabled)
		},
		LocaleChanged: func(locale string) {
			host.setLocale(locale)
		},
	}

	windowOpts := mygo.WindowOptions{
		Title:             "Zeta Terminal",
		Width:             1180,
		Height:            780,
		MinWidth:          760,
		MinHeight:         480,
		Hidden:            opts.Hidden,
		Content:           ui.View(app.View),
		TitleBarStyle:     mygo.TitleBarHidden,
		HideWindowButtons: true,
		Page:              mygo.PageOptions{DevTools: mygo.DevToolsDisabled},
		BackgroundColor:   "light-dark(#f3f3f3, #1e1e1e)",
	}
	if opts.StateKey != "" {
		windowOpts.StateKey = opts.StateKey
	} else {
		windowOpts.StateKey = "window-" + windowID
	}
	switch runtime.GOOS {
	case "windows":
		windowOpts.Vibrancy = mygo.VibrancyAcrylic
	case "darwin":
		windowOpts.Vibrancy = mygo.VibrancyUnderWindow
	}
	if opts.ScreenX > 0 || opts.ScreenY > 0 {
		x, y := host.windowPosition(opts.ScreenX, opts.ScreenY, windowOpts.Width, windowOpts.Height)
		windowOpts.Position = &mygo.Point{X: x, Y: y}
	}

	w := mygo.NewWindow(windowOpts)
	app.AttachWindow(w)
	session := &nativeWindowSession{id: windowID, app: app, win: w, hidden: opts.Hidden}
	host.mu.Lock()
	host.windows[windowID] = session
	host.order = append(host.order, windowID)
	host.activeID = windowID
	host.mu.Unlock()

	w.OnFocus(func() {
		host.mu.Lock()
		host.activeID = windowID
		host.mu.Unlock()
	})
	w.OnReadyToShow(func() {
		if !opts.Hidden && !host.quitting {
			w.Show()
			w.Focus()
		}
	})
	w.OnClose(func(e *mygo.CloseEvent) {
		if host.quitting || host.smoke {
			return
		}
		if host.closeToTrayEnabled() && host.trayReady {
			e.PreventDefault()
			if session.app != nil && session.app.HasRunningTerminals() {
				go func() {
					res, err := mygo.Dialog.Message(mygo.MessageOptions{
						Parent:        w,
						Type:          mygo.MessageQuestion,
						Title:         host.t(i18n.DialogCloseRunningTitle),
						Message:       host.t(i18n.DialogCloseRunningBody),
						Buttons:       []string{host.t(i18n.DialogCloseAndHide), host.t(i18n.DialogKeepOpen)},
						DefaultButton: 0,
						CancelButton:  1,
					})
					if err != nil || res.Button != 0 {
						return
					}
					mygo.RunOnMain(func() {
						if w.IsDestroyed() {
							return
						}
						w.Hide()
						session.hidden = true
					})
				}()
				return
			}
			w.Hide()
			session.hidden = true
		}
	})
	w.OnClosed(func() {
		host.removeWindow(windowID)
	})
	return session
}

func (host *nativeHost) windowPosition(screenX, screenY, width, height int) (int, int) {
	x, y := screenX-240, screenY-24
	if len(host.windows) == 0 && x == 0 && y == 0 {
		return 0, 0
	}
	display := mygo.Screen.DisplayNearestPoint(mygo.Point{X: screenX, Y: screenY})
	wa := display.WorkArea
	if wa.Width > 0 && wa.Height > 0 {
		if x < wa.X {
			x = wa.X
		}
		if y < wa.Y {
			y = wa.Y
		}
		if x+width > wa.X+wa.Width {
			x = wa.X + wa.Width - width
		}
		if y+height > wa.Y+wa.Height {
			y = wa.Y + wa.Height - height
		}
		if x < wa.X {
			x = wa.X
		}
		if y < wa.Y {
			y = wa.Y
		}
	}
	return x, y
}

func (host *nativeHost) session(windowID string) *nativeWindowSession {
	host.mu.Lock()
	defer host.mu.Unlock()
	return host.windows[windowID]
}

func (host *nativeHost) activeSession() *nativeWindowSession {
	host.mu.Lock()
	id := host.activeID
	host.mu.Unlock()
	if id != "" {
		if s := host.session(id); s != nil {
			return s
		}
	}
	return host.lastSession()
}

func (host *nativeHost) lastSession() *nativeWindowSession {
	host.mu.Lock()
	defer host.mu.Unlock()
	for i := len(host.order) - 1; i >= 0; i-- {
		if s := host.windows[host.order[i]]; s != nil {
			return s
		}
	}
	return nil
}

func (host *nativeHost) showWindow(windowID string) {
	session := host.session(windowID)
	if session == nil || session.win == nil {
		return
	}
	if session.win.IsDestroyed() {
		host.removeWindow(windowID)
		return
	}
	if session.win.IsMinimized() {
		session.win.Restore()
	}
	session.win.Show()
	session.win.Focus()
	session.hidden = false
	host.mu.Lock()
	host.activeID = windowID
	host.mu.Unlock()
}

func (host *nativeHost) showOrCreateWindow() {
	if session := host.activeSession(); session != nil {
		host.showWindow(session.id)
		return
	}
	host.createWindowAndOpen()
}

func (host *nativeHost) createWindowAndOpen() {
	host.createWindowWithCallback(nil)
}

func (host *nativeHost) openSettingsFromTray() {
	host.withActiveWindow(func(session *nativeWindowSession) {
		host.showWindow(session.id)
		if session.app != nil {
			session.app.OpenSettings()
		}
	})
}

func (host *nativeHost) withActiveWindow(fn func(*nativeWindowSession)) {
	if session := host.activeSession(); session != nil {
		fn(session)
		return
	}
	host.createWindowWithCallback(fn)
}

func (host *nativeHost) createWindowWithCallback(fn func(*nativeWindowSession)) {
	if host.client == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		win, err := host.client.CreateWindow(ctx, nil, "")
		if err != nil {
			log.Printf("Zeta Terminal: create window: %v", err)
			return
		}
		host.post(func() {
			screenX, screenY := 0, 0
			if active := host.activeSession(); active != nil && active.win != nil {
				b := active.win.Bounds()
				screenX = b.X + 48
				screenY = b.Y + 48
			}
			session := host.openWindow(win.OID, openWindowOptions{
				ScreenX: screenX, ScreenY: screenY,
			})
			if session != nil && fn != nil {
				fn(session)
			}
		})
	}()
}

func (host *nativeHost) openWindowAt(windowID string, screenX, screenY int) {
	host.openWindow(windowID, openWindowOptions{ScreenX: screenX, ScreenY: screenY})
}

func (host *nativeHost) destroyWindow(windowID string) {
	host.mu.Lock()
	session := host.windows[windowID]
	if session == nil {
		host.mu.Unlock()
		return
	}
	delete(host.windows, windowID)
	host.removeOrderLocked(windowID)
	if host.activeID == windowID {
		host.activeID = ""
		if len(host.order) > 0 {
			host.activeID = host.order[len(host.order)-1]
		}
	}
	host.mu.Unlock()
	host.closeSession(session, true)
	host.maybeQuitWhenEmpty()
}

func (host *nativeHost) removeWindow(windowID string) {
	host.mu.Lock()
	session := host.windows[windowID]
	delete(host.windows, windowID)
	host.removeOrderLocked(windowID)
	if host.activeID == windowID {
		host.activeID = ""
		if len(host.order) > 0 {
			host.activeID = host.order[len(host.order)-1]
		}
	}
	host.mu.Unlock()
	host.closeSession(session, false)
	host.maybeQuitWhenEmpty()
}

func (host *nativeHost) removeOrderLocked(windowID string) {
	for i, id := range host.order {
		if id == windowID {
			host.order = append(host.order[:i], host.order[i+1:]...)
			return
		}
	}
}

func (host *nativeHost) closeSession(session *nativeWindowSession, destroy bool) {
	if session == nil {
		return
	}
	host.mu.Lock()
	if session.closed {
		host.mu.Unlock()
		return
	}
	session.closed = true
	host.mu.Unlock()
	if session.app != nil {
		session.app.Close()
	}
	if destroy && session.win != nil && !session.win.IsDestroyed() {
		session.win.Destroy()
	}
}

func (host *nativeHost) maybeQuitWhenEmpty() {
	if host.quitting || host.smoke {
		return
	}
	host.mu.Lock()
	empty := len(host.windows) == 0
	host.mu.Unlock()
	if empty && !host.trayReady {
		mygo.App.Quit()
	}
}

func (host *nativeHost) quit() {
	if host.quitting {
		return
	}
	host.quitting = true
	mygo.App.Quit()
}

func (host *nativeHost) stop() {
	if host.tray != nil {
		host.tray.Destroy()
		host.tray = nil
		host.trayReady = false
	}
	host.mu.Lock()
	sessions := make([]*nativeWindowSession, 0, len(host.windows))
	for _, s := range host.windows {
		sessions = append(sessions, s)
	}
	host.windows = make(map[string]*nativeWindowSession)
	host.order = nil
	host.mu.Unlock()
	for _, session := range sessions {
		host.closeSession(session, false)
	}
}
