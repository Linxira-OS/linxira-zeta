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

// validRemoteHostName mirrors the CLI's validateHostName: letters, numbers,
// dash, underscore and dot.
func validRemoteHostName(name string) bool {
	if name == "" || len(name) > 100 {
		return false
	}
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '-', r == '_', r == '.':
		default:
			return false
		}
	}
	return true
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
		// The name is passed to `zetacode remote attach <name>` as an argv
		// element; reject anything the CLI could read as a flag or that is not
		// a supported host name (mirrors config-writer validateHostName).
		if !validRemoteHostName(entry.Name) {
			return nil, fmt.Errorf("Remote SSH host %q has an invalid name", entry.Name)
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
// (main.go's preferBundledZetacode sets ZETACODE_PATH from the sidecar), and
// only then `zetacode` on PATH. A PATH installation may be an older release
// without the `remote` command, which runRemoteListCLI reports as a
// compatibility error instead of a raw flag failure.
func remoteCLIPath() string {
	if path := strings.TrimSpace(os.Getenv("ZETACODE_PATH")); path != "" {
		return path
	}
	return "zetacode"
}

// remoteCLIUnsupportedError reports a selected CLI that predates Remote SSH.
// MyGo runs `zetacode remote ...` directly, so an older release rejects the
// subcommand or its flags; naming the CLI path and required version makes
// that actionable.
func remoteCLIUnsupportedError(cli string, stderr string) error {
	text := strings.ToLower(stderr)
	unsupported := strings.Contains(text, "unknown flag") ||
		strings.Contains(text, "unknown command") ||
		strings.Contains(text, "unexpected argument") ||
		strings.Contains(text, "unrecognized")
	if !unsupported {
		return nil
	}
	return fmt.Errorf(
		"the zetacode CLI at '%s' does not support `remote` (Remote SSH needs a matching 1.5.39+ CLI); set ZETACODE_PATH to the bundled CLI or install the matching CLI",
		remoteCLILabel(cli),
	)
}

// remoteCLILabel resolves a bare `zetacode` to the executable the OS would run
// so the compatibility error names the actual stale installation.
func remoteCLILabel(cli string) string {
	cli = strings.TrimSpace(cli)
	if cli == "" {
		return "zetacode"
	}
	if strings.ContainsAny(cli, `/\`) {
		return cli
	}
	if path, err := exec.LookPath(cli); err == nil && strings.TrimSpace(path) != "" {
		return strings.TrimSpace(path)
	}
	return cli
}

// remoteListCommand builds `zetacode remote list --json`. The CLI resolves
// project-scope hosts from its working directory, so the active workspace
// must be passed through. A missing directory surfaces as the spawn error
// instead of silently listing another project's hosts.
func remoteListCommand(ctx context.Context, dir string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, remoteCLIPath(), "remote", "list", "--json")
	if dir = strings.TrimSpace(dir); dir != "" {
		cmd.Dir = dir
	}
	cmd.WaitDelay = 2 * time.Second
	hideDatabaseWindow(cmd)
	return cmd
}

// runRemoteListCLI is replaceable in tests.
var runRemoteListCLI = func(ctx context.Context, dir string) ([]byte, error) {
	cmd := remoteListCommand(ctx, dir)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg != "" {
			if compat := remoteCLIUnsupportedError(remoteCLIPath(), msg); compat != nil {
				return nil, compat
			}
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
	// Project-scope hosts are <workspace>/.zeta/ssh.json, so the list must run
	// where the CLI also runs `remote attach`.
	dir := strings.TrimSpace(a.workspaceDir())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), remoteListTimeout)
		defer cancel()
		raw, err := runRemoteListCLI(ctx, dir)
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

// remoteAttachBlockMeta creates a local command block that runs the bundled
// CLI's managed tunnel + attach; the remote serve still owns the session.
// Wavesrv starts a plain interactive shell for `controller: "shell"` blocks
// and never reads cmd/cmd:args, so attach must use the `cmd` controller with
// an argv (cmd:shell false). cwd pins project-scope host lookup to the active
// workspace.
func remoteAttachBlockMeta(host remoteHostEntry, cli, cwd string) map[string]any {
	cli = strings.TrimSpace(cli)
	if cli == "" {
		cli = "zetacode"
	}
	meta := map[string]any{
		"view":       "term",
		"controller": "cmd",
		"title":      "Remote SSH: " + host.Name,
		"cmd":        cli,
		"cmd:args":   []string{"remote", "attach", host.Name},
		"cmd:shell":  false,
	}
	if cwd = strings.TrimSpace(cwd); cwd != "" {
		meta["cmd:cwd"] = cwd
	}
	return meta
}

func (a *App) attachRemoteSSHHost(host remoteHostEntry) {
	a.createBlockWithTarget("", "", remoteAttachBlockMeta(host, remoteCLIPath(), a.workspaceDir()))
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
