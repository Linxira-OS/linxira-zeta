// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

//go:embed preload.js
var preloadScript string

var fullscreen = mygo.NewEvent[bool]("zeta:fullscreen")

func main() {
	dist := flag.String("dist", "", "Terminal build directory containing frontend/ and bin/ (default: <exe>/dist)")
	profile := flag.String("profile", "", "profile directory (default: the per-user zeta-terminal directory)")
	agentDir := flag.String("agent-dir", "", "trial-only: Zeta agent data directory whose sessions Resume should list (default: the user's ~/.zeta/agent store, shared with zetacode)")
	cli := flag.String("cli", "", "trial-only: zetacode executable agent panes launch (default: ZETACODE_PATH, else the bundled CLI, else PATH)")
	smoke := flag.Bool("smoke-test", false, "check window/workspace startup in a hidden window and exit")
	nativeTitlebar := flag.Bool("native-titlebar", false, "use MyGo's hidden title bar with native window controls")
	legacyWebView := flag.Bool("legacy-webview", false, "roll back to the P1 React renderer in a system WebView")
	flag.Parse()
	if dir := strings.TrimSpace(*agentDir); dir != "" {
		_ = os.Setenv("ZETA_TRIAL_AGENT_DIR", dir)
	}
	if path := strings.TrimSpace(*cli); path != "" {
		// Exported before preferBundledZetacode so -cli wins over the bundled
		// sidecar, and inherited by wavesrv so agent panes launch it too. wavesrv
		// runs with the trial profile as cwd, so pin an absolute path.
		if abs, err := filepath.Abs(path); err == nil {
			path = abs
		}
		_ = os.Setenv("ZETACODE_PATH", path)
	}
	preferBundledZetacode()
	var err error
	if *legacyWebView {
		err = run(*dist, *profile, *smoke, *nativeTitlebar)
	} else {
		err = runNative(*dist, *profile, *smoke, *nativeTitlebar)
	}
	if err != nil {
		log.Fatal(err)
	}
}

func run(dist, profile string, smoke, nativeTitlebar bool) error {
	if dist == "" {
		dist = defaultDist()
	}
	if dist == "" {
		return errors.New("cannot find the Terminal build: pass -dist or install dist/ beside the executable")
	}
	if profile == "" {
		var err error
		profile, err = defaultProfile()
		if err != nil {
			return err
		}
	}
	if runtime.GOOS != "linux" && runtime.GOOS != "windows" {
		return fmt.Errorf("MyGo trial is not supported on %s", runtime.GOOS)
	}
	if !mygo.WebViewAvailable() {
		return errors.New("MyGo cannot load the system WebView runtime")
	}
	dist, err := filepath.Abs(dist)
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(filepath.Join(dist, "frontend"))
	if err != nil {
		return err
	}
	defer root.Close()
	if info, err := root.Stat("index.html"); err != nil || !info.Mode().IsRegular() {
		return errors.New("-dist must contain frontend/index.html")
	}
	backendPath, err := wavesrvPath(dist)
	if err != nil {
		return err
	}
	profile, err = prepareProfile(profile)
	if err != nil {
		return err
	}
	mygo.App.SetName("Zeta Terminal")
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(profile, "webview"))
	mygo.App.SetPath(mygo.PathCache, filepath.Join(profile, "cache"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(profile, "logs"))
	if _, err := configureNativeCDP(profile); err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	b, err := startBackend(ctx, backendPath, dist, profile)
	if err != nil {
		return err
	}
	defer b.close()
	cancel()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	bridge := newBridge(ln.Addr().String(), randomKey(), root.FS(), b)
	server := &http.Server{
		Handler: bridge, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second,
		MaxHeaderBytes: 32 << 10,
	}
	defer server.Close()
	go func() {
		if err := server.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("MyGo renderer bridge: %v", err)
			mygo.App.Quit()
		}
	}()

	launch := bridge.origin + bridge.prefix + "/"
	platform := runtime.GOOS
	if platform == "windows" {
		platform = "win32"
	}
	config, err := json.Marshal(struct {
		Base, Platform, ConfigDir, DataDir, HomeDir string
	}{launch, platform, filepath.Join(profile, "config"), filepath.Join(profile, "data"), filepath.Join(profile, "home")})
	if err != nil {
		return err
	}
	host := newTrialHost(b, launch)
	mygo.BindAs("TrialHost", host)
	preloadSource := "const __zetaTrial = " + string(config) + ";\n" + preloadScript
	var loadErr error
	var smokeResult <-chan error
	mygo.App.WhenReady(func() {
		windowOptions := mygo.WindowOptions{
			Title: "Zeta Terminal", Width: 1180, Height: 780, Hidden: true,
			Content: ui.View(host.view),
			Page:    mygo.PageOptions{DevTools: mygo.DevToolsDisabled},
		}
		if nativeTitlebar {
			windowOptions.TitleBarStyle = mygo.TitleBarHidden
			windowOptions.TitleBarHeight = 33
		}
		w := mygo.NewWindow(windowOptions)
		host.win = w
		appView, err := w.NewWebView(mygo.WebViewOptions{
			Page: mygo.PageOptions{
				TrustedOrigins: []string{bridge.origin},
				DevTools:       mygo.DevToolsDisabled,
				PreloadScript:  preloadSource,
			},
		})
		if err != nil {
			loadErr = fmt.Errorf("cannot create the Terminal renderer web view: %w", err)
			mygo.App.Quit()
			return
		}
		host.appView.Set(appView)
		p := appView.Page()
		p.OnDOMReady(func() {
			mygo.RunOnMain(host.closeAllBrowserSurfaces)
		})
		p.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
		p.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
		p.SetWindowOpenHandler(func(r mygo.WindowOpenRequest) *mygo.WindowOptions {
			if r.UserInitiated {
				if err := openExternal(r.URL, launch); err != nil {
					log.Printf("MyGo external link: %v", err)
				}
			}
			return nil
		})
		p.OnWillNavigate(func(e *mygo.NavigateEvent) {
			if !samePage(e.URL, launch) {
				e.PreventDefault()
			}
		})
		p.OnDidFailLoad(func(*mygo.LoadError) {
			loadErr = errors.New("system WebView failed to load the Terminal renderer")
			mygo.App.Quit()
		})
		w.OnEnterFullScreen(func() { _ = fullscreen.Emit(w, true) })
		w.OnLeaveFullScreen(func() { _ = fullscreen.Emit(w, false) })
		w.OnReadyToShow(w.Show)
		if smoke {
			result := make(chan error, 1)
			smokeResult = result
			go func() {
				result <- checkRenderer(p)
				mygo.App.Quit()
			}()
		}
		w.OnClosed(mygo.App.Quit)
		if err := p.LoadURL(launch); err != nil {
			loadErr = errors.New("cannot open the Terminal renderer")
			mygo.App.Quit()
		}
	})
	stopped := make(chan struct{})
	defer close(stopped)
	go func() {
		select {
		case <-b.done:
			mygo.App.Quit()
		case <-stopped:
		}
	}()
	if err := mygo.App.Run(); err != nil {
		return err
	}
	if loadErr != nil {
		return loadErr
	}
	select {
	case <-b.done:
		return fmt.Errorf("wavesrv stopped while the trial was open: %v", b.exitErr)
	case err := <-smokeResult:
		return err
	default:
		if smoke {
			return errors.New("MyGo exited before the renderer smoke test completed")
		}
		return nil
	}
}

