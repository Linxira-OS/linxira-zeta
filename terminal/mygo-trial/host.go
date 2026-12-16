// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
)

type trialHost struct {
	backend     *backend
	launch      string
	browsers    map[int]*mygo.Window
	win         *mygo.Window
	appView     *ui.Signal[*mygo.WebView]
	surfaceList *ui.Signal[[]*browserSurface]
	surfaces    map[string]*browserSurface
}

// OpenBrowser opens a managed browser window for a web block. The window is
// owned by Terminal, not the user's browser; it is a viewer, not the
// automation target.
func (h *trialHost) OpenBrowser(ctx context.Context, raw string) (int, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return 0, errors.New("only HTTP(S) URLs can open in a Terminal browser window")
	}
	return h.openWindow(u.Host, u.String()), nil
}

// OpenLocalFile shows a local file (PDF, image, Office export) in a managed
// Terminal window, so the shell still owns the surface.
func (h *trialHost) OpenLocalFile(ctx context.Context, raw string) (int, error) {
	abs, err := filepath.Abs(raw)
	if err != nil {
		return 0, err
	}
	info, err := os.Stat(abs)
	if err != nil || !info.Mode().IsRegular() {
		return 0, errors.New("only regular local files can open in a Terminal window")
	}
	return h.openWindow(filepath.Base(abs), fileURL(abs)), nil
}

func (h *trialHost) openWindow(title, target string) int {
	w := mygo.NewWindow(mygo.WindowOptions{
		Title: title, URL: target, Width: 1100, Height: 800,
		Page: mygo.PageOptions{Untrusted: true, DevTools: mygo.DevToolsDisabled},
	})
	id := w.ID()
	if h.browsers == nil {
		h.browsers = make(map[int]*mygo.Window)
	}
	h.browsers[id] = w
	w.OnClosed(func() { delete(h.browsers, id) })
	return id
}

func fileURL(abs string) string {
	slash := filepath.ToSlash(abs)
	if !strings.HasPrefix(slash, "/") {
		slash = "/" + slash
	}
	return (&url.URL{Scheme: "file", Path: slash}).String()
}

func (h *trialHost) caller(ctx context.Context) (*mygo.Window, error) {
	p := mygo.CallerPage(ctx)
	w := mygo.CallerWindow(ctx)
	if p == nil || w == nil || !samePage(p.URL(), h.launch) {
		return nil, errors.New("not the trial renderer")
	}
	return w, nil
}

func (h *trialHost) InitialView(ctx context.Context) (initOptions, error) {
	if _, err := h.caller(ctx); err != nil {
		return initOptions{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	return h.backend.initialView(ctx)
}

func (h *trialHost) Log(ctx context.Context, text string) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	log.Printf("MyGo renderer: %.4096s", text)
	return nil
}

func (h *trialHost) Close(ctx context.Context) error {
	w, err := h.caller(ctx)
	if err == nil {
		w.Close()
	}
	return err
}

func (h *trialHost) OpenExternal(ctx context.Context, raw string) error {
	if _, err := h.caller(ctx); err != nil {
		return err
	}
	return openExternal(raw, h.launch)
}

func openExternal(raw, launch string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.User != nil {
		return errors.New("only HTTP(S) links can leave the trial window")
	}
	entry, _ := url.Parse(launch)
	if u.Hostname() == entry.Hostname() && u.Port() == entry.Port() {
		return errors.New("trial links cannot leave the trial window")
	}
	return mygo.Shell.OpenExternal(u.String())
}

type menuItem struct {
	ID      string     `json:"id"`
	Label   string     `json:"label"`
	Role    string     `json:"role"`
	Type    string     `json:"type"`
	Enabled *bool      `json:"enabled"`
	Visible *bool      `json:"visible"`
	Checked bool       `json:"checked"`
	Submenu []menuItem `json:"submenu"`
}

func (h *trialHost) ContextMenu(ctx context.Context, items []menuItem) (string, error) {
	w, err := h.caller(ctx)
	if err != nil {
		return "", err
	}
	var selected string
	var convert func([]menuItem) []*mygo.MenuItem
	convert = func(items []menuItem) []*mygo.MenuItem {
		menu := make([]*mygo.MenuItem, 0, len(items))
		for _, item := range items {
			if item.Visible != nil && !*item.Visible {
				continue
			}
			native := &mygo.MenuItem{Label: item.Label, Checked: item.Checked, Disabled: item.Enabled != nil && !*item.Enabled}
			switch item.Type {
			case "separator":
				native.Type = mygo.MenuItemSeparator
			case "submenu":
				native.Type = mygo.MenuItemSubmenu
			case "checkbox":
				native.Type = mygo.MenuItemCheckbox
			case "radio":
				native.Type = mygo.MenuItemRadio
			case "header":
				native.Disabled = true
			}
			if len(item.Submenu) != 0 {
				native.Submenu = convert(item.Submenu)
			}
			switch item.Role {
			case "cut", "copy", "paste", "selectAll":
				native.Role = mygo.MenuRole(item.Role)
			case "":
				native.Click = func(*mygo.MenuItem, *mygo.Window) { selected = item.ID }
			default:
				native.Disabled = true
			}
			menu = append(menu, native)
		}
		return menu
	}
	if menu := convert(items); len(menu) != 0 {
		mygo.NewMenu(menu).Popup(w)
	}
	return selected, nil
}

func (h *trialHost) SaveTextFile(ctx context.Context, name, text string) (bool, error) {
	w, err := h.caller(ctx)
	if err != nil {
		return false, err
	}
	name = filepath.Base(name)
	if !filepath.IsLocal(name) || name == "." {
		return false, fmt.Errorf("invalid export filename")
	}
	p, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: w, DefaultPath: name})
	if err != nil || p == "" {
		return false, err
	}
	if err := os.WriteFile(p, []byte(text), 0600); err != nil {
		return false, err
	}
	return true, nil
}
