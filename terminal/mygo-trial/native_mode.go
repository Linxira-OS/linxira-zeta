// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/shell"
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
	mygo.App.SetName("Zeta Terminal")
	mygo.App.SetPath(mygo.PathUserData, filepath.Join(profile, "webview"))
	mygo.App.SetPath(mygo.PathCache, filepath.Join(profile, "cache"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(profile, "logs"))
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
	b, err := startBackend(ctx, backendPath, dist, profile)
	cancel()
	if err != nil {
		return err
	}
	defer b.close()
	client := wavesrv.NewClient(b.web, b.ws, b.key)
	app := shell.NewApp(client)
	app.StorageDir = filepath.Join(profile, "state")
	app.HomeDir = filepath.Join(profile, "home")
	app.CDPEndpoint = cdpEndpoint

	var smokeErr <-chan error
	mygo.App.WhenReady(func() {
		opts := mygo.WindowOptions{
			Title: "Zeta Terminal", Width: 1180, Height: 780, Hidden: smoke,
			Content: ui.View(app.View),
		}
		if nativeTitlebar {
			opts.TitleBarStyle = mygo.TitleBarHidden
			opts.TitleBarHeight = 33
		}
		w := mygo.NewWindow(opts)
		app.AttachWindow(w)
		w.OnReadyToShow(w.Show)
		w.OnClosed(func() {
			app.Close()
			mygo.App.Quit()
		})
		if smoke {
			result := make(chan error, 1)
			smokeErr = result
			go func() {
				waitCtx, waitCancel := context.WithTimeout(context.Background(), 15*time.Second)
				defer waitCancel()
				if err := app.WaitReady(waitCtx); err != nil {
					result <- fmt.Errorf("native UI did not load the workspace: %w", err)
				} else {
					log.Print("MyGo native smoke passed: workspace snapshot loaded")
					result <- nil
				}
				mygo.RunOnMain(mygo.App.Quit)
			}()
		}
	})
	stopped := make(chan struct{})
	defer close(stopped)
	go func() {
		select {
		case <-b.done:
			mygo.RunOnMain(mygo.App.Quit)
		case <-stopped:
		}
	}()
	if err := mygo.App.Run(); err != nil {
		return err
	}
	select {
	case <-b.done:
		return fmt.Errorf("wavesrv stopped while the native UI was open: %v", b.exitErr)
	case err := <-smokeErr:
		return err
	default:
		if smoke {
			return errors.New("MyGo exited before the native smoke completed")
		}
		return nil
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
