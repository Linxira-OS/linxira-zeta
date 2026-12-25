// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os/exec"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

// agentsRailTimeout bounds the `pages open` discovery read. The CLI probes the
// registered serve over loopback only; it never starts or owns a serve.
const agentsRailTimeout = 10 * time.Second

// agentsRail is the native dock's view of the registered `zetacode serve`
// resume page. One WebView is reused across rediscoveries so a serve restart
// on another port reloads in place instead of stacking native views.
type agentsRail struct {
	loading *ui.Signal[bool]
	problem *ui.Signal[i18n.Key]
	pageURL *ui.Signal[string]
	origin  *ui.Signal[string]

	// view and viewURL are main-thread owned, created the first time the dock
	// discovers a page with a window attached.
	view    *mygo.WebView
	viewURL string
	seq     uint64
}

func newAgentsRail() *agentsRail {
	return &agentsRail{
		loading: ui.NewSignal(false),
		problem: ui.NewSignal(i18n.Key("")),
		pageURL: ui.NewSignal(""),
		origin:  ui.NewSignal(""),
	}
}

// servePageResult mirrors `zetacode pages open <name> --print --json`.
type servePageResult struct {
	URL    string `json:"url"`
	Opened bool   `json:"opened"`
}

// parseServePageOutput accepts the CLI's JSON object or its bare URL line.
// Empty output means there was no page to report (the rail renders the
// start-serve state); malformed output is an error.
func parseServePageOutput(raw []byte) (string, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return "", nil
	}
	if trimmed[0] == '{' {
		var result servePageResult
		if err := json.Unmarshal(trimmed, &result); err != nil {
			return "", fmt.Errorf("invalid `pages open` output: %w", err)
		}
		pageURL := strings.TrimSpace(result.URL)
		if pageURL == "" {
			return "", errors.New("`pages open` output has no url")
		}
		if err := validateServePageURL(pageURL); err != nil {
			return "", err
		}
		return pageURL, nil
	}
	if bytes.ContainsAny(trimmed, "\r\n") {
		return "", errors.New("`pages open` output is not a single URL")
	}
	pageURL := string(trimmed)
	if err := validateServePageURL(pageURL); err != nil {
		return "", err
	}
	return pageURL, nil
}

func validateServePageURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid agents page URL: %w", err)
	}
	if u.Scheme == "" || u.Host == "" {
		return fmt.Errorf("invalid agents page URL %q", raw)
	}
	return nil
}

