// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// BrowserSurfaceSpec is one web block tab hosted by the system web view
// (WebView2 on Windows, WebKitGTK on Linux). Coordinates are CSS/DIP pixels
// relative to the window content area.
type BrowserSurfaceSpec struct {
	ID        string  `json:"id"`
	URL       string  `json:"url"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	Width     float64 `json:"width"`
	Height    float64 `json:"height"`
	Visible   bool    `json:"visible"`
	Zoom      float64 `json:"zoom,omitempty"`
	UserAgent string  `json:"userAgent,omitempty"`
}

// BrowserSurfaceEvent is sent to the renderer for navigation and lifecycle
// changes inside a native browser surface.
type BrowserSurfaceEvent struct {
	SurfaceID string `json:"surfaceId"`
	Type      string `json:"type"`
	URL       string `json:"url,omitempty"`
	Title     string `json:"title,omitempty"`
	Error     string `json:"error,omitempty"`
}

// BrowserEngineInfo describes the borrowed system web engine.
type BrowserEngineInfo struct {
	Engine    string `json:"engine"`
	Name      string `json:"name"`
	Available bool   `json:"available"`
	Platform  string `json:"platform"`
}

var browserSurfaceEvent = mygo.NewEvent[BrowserSurfaceEvent]("zeta:browser-surface")

type browserSurface struct {
	id        string
	view      *mygo.WebView
	x         *ui.Signal[float64]
	y         *ui.Signal[float64]
	width     *ui.Signal[float64]
	height    *ui.Signal[float64]
	visible   *ui.Signal[bool]
	url       string
	userAgent string
}

// newTrialHost creates the bridge between the React renderer and the native
// window/browser surfaces. Native UI signals are created once, before the
// window is made (see main.run).
func newTrialHost(backend *backend, launch string) *trialHost {
	return &trialHost{
		backend:     backend,
		launch:      launch,
		appView:     ui.NewSignal[*mygo.WebView](nil),
		surfaceList: ui.NewSignalFunc[[]*browserSurface](nil, nil),
		surfaces:    map[string]*browserSurface{},
	}
}

// view builds the native window content: the React renderer as the base web
// view, with each active browser surface layered on top at its DOM rect.
func (h *trialHost) view() {
	ui.Column().
		Style(s.Width(s.Fill), s.Height(s.Fill), s.Align(s.Stretch)).
		Children(func() {
			ui.Dynamic(func() {
				if v := h.appView.Get(); v != nil {
					ui.WebView(v).Style(s.Width(s.Fill), s.Height(s.Fill))
				}
			})
			ui.For(h.surfaceList, func(b *browserSurface) string { return b.id }, func(b *browserSurface) {
				ui.WebView(b.view).
					Style(s.Dynamic(func() s.Attr {
						return s.Of(
							s.Position(s.Absolute),
							s.Left(b.x.Get()),
							s.Top(b.y.Get()),
							s.Width(b.width.Get()),
							s.Height(b.height.Get()),
						)
					})).
					Hidden(func() bool {
						return !b.visible.Get() || b.width.Get() <= 0 || b.height.Get() <= 0
					})
			})
		})
}

func browserEngineInfo() BrowserEngineInfo {
	engine, name := "unknown", "System WebView"
	switch runtime.GOOS {
	case "windows":
		engine, name = "webview2", "Microsoft Edge WebView2 Runtime"
	case "linux":
		engine, name = "webkitgtk", "WebKitGTK (system)"
	case "darwin":
		engine, name = "wkwebview", "WKWebView (system)"
	}
	return BrowserEngineInfo{
		Engine:    engine,
		Name:      name,
		Available: mygo.WebViewAvailable(),
		Platform:  runtime.GOOS,
	}
}

func (h *trialHost) BrowserEngineInfo(ctx context.Context) (BrowserEngineInfo, error) {
	if _, err := h.caller(ctx); err != nil {
		return BrowserEngineInfo{}, err
	}
	return browserEngineInfo(), nil
}

func validateBrowserURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("browser surface url is empty")
	}
	if raw == "about:blank" {
		return raw, nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", errors.New("only HTTP(S) URLs or about:blank can open in a Terminal browser surface")
	}
	return u.String(), nil
}

func normalizeZoom(zoom float64) float64 {
	if zoom < 0.1 {
		return 1
	}
	if zoom > 5 {
		return 5
	}
	return zoom
}

func (h *trialHost) UpdateBrowserSurface(ctx context.Context, spec BrowserSurfaceSpec) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	spec.ID = strings.TrimSpace(spec.ID)
	if spec.ID == "" {
		return errors.New("browser surface id is required")
	}
	surface := h.surfaces[spec.ID]
	if surface == nil {
		// Hiding a surface that was never created is harmless.
		if strings.TrimSpace(spec.URL) == "" {
			return nil
		}
		target, err := validateBrowserURL(spec.URL)
		if err != nil {
			return err
		}
		zoom := normalizeZoom(spec.Zoom)
		userAgent := strings.TrimSpace(spec.UserAgent)
		view, err := h.win.NewWebView(mygo.WebViewOptions{
			Page: mygo.PageOptions{
				Untrusted:   true,
				DevTools:    mygo.DevToolsDisabled,
				ZoomFactor:  zoom,
				UserAgent:   userAgent,
			},
		})
		if err != nil {
			return fmt.Errorf("create browser surface: %w", err)
		}
		surface = &browserSurface{
			id:        spec.ID,
			view:      view,
			x:         ui.NewSignal(0.0),
			y:         ui.NewSignal(0.0),
			width:     ui.NewSignal(0.0),
			height:    ui.NewSignal(0.0),
			visible:   ui.NewSignal(false),
			url:       target,
			userAgent: userAgent,
		}
		page := view.Page()
		h.attachBrowserSurface(surface)
		if err := page.LoadURL(target); err != nil {
			view.Destroy()
			return fmt.Errorf("load browser surface: %w", err)
		}
		h.surfaces[spec.ID] = surface
		h.surfaceList.Update(func(list []*browserSurface) []*browserSurface {
			next := make([]*browserSurface, 0, len(list)+1)
			next = append(next, list...)
			return append(next, surface)
		})
		h.emitBrowserSurface(surface, BrowserSurfaceEvent{
			SurfaceID: surface.id,
			Type:      "load-start",
			URL:       target,
		})
	} else if strings.TrimSpace(spec.URL) != "" {
		target, err := validateBrowserURL(spec.URL)
		if err != nil {
			return err
		}
		if target != surface.url {
			if err := surface.view.Page().LoadURL(target); err != nil {
				return fmt.Errorf("navigate browser surface: %w", err)
			}
			surface.url = target
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "load-start",
				URL:       target,
			})
		}
	}

	surface.x.Set(clampCoord(spec.X))
	surface.y.Set(clampCoord(spec.Y))
	surface.width.Set(clampCoord(spec.Width))
	surface.height.Set(clampCoord(spec.Height))
	surface.visible.Set(spec.Visible && spec.Width > 0 && spec.Height > 0)
	if spec.Zoom > 0 {
		surface.view.Page().SetZoomFactor(normalizeZoom(spec.Zoom))
	}
	if ua := strings.TrimSpace(spec.UserAgent); ua != surface.userAgent {
		surface.userAgent = ua
		surface.view.Page().SetUserAgent(ua)
	}
	return nil
}

func clampCoord(v float64) float64 {
	if v < 0 {
		return 0
	}
	return v
}

func (h *trialHost) BrowserCommand(ctx context.Context, id string, command string) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	surface := h.surfaces[strings.TrimSpace(id)]
	if surface == nil {
		return fmt.Errorf("unknown browser surface %q", id)
	}
	page := surface.view.Page()
	switch strings.TrimSpace(command) {
	case "back":
		page.GoBack()
	case "forward":
		page.GoForward()
	case "reload":
		h.emitBrowserSurface(surface, BrowserSurfaceEvent{SurfaceID: surface.id, Type: "load-start", URL: surface.url})
		page.Reload()
	case "reload-ignore-cache":
		h.emitBrowserSurface(surface, BrowserSurfaceEvent{SurfaceID: surface.id, Type: "load-start", URL: surface.url})
		page.ReloadIgnoringCache()
	case "stop":
		page.Stop()
	default:
		return fmt.Errorf("unknown browser command %q", command)
	}
	return nil
}

func (h *trialHost) FocusBrowserSurface(ctx context.Context, id string) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	surface := h.surfaces[strings.TrimSpace(id)]
	if surface == nil {
		return nil
	}
	surface.view.Focus()
	return nil
}

// closeAllBrowserSurfaces drops every native browser view. Called when the
// app renderer reloads, because the new React instance recreates the surfaces
// it owns and stale native views must not stay above the new page.
func (h *trialHost) closeAllBrowserSurfaces() {
	if len(h.surfaces) == 0 {
		return
	}
	for id, surface := range h.surfaces {
		delete(h.surfaces, id)
		surface.view.Destroy()
	}
	h.surfaceList.Set(nil)
}

func (h *trialHost) CloseBrowserSurface(ctx context.Context, id string) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	id = strings.TrimSpace(id)
	surface := h.surfaces[id]
	if surface == nil {
		return nil
	}
	delete(h.surfaces, id)
	h.surfaceList.Update(func(list []*browserSurface) []*browserSurface {
		next := make([]*browserSurface, 0, len(list))
		for _, item := range list {
			if item == surface {
				continue
			}
			next = append(next, item)
		}
		return next
	})
	surface.view.Destroy()
	return nil
}

func (h *trialHost) attachBrowserSurface(surface *browserSurface) {
	page := surface.view.Page()
	page.OnDidNavigate(func(rawURL string) {
		mygo.RunOnMain(func() {
			if rawURL == "" {
				return
			}
			surface.url = rawURL
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "navigated",
				URL:       rawURL,
			})
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "load-end",
				URL:       rawURL,
			})
		})
	})
	page.OnPageTitleUpdated(func(e *mygo.TitleEvent) {
		e.PreventDefault()
		title := e.Title
		mygo.RunOnMain(func() {
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "title",
				Title:     title,
			})
		})
	})
	page.OnDidFinishLoad(func() {
		mygo.RunOnMain(func() {
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "load-end",
				URL:       surface.url,
			})
		})
	})
	page.OnDidFailLoad(func(err *mygo.LoadError) {
		if err == nil {
			return
		}
		mygo.RunOnMain(func() {
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "fail",
				URL:       surface.url,
				Error:     err.Description,
			})
		})
	})
	page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		rawURL := req.URL
		mygo.RunOnMain(func() {
			h.emitBrowserSurface(surface, BrowserSurfaceEvent{
				SurfaceID: surface.id,
				Type:      "new-window",
				URL:       rawURL,
			})
		})
		return nil
	})
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if _, err := validateBrowserURL(e.URL); err != nil {
			e.PreventDefault()
		}
	})
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
}

func (h *trialHost) emitBrowserSurface(surface *browserSurface, event BrowserSurfaceEvent) {
	if h.win == nil || h.win.IsDestroyed() {
		return
	}
	if event.SurfaceID == "" {
		event.SurfaceID = surface.id
	}
	_ = browserSurfaceEvent.Emit(h.win, event)
}
