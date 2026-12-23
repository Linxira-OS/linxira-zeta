// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/egoist/mygo"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// runNative starts the native MyGo Go UI host. The system WebView is only
// created lazily for browser blocks and TSP web surfaces.
func runNative(dist, profile string, smoke bool, nativeTitlebar bool) error {
	if dist == "" {
		dist = defaultDistNative()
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
	var err error
	dist, err = filepath.Abs(dist)
	if err != nil {
		return err
	}
	backendPath, err := wavesrvPath(dist)
	if err != nil {
		return err
	}
	profile, err = prepareProfile(profile)
	if err != nil {
		return err
	}
	_ = nativeTitlebar // custom title bar is always used; flag kept for CLI compatibility
	mygo.App.SetName("Zeta Terminal")
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(profile, "webview"))
	mygo.App.SetPath(mygo.PathCache, filepath.Join(profile, "cache"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(profile, "logs"))
	// No native menu bar: the in-window chrome, tray and shortcuts own commands.
	mygo.App.SetMenu(nil)
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}
	// WebView2 supports CDP for the agent browser tool. Preserve explicit
	// browser arguments, and only advertise an internal endpoint when the
	// host actually knows a reachable port. Linux WebKitGTK has no CDP, so
	// ZETA_TERMINAL_CDP_URL is set empty and the guest uses the external
	// Chromium/CDP fallback.
	cdpEndpoint, err := configureNativeCDP(profile)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	b, err := startBackendWithAgentDir(ctx, backendPath, dist, profile, os.Getenv("ZETA_TRIAL_AGENT_DIR"))
	cancel()
	if err != nil {
		return err
	}
	defer b.close()
	client := wavesrv.NewClient(b.web, b.ws, b.key)
	host := newNativeHost(client, filepath.Join(profile, "state"), filepath.Join(profile, "home"), cdpEndpoint)
	host.SetBackendControl(
		// Refresh: re-read the backend view/config without restarting wavesrv.
		func() error {
			host.withActiveWindow(func(session *nativeWindowSession) {
				if session.app != nil {
					session.app.RefreshAsync()
				}
			})
			return nil
		},
		// Restart: relaunch the host, which brings wavesrv up again with its
		// current dist/profile and closes this UI cleanly.
		func() error {
			host.quitting = true
			mygo.App.Relaunch(os.Args[1:]...)
			return nil
		},
		// Stop: close wavesrv, then the host. The profile remains intact.
		func() error {
			b.close()
			host.quitting = true
			mygo.App.Quit()
			return nil
		},
	)

	mygo.App.OnBeforeQuit(func(_ *mygo.QuitEvent) {
		host.quitting = true
	})
	mygo.App.OnQuitCanceled(func() {
		host.quitting = false
	})
	mygo.App.OnWindowAllClosed(func() {
		if !host.trayReady {
			mygo.App.Quit()
		}
	})
	mygo.App.OnQuit(func() {
		if host.tray != nil {
			host.tray.Destroy()
			host.tray = nil
			host.trayReady = false
		}
	})
	mygo.App.OnSecondInstance(func(_ []string, _ string) {
		host.showOrCreateWindow()
	})

	var smokeCh chan error
	if smoke {
		smokeCh = make(chan error, 1)
	}
	mygo.App.WhenReady(func() {
		host.start(smoke, smokeCh)
	})
	stopped := make(chan struct{})
	defer close(stopped)
	go func() {
		select {
		case <-b.done:
			host.post(func() {
				host.quitting = true
				mygo.App.Quit()
			})
		case <-stopped:
		}
	}()
	runErr := mygo.App.Run()
	host.stop()
	if runErr != nil {
		return runErr
	}
	if host.startErr != nil {
		return host.startErr
	}
	select {
	case <-b.done:
		return fmt.Errorf("wavesrv stopped while the native UI was open: %v", b.exitErr)
	default:
	}
	if smoke {
		select {
		case err := <-smokeCh:
			if err != nil {
				return err
			}
			if host.startErr != nil {
				return host.startErr
			}
			return nil
		default:
			if host.startErr != nil {
				return host.startErr
			}
			return errors.New("MyGo exited before the native smoke completed")
		}
	}
	return nil
}

// findBundledZetacode returns the matching CLI shipped beside the host
// executable, when present. Packaged Zeta Terminal puts zetacode beside
// zeta-terminal so model discovery never falls back to a system wrapper.
func findBundledZetacode(hostExe string) string {
	if hostExe == "" {
		return ""
	}
	dir := filepath.Dir(hostExe)
	for _, name := range []string{"zetacode", "zetacode.exe"} {
		candidate := filepath.Join(dir, name)
		if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
			return candidate
		}
	}
	return ""
}

func preferBundledZetacode() {
	if os.Getenv("ZETACODE_PATH") != "" {
		return
	}
	exe, err := os.Executable()
	if err != nil {
		return
	}
	if bundled := findBundledZetacode(exe); bundled != "" {
		_ = os.Setenv("ZETACODE_PATH", bundled)
	}
}

func defaultDistNative() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	dir := filepath.Dir(exe)
	for _, candidate := range []string{filepath.Join(dir, "dist"), dir} {
		if wavesrvPathOK(candidate) {
			return candidate
		}
	}
	return ""
}

func wavesrvPathOK(dist string) bool {
	_, err := wavesrvPath(dist)
	return err == nil
}