func checkRenderer(p *mygo.Page) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		ready, err := p.EvalContext(ctx, `return Boolean(window.globalWS?.open && document.querySelector('#main')?.firstElementChild && document.body.style.visibility !== 'hidden')`)
		if err == nil && ready == true {
			log.Print("MyGo smoke passed: React workspace mounted and wavesrv WebSocket connected")
			return nil
		}
		select {
		case <-ctx.Done():
			return errors.New("MyGo renderer did not mount with a connected wavesrv WebSocket")
		case <-ticker.C:
		}
	}
}

// defaultDist resolves the payload layout used by the packaged app: the host
// binary and dist/ sit beside each other. An installed layout that puts
// frontend/ directly beside the binary is accepted too.
func defaultDist() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	dir := filepath.Dir(exe)
	candidate := filepath.Join(dir, "dist")
	if info, err := os.Stat(filepath.Join(candidate, "frontend", "index.html")); err == nil && info.Mode().IsRegular() {
		return candidate
	}
	if info, err := os.Stat(filepath.Join(dir, "frontend", "index.html")); err == nil && info.Mode().IsRegular() {
		return dir
	}
	return ""
}

// defaultProfile keeps the host's config/data beside the existing
// zeta-terminal directories so a later Electron rollback still sees its own
// files untouched.
func defaultProfile() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "zeta-terminal", "mygo"), nil
}

func wavesrvPath(dist string) (string, error) {
	arch := runtime.GOARCH
	if arch == "amd64" {
		arch = "x64"
	}
	name := "wavesrv." + arch
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(dist, "bin", name)
	if info, err := os.Stat(bin); err != nil || !info.Mode().IsRegular() {
		return "", fmt.Errorf("missing wavesrv binary: %s", bin)
	}
	return bin, nil
}

const profileMarker = ".zeta-mygo-trial"
const markerContents = "Zeta Terminal MyGo trial profile\n"

func prepareProfile(profile string) (string, error) {
	abs, err := filepath.Abs(profile)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(abs, 0700); err != nil {
		return "", err
	}
	root, err := os.OpenRoot(abs)
	if err != nil {
		return "", err
	}
	defer root.Close()
	marker, err := fs.ReadFile(root.FS(), profileMarker)
	if errors.Is(err, fs.ErrNotExist) {
		entries, err := fs.ReadDir(root.FS(), ".")
		if err != nil {
			return "", err
		}
		if len(entries) != 0 {
			return "", errors.New("-profile must be empty or already initialized by the MyGo trial")
		}
		f, err := root.OpenFile(profileMarker, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return "", err
		}
		_, writeErr := f.WriteString(markerContents)
		if err := errors.Join(writeErr, f.Close()); err != nil {
			return "", err
		}
	} else if err != nil || string(marker) != markerContents {
		return "", errors.New("invalid MyGo trial profile marker")
	}
	for _, dir := range []string{"home", "config", "data", "webview", "cache", "logs", "appdata", "xdg-config", "xdg-data", "state", "agent"} {
		if err := root.Mkdir(dir, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			return "", err
		}
		st, err := root.Lstat(dir)
		if err != nil || !st.IsDir() {
			return "", fmt.Errorf("invalid trial profile directory: %s", dir)
		}
	}
	return abs, nil
}

func samePage(raw, launch string) bool {
	page, _, _ := strings.Cut(raw, "#")
	return page == launch
}