// railEmbedURL is the shell's rail-entry guard: HTTP(S) on a loopback host,
// never userinfo, no caller-supplied embed/hostOrigin, and `embed=rail` for
// the page's rail variant. Non-loopback serve targets are rejected in this
// slice; remote endpoints and their device auth are a separate decision.
func railEmbedURL(pageURL string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(pageURL))
	if err != nil {
		return "", fmt.Errorf("invalid agents page URL: %w", err)
	}
	switch u.Scheme {
	case "http", "https":
	default:
		return "", fmt.Errorf("agents page URL scheme %q is not http or https", u.Scheme)
	}
	if u.User != nil {
		return "", errors.New("agents page URL must not carry userinfo")
	}
	if !isLoopbackHost(u.Hostname()) {
		return "", fmt.Errorf("agents page host %q is not loopback", u.Hostname())
	}
	query := u.Query()
	query.Del("embed")
	query.Del("hostOrigin")
	query.Set("embed", "rail")
	u.RawQuery = query.Encode()
	return u.String(), nil
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// serveOrigin reduces a discovered page URL to scheme://host[:port], the only
// origin the dock's WebView may navigate into.
func serveOrigin(pageURL string) string {
	u, err := url.Parse(pageURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// agentsRailNavigationAllowed keeps the dock's WebView on the discovered
// serve origin and inside the pages surface.
func agentsRailNavigationAllowed(origin, rawURL string) bool {
	base, err := url.Parse(origin)
	if err != nil || base.Scheme == "" || base.Host == "" {
		return false
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	if !strings.EqualFold(u.Scheme, base.Scheme) || !strings.EqualFold(u.Host, base.Host) {
		return false
	}
	return u.Path == "/pages" || strings.HasPrefix(u.Path, "/pages/")
}

// agentsRailCommand builds `zetacode pages open resume --print --json`. The
// CLI resolves the registered serve in ~/.zeta; MyGo only reads its output.
func agentsRailCommand(ctx context.Context) *exec.Cmd {
	cmd := exec.CommandContext(ctx, remoteCLIPath(), "pages", "open", "resume", "--print", "--json")
	cmd.WaitDelay = 2 * time.Second
	hideDatabaseWindow(cmd)
	return cmd
}

// runServePagesCLI is replaceable in tests.
var runServePagesCLI = func(ctx context.Context) ([]byte, error) {
	cmd := agentsRailCommand(ctx)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		if ctx.Err() != nil {
			return nil, errors.New("zetacode pages timed out")
		}
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return nil, errors.New(msg)
		}
		return nil, err
	}
	return out, nil
}

func (a *App) toggleAgentsRail() {
	if a.agentsPaneOpen == nil {
		return
	}
	if a.agentsPaneOpen.Peek() {
		a.agentsPaneOpen.Set(false)
		return
	}
	// The Agents and Git docks share the right edge; keep only one open so
	// neither squeezes the canvas below the 760 px window minimum.
	if a.gitPaneOpen != nil {
		a.gitPaneOpen.Set(false)
	}
	a.agentsPaneOpen.Set(true)
	a.loadAgentsRail()
}

// loadAgentsRail rediscovers the registered serve page every time the dock
// opens or refreshes. A failure is rendered as one localized state; the CLI's
// own bilingual stderr is never shown.
func (a *App) loadAgentsRail() {
	r := a.agentsRail
	if r == nil {
		return
	}
	r.seq++
	seq := r.seq
	r.problem.Set("")
	r.loading.Set(true)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), agentsRailTimeout)
		defer cancel()
		raw, err := runServePagesCLI(ctx)
		var pageURL string
		if err == nil {
			pageURL, err = parseServePageOutput(raw)
		}
		var embedURL, origin string
		if err == nil && pageURL != "" {
			embedURL, err = railEmbedURL(pageURL)
			if err == nil {
				origin = serveOrigin(embedURL)
			}
		}
		a.post(func() {
			if r.seq != seq {
				return
			}
			r.loading.Set(false)
			if err != nil {
				r.problem.Set(i18n.AgentsRailUnavailable)
				r.pageURL.Set("")
				r.origin.Set("")
				return
			}
			if pageURL == "" {
				r.pageURL.Set("")
				r.origin.Set("")
				return
			}
			r.pageURL.Set(embedURL)
			r.origin.Set(origin)
			a.showAgentsRail(embedURL)
		})
	}()
}

// showAgentsRail loads the discovered page into the dock's single WebView.
// The view is created once and reused; a changed origin reloads in place.
func (a *App) showAgentsRail(pageURL string) {
	r := a.agentsRail
	if r == nil || a.Win == nil {
		return
	}
	if r.view == nil {
		view, err := a.Win.NewWebView(mygo.WebViewOptions{
			Page: mygo.PageOptions{
				Untrusted: true,
				DevTools:  mygo.DevToolsDisabled,
			},
		})
		if err != nil {
			r.problem.Set(i18n.AgentsRailUnavailable)
			return
		}
		r.view = view
		a.attachAgentsRailView(view)
	}
	if r.viewURL == pageURL {
		return
	}
	if err := r.view.Page().LoadURL(pageURL); err != nil {
		r.problem.Set(i18n.AgentsRailUnavailable)
		return
	}
	r.viewURL = pageURL
}

// attachAgentsRailView applies the untrusted-page guards the browser manager
// uses: no permissions, no downloads, no window.open, and navigation only
// inside the discovered serve origin's pages surface.
func (a *App) attachAgentsRailView(view *mygo.WebView) {
	page := view.Page()
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		origin := ""
		if a.agentsRail != nil {
			origin = a.agentsRail.origin.Peek()
		}
		if !agentsRailNavigationAllowed(origin, e.URL) {
			e.PreventDefault()
		}
	})
}

// openAgentsRailInBrowser is the fallback when a native WebView is not
// available (no attached window or a failed view creation).
func (a *App) openAgentsRailInBrowser() {
	r := a.agentsRail
	if r == nil {
		return
	}
	pageURL := r.pageURL.Peek()
	if pageURL == "" || !ui.SafeToOpen(pageURL) {
		return
	}
	_ = mygo.Shell.OpenExternal(pageURL)
}
