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
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const remoteListTimeout = 10 * time.Second

// remoteHostEntry mirrors `zetacode remote list --json` (ADR-0195). The host
// registry lives in the Zeta config; MyGo never stores SSH keys or addresses
// a second time.
type remoteHostEntry struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Host        string `json:"host"`
	Username    string `json:"username"`
	Port        int    `json:"port"`
	RemotePort  int    `json:"remotePort"`
	Cwd         string `json:"cwd"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
}

func remoteHostsEqual(a, b []remoteHostEntry) bool {
	return slices.Equal(a, b)
}

func parseRemoteSshHosts(raw []byte) ([]remoteHostEntry, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, nil
	}
	var entries []remoteHostEntry
	if trimmed[0] == '[' {
		if err := json.Unmarshal(trimmed, &entries); err != nil {
			return nil, fmt.Errorf("invalid Remote SSH host list: %w", err)
		}
	} else {
		var payload struct {
			Hosts []remoteHostEntry `json:"hosts"`
		}
		if err := json.Unmarshal(trimmed, &payload); err != nil {
			return nil, fmt.Errorf("invalid Remote SSH host list: %w", err)
		}
		entries = payload.Hosts
	}
	out := make([]remoteHostEntry, 0, len(entries))
	seen := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		entry.Name = strings.TrimSpace(entry.Name)
		entry.Host = strings.TrimSpace(entry.Host)
		if entry.Name == "" || entry.Host == "" {
			return nil, errors.New("Remote SSH host list contains an entry without name or host")
		}
		if entry.RemotePort < 1 || entry.RemotePort > 65535 {
			return nil, fmt.Errorf("Remote SSH host %q has invalid remotePort %d", entry.Name, entry.RemotePort)
		}
		if entry.Port != 0 && (entry.Port < 1 || entry.Port > 65535) {
			return nil, fmt.Errorf("Remote SSH host %q has invalid SSH port %d", entry.Name, entry.Port)
		}
		if _, dup := seen[entry.Name]; dup {
			continue
		}
		seen[entry.Name] = struct{}{}
		out = append(out, entry)
	}
	return out, nil
}

// remoteCLIPath prefers the matching CLI shipped beside the Terminal host
// (main.go's preferBundledZetacode sets ZETACODE_PATH); development runs fall
// back to `zetacode` on PATH.
func remoteCLIPath() string {
	if path := strings.TrimSpace(os.Getenv("ZETACODE_PATH")); path != "" {
		return path
	}
	return "zetacode"
}

// runRemoteListCLI is replaceable in tests.
var runRemoteListCLI = func(ctx context.Context) ([]byte, error) {
	cmd := exec.CommandContext(ctx, remoteCLIPath(), "remote", "list", "--json")
	cmd.WaitDelay = 2 * time.Second
	hideDatabaseWindow(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			return nil, errors.New(msg)
		}
		if ctx.Err() != nil {
			return nil, errors.New("zetacode remote list timed out")
		}
		return nil, err
	}
	return out, nil
}

func (a *App) loadRemoteSSHHosts() {
	if a.remoteSSHLoading == nil || a.remoteSSHHosts == nil || a.remoteSSHError == nil {
		return
	}
	a.remoteSSHLoading.Set(true)
	a.remoteSSHError.Set("")
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), remoteListTimeout)
		defer cancel()
		raw, err := runRemoteListCLI(ctx)
		var hosts []remoteHostEntry
		if err == nil {
			hosts, err = parseRemoteSshHosts(raw)
		}
		a.post(func() {
			if a.remoteSSHLoading == nil {
				return
			}
			a.remoteSSHLoading.Set(false)
			if err != nil {
				a.remoteSSHError.Set(err.Error())
				return
			}
			a.remoteSSHError.Set("")
			a.remoteSSHHosts.Set(hosts)
		})
	}()
}

func (a *App) openRemoteSSHSelector() {
	if a.remoteSSHOpen == nil {
		return
	}
	a.remoteSSHOpen.Set(true)
	a.loadRemoteSSHHosts()
}

func remoteHostMeta(host remoteHostEntry) string {
	target := host.Host
	if host.Port > 0 {
		target = net.JoinHostPort(target, strconv.Itoa(host.Port))
	}
	if host.Username != "" {
		target = host.Username + "@" + target
	}
	parts := []string{target, fmt.Sprintf("gateway 127.0.0.1:%d", host.RemotePort)}
	if host.Cwd != "" {
		parts = append(parts, host.Cwd)
	}
	if host.Scope != "" {
		parts = append(parts, host.Scope)
	}
	return strings.Join(parts, " · ")
}

// remoteAttachBlockMeta creates a local terminal that runs the bundled CLI's
// managed tunnel + attach; the remote serve still owns the session.
func remoteAttachBlockMeta(host remoteHostEntry, cli string) map[string]any {
	cli = strings.TrimSpace(cli)
	if cli == "" {
		cli = "zetacode"
	}
	return map[string]any{
		"view":       "term",
		"controller": "shell",
		"title":      "Remote SSH: " + host.Name,
		"cmd":        cli,
		"cmd:args":   []string{"remote", "attach", host.Name},
		"cmd:shell":  false,
	}
}

func (a *App) attachRemoteSSHHost(host remoteHostEntry) {
	a.createBlockWithTarget("", "", remoteAttachBlockMeta(host, remoteCLIPath()))
}

func (a *App) renderRemoteSSHDialog() {
	if a.remoteSSHOpen == nil {
		return
	}
	ui.Dialog(a.remoteSSHOpen, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(560)), s.MaxWidth(s.Percent(92)), s.MaxHeight(s.Px(560)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.RemoteSSHTitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Icon(widgets.Icons.Globe).Style(s.Width(theme.IconMD), s.Height(theme.IconMD))
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(1)).Children(func() {
				ui.Text(a.t(i18n.RemoteSSHTitle)).Style(
					s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
				)
				ui.Text(a.t(i18n.RemoteSSHAttachHint)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			})
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { a.remoteSSHOpen.Set(false) })
		})
		ui.Dynamic(func() {
			if a.remoteSSHLoading != nil && a.remoteSSHLoading.Get() {
				ui.Text(a.t(i18n.RemoteSSHLoading)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			if errText := strings.TrimSpace(a.remoteSSHError.Get()); errText != "" {
				ui.Text(a.tf(i18n.RemoteSSHUnavailable, errText)).Style(
					s.FontSize(theme.FontSM), s.TextColor(s.Palette.Danger),
				)
				ui.Button(a.t(i18n.RemoteSSHRetry)).OnClick(a.loadRemoteSSHHosts)
				return
			}
			hosts := a.remoteSSHHosts.Get()
			if len(hosts) == 0 {
				ui.Text(a.t(i18n.RemoteSSHEmpty)).Style(s.FontSize(theme.FontSM), muted)
				return
			}
			ui.ScrollView().Style(s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
				ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch)).Children(func() {
					for _, entry := range hosts {
						host := entry
						ui.Row().Style(
							s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
							s.Gap(theme.SpaceSM), s.Padding(theme.SpaceXS, 0),
						).Children(func() {
							ui.Button(host.Name).OnClick(func() {
								a.remoteSSHOpen.Set(false)
								a.attachRemoteSSHHost(host)
							})
							ui.Text(remoteHostMeta(host)).Style(
								s.FontSize(theme.FontSM), muted, s.SingleLine(true), s.Grow(1),
							)
						})
					}
				})
			})
		})
	})
}
