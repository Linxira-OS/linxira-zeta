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
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// leftRailTimeout bounds the `pages open` discovery read. The CLI probes the
// registered serve over loopback only; it never starts or owns a serve.
const leftRailTimeout = 10 * time.Second

const (
	leftRailWidthTiled  = 280
	leftRailWidthStudio = 320
)

var leftRailCloseStyle = s.Of(
	s.Width(theme.ControlXS), s.Height(theme.ControlXS), s.Radius(theme.RadiusSM),
	s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center),
	s.Cursor(s.CursorPointer), s.NoShrink(true), s.TextColor(s.Palette.TextMuted),
	s.Hover(s.Background(s.Palette.SurfaceHover), s.TextColor(s.Palette.Text)),
	s.Pressed(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text)),
)

// leftRail is the Terminal-owned navigation rail. It always shows saved
// workspaces and the Zeta conversation list; Sidebar and Studio add the
// workspace's terminal tabs. One WebView is reused across rediscoveries so a
// serve restart on another port reloads in place instead of stacking native
// views.
type leftRail struct {
	loading *ui.Signal[bool]
	problem *ui.Signal[i18n.Key]
	pageURL *ui.Signal[string]
	origin  *ui.Signal[string]

	// view and viewURL are main-thread owned, created the first time the rail
	// discovers a page with a window attached.
	view    *mygo.WebView
	viewURL string
	seq     uint64
}

func newLeftRail() *leftRail {
	return &leftRail{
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
		return fmt.Errorf("invalid resume page URL: %w", err)
	}
	if u.Scheme == "" || u.Host == "" {
		return fmt.Errorf("invalid resume page URL %q", raw)
	}
	return nil
}

// railEmbedURL is the rail's entry guard: HTTP(S) on a loopback host, never
// userinfo, no caller-supplied embed/hostOrigin, and `embed=rail` for the
// page's rail variant. Non-loopback serve targets are rejected in this slice;
// remote endpoints and their device auth are a separate decision.
func railEmbedURL(pageURL string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(pageURL))
	if err != nil {
		return "", fmt.Errorf("invalid resume page URL: %w", err)
	}
	switch u.Scheme {
	case "http", "https":
	default:
		return "", fmt.Errorf("resume page URL scheme %q is not http or https", u.Scheme)
	}
	if u.User != nil {
		return "", errors.New("resume page URL must not carry userinfo")
	}
	if !isLoopbackHost(u.Hostname()) {
		return "", fmt.Errorf("resume page host %q is not loopback", u.Hostname())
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
// origin the rail's WebView may navigate into.
func serveOrigin(pageURL string) string {
	u, err := url.Parse(pageURL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// leftRailNavigationAllowed keeps the rail's WebView on the discovered serve
// origin and inside the pages surface.
func leftRailNavigationAllowed(origin, rawURL string) bool {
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

// leftRailPagesCommand builds `zetacode pages open resume --print --json`. The
// CLI resolves the registered serve in ~/.zeta; MyGo only reads its output.
func leftRailPagesCommand(ctx context.Context) *exec.Cmd {
	cmd := exec.CommandContext(ctx, remoteCLIPath(), "pages", "open", "resume", "--print", "--json")
	cmd.WaitDelay = 2 * time.Second
	hideDatabaseWindow(cmd)
	return cmd
}

// runServePagesCLI is replaceable in tests.
var runServePagesCLI = func(ctx context.Context) ([]byte, error) {
	cmd := leftRailPagesCommand(ctx)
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

// setLeftRailOpen opens or closes the rail. Opening loads the conversation
// list; closing in Sidebar or Studio paints Tiled again (effectiveLayout).
func (a *App) setLeftRailOpen(open bool) {
	if a == nil || a.leftRailOpen == nil {
		return
	}
	if a.leftRailOpen.Peek() == open {
		return
	}
	a.leftRailOpen.Set(open)
	if open {
		a.loadLeftRail()
	}
}

func (a *App) toggleLeftRail() {
	if a == nil || a.leftRailOpen == nil {
		return
	}
	a.setLeftRailOpen(!a.leftRailOpen.Peek())
}

// loadLeftRail rediscovers the registered serve page every time the rail
// opens or refreshes. A failure is rendered as one localized state; the CLI's
// own bilingual stderr is never shown.
func (a *App) loadLeftRail() {
	r := a.leftRail
	if r == nil {
		return
	}
	r.seq++
	seq := r.seq
	r.problem.Set("")
	r.loading.Set(true)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), leftRailTimeout)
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
				r.problem.Set(i18n.LeftRailConversationsUnavailable)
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
			a.showLeftRail(embedURL)
		})
	}()
}

// showLeftRail loads the discovered page into the rail's single WebView. The
// view is created once and reused; a changed origin reloads in place.
func (a *App) showLeftRail(pageURL string) {
	r := a.leftRail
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
			r.problem.Set(i18n.LeftRailConversationsUnavailable)
			return
		}
		r.view = view
		a.attachLeftRailView(view)
	}
	if r.viewURL == pageURL {
		return
	}
	if err := r.view.Page().LoadURL(pageURL); err != nil {
		r.problem.Set(i18n.LeftRailConversationsUnavailable)
		return
	}
	r.viewURL = pageURL
}

// attachLeftRailView applies the untrusted-page guards the browser manager
// uses: no permissions, no downloads, no window.open, and navigation only
// inside the discovered serve origin's pages surface.
func (a *App) attachLeftRailView(view *mygo.WebView) {
	page := view.Page()
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(mygo.WindowOpenRequest) *mygo.WindowOptions { return nil })
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		origin := ""
		if a.leftRail != nil {
			origin = a.leftRail.origin.Peek()
		}
		if !leftRailNavigationAllowed(origin, e.URL) {
			e.PreventDefault()
		}
	})
}

// openLeftRailInBrowser is the fallback when a native WebView is not
// available (no attached window or a failed view creation).
func (a *App) openLeftRailInBrowser() {
	r := a.leftRail
	if r == nil {
		return
	}
	pageURL := r.pageURL.Peek()
	if pageURL == "" || !ui.SafeToOpen(pageURL) {
		return
	}
	_ = mygo.Shell.OpenExternal(pageURL)
}

// renderLeftRail paints the layout-dependent navigation rail. Tiled shows
// saved workspaces and conversations; Sidebar and Studio add the workspace's
// terminal tabs, which then have no top-strip chrome.
func (a *App) renderLeftRail() {
	layout := a.effectiveLayout()
	width := leftRailWidthTiled
	if layout == layoutStudio {
		width = leftRailWidthStudio
	}
	ui.Column().Style(
		s.Width(s.Px(float32(width))), s.Height(s.Fill), s.MinHeight(s.Px(0)),
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(theme.PanelBg), s.NoShrink(true),
		s.BorderWidth(0, 0, 0, theme.Hairline), s.BorderColor(theme.BorderSubtle),
	).Role(ui.RoleNavigation).Label(a.t(i18n.LeftRailLabel)).Children(func() {
		ui.Row().Style(dockHeaderStyle).Children(func() {
			ui.Icon(widgets.Icons.Sidebar).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM),
				s.TextColor(s.Palette.Accent),
			)
			ui.Text(a.t(i18n.LeftRailTitle)).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			ui.Box().Style(s.Grow(1))
			widgets.CompactIconButton(widgets.Icons.Reload, a.t(i18n.LeftRailRefresh), a.loadLeftRail)
			widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() {
				a.setLeftRailOpen(false)
			})
		})
		ui.ScrollView().Style(
			s.Width(s.Fill), s.MaxHeight(s.Percent(55)), s.NoShrink(true),
		).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceSM, theme.SpaceXS),
				s.Gap(theme.SpaceXS), s.Align(s.Stretch),
			).Children(func() {
				a.renderLeftRailWorkspaces()
				if layout != layoutTiled {
					a.renderLeftRailTerminalTabs()
				}
			})
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceSM, theme.SpaceXS, theme.SpaceSM),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
		).Children(func() {
			widgets.SectionLabel(a.t(i18n.LeftRailConversationsSection))
		})
		a.renderLeftRailConversations()
	})
}

func (a *App) renderLeftRailWorkspaces() {
	snap := a.Snapshot.Get()
	workspaces := a.Workspaces.Get()
	currentID := ""
	if snap != nil {
		currentID = snap.WorkspaceID
	}
	widgets.SectionLabel(a.t(i18n.LeftRailWorkspaceSection)).Style(
		s.Padding(theme.SpaceXS, theme.SpaceXS),
	)
	if len(workspaces) == 0 {
		ui.Text(a.t(i18n.LeftRailNoWorkspaces)).Style(
			s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS),
		)
		return
	}
	for _, ws := range workspaces {
		ws := ws
		active := ws.Active || ws.ID == currentID
		name := a.displayWorkspaceName(ws.Name)
		if strings.TrimSpace(name) == "" {
			name = a.t(i18n.WorkspaceFallbackName)
		}
		a.renderLeftRailRow(active, widgets.Icons.Workspace, name, func() {
			a.switchWorkspace(ws.ID)
		}, nil)
	}
}

func (a *App) renderLeftRailTerminalTabs() {
	snap := a.Snapshot.Get()
	tabs := a.Tabs.Get()
	activeTab := ""
	if snap != nil {
		activeTab = snap.TabID
	}
	ui.Row().Style(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceXS, theme.SpaceXS, theme.SpaceXS),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
	).Children(func() {
		widgets.SectionLabel(a.t(i18n.LeftRailTerminalSection))
		ui.Box().Style(s.Grow(1))
		widgets.CompactIconButton(widgets.Icons.Plus, a.t(i18n.LeftRailNewTab), a.createTab)
	})
	if len(tabs) == 0 {
		ui.Text(a.t(i18n.LeftRailNoTabs)).Style(
			s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS),
		)
		return
	}
	for _, tab := range tabs {
		tab := tab
		label := a.displayTabName(tab, snap)
		a.renderLeftRailRow(tab.ID == activeTab, widgets.Icons.Terminal, label, func() {
			a.setActiveTab(tab.ID)
		}, func() {
			a.closeTab(tab.ID)
		})
	}
}

// renderLeftRailRow paints one rail row with an active marker and an optional
// close action. The row's main button carries the row name, so the close
// button gets its own accessible label.
func (a *App) renderLeftRailRow(active bool, icon *ui.SVG, label string, onClick, onClose func()) {
	rowStyle := s.Of(
		s.Width(s.Fill), s.Height(theme.ControlMD), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Gap(theme.SpaceXS), s.Radius(theme.RadiusMD),
	)
	if active {
		rowStyle = s.Of(rowStyle, s.Background(theme.SmallTabActiveBg))
	}
	ui.Row().Style(rowStyle).Children(func() {
		ui.Box().Style(
			s.Width(theme.ActiveLine), s.Height(14), s.Radius(theme.RadiusPill),
			s.Background(func() s.Color {
				if active {
					return s.Palette.Accent
				}
				return s.Transparent
			}()),
			s.NoShrink(true),
		)
		ui.ButtonBase().Role(ui.RoleButton).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Fill),
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceXS),
			s.Padding(0, theme.SpaceXS), s.Cursor(s.CursorPointer),
			s.TextColor(s.Palette.Text),
			s.Hover(s.Background(s.Palette.SurfaceHover)),
		).Label(label).Tooltip(label).OnClick(onClick).Children(func() {
			if icon != nil {
				ui.Icon(icon).Style(
					s.Width(theme.IconSM), s.Height(theme.IconSM),
					s.TextColor(func() s.Color {
						if active {
							return s.Palette.Accent
						}
						return s.Palette.TextMuted
					}()),
					s.NoShrink(true),
				)
			}
			ui.Text(label).Style(
				s.FontSize(theme.FontSM), s.SingleLine(true), s.Ellipsis("…"),
				s.MinWidth(s.Px(0)), s.Grow(1),
			)
		})
		if onClose != nil {
			ui.ButtonBase().Role(ui.RoleButton).
				Label(a.t(i18n.CommonClose) + " " + label).
				Tooltip(a.t(i18n.CommonClose)).
				OnClick(onClose).
				Style(leftRailCloseStyle).
				Children(func() {
					ui.Icon(widgets.Icons.Close).Style(
						s.Width(theme.IconXS), s.Height(theme.IconXS),
					)
				})
		}
	})
}

// renderLeftRailConversations hosts the read-only Resume rail page. The
// native shell never selects or mutates a conversation here; row clicks stay
// on the full Resume page in this slice.
func (a *App) renderLeftRailConversations() {
	ui.Dynamic(func() {
		_ = a.locale.Get()
		r := a.leftRail
		if r == nil {
			return
		}
		problem := r.problem.Get()
		pageURL := r.pageURL.Get()
		loading := r.loading.Get()
		view := r.view
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Align(s.Stretch),
		).Children(func() {
			switch {
			case problem != "":
				a.renderLeftRailMessage(problem, true, pageURL != "")
			case pageURL == "" && loading:
				a.renderLeftRailMessage(i18n.LeftRailConversationsLoading, false, false)
			case pageURL == "":
				a.renderLeftRailMessage(i18n.LeftRailConversationsStartServe, true, false)
			case view == nil:
				a.renderLeftRailMessage("", false, true)
			default:
				ui.Box().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				).Children(func() {
					ui.WebView(view).Style(
						s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					)
				})
			}
		})
	})
}

// renderLeftRailMessage is a centered conversations state. message is empty
// for the open-in-browser fallback, which has no native view to show.
func (a *App) renderLeftRailMessage(message i18n.Key, retry, openInBrowser bool) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Padding(theme.SpaceLG), s.Direction(s.Vertical),
		s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.SpaceSM),
	).Children(func() {
		if message != "" {
			ui.Icon(widgets.Icons.Users).Style(
				s.Width(theme.IconMD), s.Height(theme.IconMD),
				s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(a.t(message)).Style(
				s.FontSize(theme.FontSM), s.TextColor(s.Palette.TextMuted),
				s.TextAlign(s.Center), s.Wrap(true),
			)
		}
		if retry || openInBrowser {
			ui.Row().Style(
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				if retry {
					ui.Button(a.t(i18n.CommonRetry)).OnClick(a.loadLeftRail)
				}
				if openInBrowser {
					ui.Button(a.t(i18n.LeftRailConversationsOpenInBrowser)).OnClick(a.openLeftRailInBrowser)
				}
			})
		}
	})
}
