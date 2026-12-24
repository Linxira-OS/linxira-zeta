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

// remoteMutationTimeout bounds one `remote add`/`remote remove` write. The CLI
// only rewrites ssh.json; it never opens a connection for these actions.
const remoteMutationTimeout = 20 * time.Second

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

// validRemoteHostAddress accepts what the CLI accepts for `--host`: a bare
// address, alias or IP. It rejects empty values, option-looking values the
// SSH client could read as a flag, and whitespace/control characters that no
// host name or address contains.
func validRemoteHostAddress(host string) bool {
	if host == "" || len(host) > 255 || strings.HasPrefix(host, "-") {
		return false
	}
	for _, r := range host {
		if r <= 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// validRemoteHostToken covers the optional `--user` value with the same
// option-injection guard: an SSH username never starts with a dash or holds
// whitespace.
func validRemoteHostToken(value string, max int) bool {
	if value == "" || len(value) > max || strings.HasPrefix(value, "-") {
		return false
	}
	for _, r := range value {
		if r <= 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// validRemoteHostPath accepts an optional identity-key path or remote cwd. The
// path is only recorded in ssh.json for `ssh -i`/attach; MyGo never opens it,
// so validation is limited to control characters that no OS path allows.
func validRemoteHostPath(value string) bool {
	if len(value) > 4096 {
		return false
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

// remoteHostDraft is one editable inventory row. KeyPath is a path the CLI
// records for `ssh -i`; file contents are never read, copied or rendered.
type remoteHostDraft struct {
	Name     string
	Host     string
	Username string
	Port     string
	KeyPath  string
	Cwd      string
}

// normalizeRemoteHostDraft trims the fields and validates them with the CLI's
// rules (validateHostName for the name, 1..65535 for ports). An empty optional
// field means "leave the stored value"; the CLI omits that flag. The returned
// key is empty on success, otherwise it names the field error for the form.
func normalizeRemoteHostDraft(d remoteHostDraft) (remoteHostDraft, i18n.Key) {
	d.Name = strings.TrimSpace(d.Name)
	d.Host = strings.TrimSpace(d.Host)
	d.Username = strings.TrimSpace(d.Username)
	d.Port = strings.TrimSpace(d.Port)
	d.KeyPath = strings.TrimSpace(d.KeyPath)
	d.Cwd = strings.TrimSpace(d.Cwd)
	if !validRemoteHostName(d.Name) {
		return d, i18n.RemoteSSHInvalidName
	}
	if !validRemoteHostAddress(d.Host) {
		return d, i18n.RemoteSSHInvalidHost
	}
	if d.Username != "" && !validRemoteHostToken(d.Username, 100) {
		return d, i18n.RemoteSSHInvalidUser
	}
	if d.Port != "" {
		port, err := strconv.Atoi(d.Port)
		if err != nil || port < 1 || port > 65535 {
			return d, i18n.RemoteSSHInvalidPort
		}
		d.Port = strconv.Itoa(port)
	}
	if !validRemoteHostPath(d.KeyPath) || !validRemoteHostPath(d.Cwd) {
		return d, i18n.RemoteSSHInvalidPath
	}
	return d, ""
}

// remoteHostAddArgs builds `zetacode remote add <name> --host <address>` with
// one argv element per value. `remote add` also promotes or updates an
// existing account, so the edit path reuses it; omitted optional flags keep
// the stored value, and the CLI keeps the host's existing scope on update.
func remoteHostAddArgs(d remoteHostDraft) []string {
	args := []string{"remote", "add", d.Name, "--host", d.Host}
	if d.Username != "" {
		args = append(args, "--user", d.Username)
	}
	if d.Port != "" {
		args = append(args, "--port", d.Port)
	}
	if d.KeyPath != "" {
		args = append(args, "--key", d.KeyPath)
	}
	if d.Cwd != "" {
		args = append(args, "--cwd", d.Cwd)
	}
	return args
}

// remoteHostRemoveArgs builds `zetacode remote remove <name>`. The scope the
// listed host came from is passed through so a project-scope host is removed
// from the project file even when a user-scope entry of the same name exists.
func remoteHostRemoveArgs(name, scope string) []string {
	args := []string{"remote", "remove", name}
	if scope == "project" || scope == "user" {
		args = append(args, "--scope", scope)
	}
	return args
}

// remoteMutationCommand builds one inventory write with an argv, never a shell
// string. The CLI resolves project-scope hosts from its working directory, so
// the active workspace is pinned exactly as `remote list` is.
func remoteMutationCommand(ctx context.Context, dir string, args []string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, remoteCLIPath(), args...)
	if dir = strings.TrimSpace(dir); dir != "" {
		cmd.Dir = dir
	}
	cmd.WaitDelay = 2 * time.Second
	hideDatabaseWindow(cmd)
	return cmd
}

// runRemoteMutationCLI is replaceable in tests.
var runRemoteMutationCLI = func(ctx context.Context, dir string, args []string) error {
	cmd := remoteMutationCommand(ctx, dir, args)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err == nil {
		return nil
	}
	if msg := strings.TrimSpace(stderr.String()); msg != "" {
		if compat := remoteCLIUnsupportedError(remoteCLIPath(), msg); compat != nil {
			return compat
		}
		return errors.New(msg)
	}
	if ctx.Err() != nil {
		return errors.New("zetacode remote command timed out")
	}
	return err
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

// remoteHostFormState drives the add/edit dialog. The zero value is closed;
// Editing names the host being changed and is empty when adding a new one.
type remoteHostFormState struct {
	Open    bool
	Editing string
}

func (a *App) openRemoteSSHAddForm() {
	if a.remoteSSHForm == nil {
		return
	}
	a.remoteSSHName.Set("")
	a.remoteSSHAddress.Set("")
	a.remoteSSHUser.Set("")
	a.remoteSSHPort.Set("")
	a.remoteSSHKeyPath.Set("")
	a.remoteSSHCwd.Set("")
	a.remoteSSHFormError.Set("")
	a.remoteSSHForm.Set(remoteHostFormState{Open: true})
}

// openRemoteSSHEditForm fills the form from the listed row. The identity key
// path stays blank on purpose: `remote list --json` never carries it (ADR-0195)
// and MyGo never reads the file, so an empty field keeps the stored path.
func (a *App) openRemoteSSHEditForm(host remoteHostEntry) {
	if a.remoteSSHForm == nil {
		return
	}
	a.remoteSSHName.Set(host.Name)
	a.remoteSSHAddress.Set(host.Host)
	a.remoteSSHUser.Set(host.Username)
	port := ""
	if host.Port > 0 {
		port = strconv.Itoa(host.Port)
	}
	a.remoteSSHPort.Set(port)
	a.remoteSSHKeyPath.Set("")
	a.remoteSSHCwd.Set(host.Cwd)
	a.remoteSSHFormError.Set("")
	a.remoteSSHForm.Set(remoteHostFormState{Open: true, Editing: host.Name})
}

// runRemoteMutation runs one inventory write off the UI thread and reports the
// outcome on it. The busy flag makes a double click a no-op instead of a
// second concurrent `ssh.json` write.
func (a *App) runRemoteMutation(args []string, done func(error)) {
	if a.remoteSSHMutating == nil || a.remoteSSHMutating.Get() {
		return
	}
	a.remoteSSHMutating.Set(true)
	dir := strings.TrimSpace(a.workspaceDir())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), remoteMutationTimeout)
		defer cancel()
		err := runRemoteMutationCLI(ctx, dir, args)
		a.post(func() {
			if a.remoteSSHMutating == nil {
				return
			}
			a.remoteSSHMutating.Set(false)
			done(err)
		})
	}()
}

func (a *App) submitRemoteSSHForm() {
	if a.remoteSSHForm == nil || a.remoteSSHMutating == nil {
		return
	}
	form := a.remoteSSHForm.Peek()
	if !form.Open || a.remoteSSHMutating.Get() {
		return
	}
	draft, fieldErr := normalizeRemoteHostDraft(remoteHostDraft{
		Name:     a.remoteSSHName.Get(),
		Host:     a.remoteSSHAddress.Get(),
		Username: a.remoteSSHUser.Get(),
		Port:     a.remoteSSHPort.Get(),
		KeyPath:  a.remoteSSHKeyPath.Get(),
		Cwd:      a.remoteSSHCwd.Get(),
	})
	if fieldErr != "" {
		a.remoteSSHFormError.Set(a.t(fieldErr))
		return
	}
	a.remoteSSHFormError.Set("")
	a.runRemoteMutation(remoteHostAddArgs(draft), func(err error) {
		if err != nil {
			a.remoteSSHFormError.Set(a.tf(i18n.RemoteSSHMutationFailed, err.Error()))
			return
		}
		a.remoteSSHForm.Set(remoteHostFormState{})
		a.loadRemoteSSHHosts()
	})
}

func (a *App) removeRemoteSSHHost(host remoteHostEntry) {
	if host.Name == "" || a.remoteSSHRemoveErr == nil {
		return
	}
	a.remoteSSHRemoveErr.Set("")
	a.runRemoteMutation(remoteHostRemoveArgs(host.Name, host.Scope), func(err error) {
		if err != nil {
			a.remoteSSHRemoveErr.Set(a.tf(i18n.RemoteSSHMutationFailed, err.Error()))
			return
		}
		a.remoteSSHRemove.Set(remoteHostEntry{})
		a.loadRemoteSSHHosts()
	})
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
							ui.Button(a.t(i18n.RemoteSSHEdit)).Label(a.tf(i18n.RemoteSSHEditHostFormat, host.Name)).
								OnClick(func() { a.openRemoteSSHEditForm(host) })
							ui.Button(a.t(i18n.RemoteSSHRemove)).Label(a.tf(i18n.RemoteSSHRemoveHostFormat, host.Name)).
								OnClick(func() {
									a.remoteSSHRemoveErr.Set("")
									a.remoteSSHRemove.Set(host)
								})
						})
					}
				})
			})
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Justify(s.End), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.RemoteSSHStoredHint)).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Grow(1),
			)
			widgets.PrimaryButton(a.t(i18n.RemoteSSHAddHost), a.openRemoteSSHAddForm)
		})
	})
	a.renderRemoteSSHHostForm()
	a.renderRemoteSSHRemoveDialog()
}

// remoteSSHField stacks a small label over one input. The label is the input's
// accessible name, so tests and assistive technology address the field by it.
func remoteSSHField(label string, input ui.Element) {
	ui.Column().Style(s.Width(s.Fill), s.Gap(2)).Children(func() {
		ui.Text(label).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
		input.Style(
			s.Width(s.Fill), s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM),
			s.Radius(theme.RadiusSM),
		)
	})
}

func (a *App) renderRemoteSSHHostForm() {
	if a.remoteSSHForm == nil {
		return
	}
	ui.DialogFor(a.remoteSSHForm, func(form remoteHostFormState, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(480)), s.MaxWidth(s.Percent(92)), s.MaxHeight(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.RemoteSSHTitle))
		title := a.t(i18n.RemoteSSHFormAddTitle)
		if form.Editing != "" {
			title = a.tf(i18n.RemoteSSHFormEditTitleFormat, form.Editing)
		}
		ui.Text(title).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true))
		ui.Text(a.t(i18n.RemoteSSHFormHint)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		cancel := func() { a.remoteSSHForm.Set(remoteHostFormState{}) }
		submit := func() { a.submitRemoteSSHForm() }
		escape := func(k ui.TextKey) bool {
			if k.Key == ui.KeyEscape && k.Mods == 0 {
				cancel()
				return true
			}
			return false
		}
		// The name keys the ssh.json entry, so an edit keeps it fixed and the
		// CLI updates the existing account instead of creating a second one.
		nameInput := ui.TextInput(a.remoteSSHName).MaxLength(100).OnSubmit(submit).OnTextKey(escape)
		nameInput.ReadOnly(form.Editing != "")
		nameInput.Label(a.t(i18n.RemoteSSHNameLabel)).AutoFocus()
		remoteSSHField(a.t(i18n.RemoteSSHNameLabel), nameInput.Element)
		remoteSSHField(a.t(i18n.RemoteSSHHostLabel),
			ui.TextInput(a.remoteSSHAddress).MaxLength(255).
				OnSubmit(submit).OnTextKey(escape).Label(a.t(i18n.RemoteSSHHostLabel)))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.End), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				remoteSSHField(a.t(i18n.RemoteSSHUserLabel),
					ui.TextInput(a.remoteSSHUser).MaxLength(100).
						OnSubmit(submit).OnTextKey(escape).Label(a.t(i18n.RemoteSSHUserLabel)))
			})
			ui.Column().Style(s.Width(s.Px(120))).Children(func() {
				remoteSSHField(a.t(i18n.RemoteSSHPortLabel),
					ui.TextInput(a.remoteSSHPort).MaxLength(5).
						OnSubmit(submit).OnTextKey(escape).Label(a.t(i18n.RemoteSSHPortLabel)))
			})
		})
		remoteSSHField(a.t(i18n.RemoteSSHKeyPathLabel),
			ui.TextInput(a.remoteSSHKeyPath).MaxLength(4096).OnSubmit(submit).OnTextKey(escape).
				Label(a.t(i18n.RemoteSSHKeyPathLabel)).Placeholder(a.t(i18n.RemoteSSHKeyPlaceholder)))
		remoteSSHField(a.t(i18n.RemoteSSHCwdLabel),
			ui.TextInput(a.remoteSSHCwd).MaxLength(4096).
				OnSubmit(submit).OnTextKey(escape).Label(a.t(i18n.RemoteSSHCwdLabel)))
		ui.Text(func() string { return a.remoteSSHFormError.Get() }).Style(
			s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
			s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.ButtonBase().Label(a.t(i18n.CommonCancel)).OnClick(cancel).Disabled(a.remoteSSHMutating.Get).
				Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
			ui.Dynamic(func() {
				label := a.t(i18n.CommonSave)
				if a.remoteSSHMutating.Get() {
					label = a.t(i18n.CommonSaving)
				}
				widgets.PrimaryButton(label, submit).Disabled(a.remoteSSHMutating.Get)
			})
		})
	})
}

func (a *App) renderRemoteSSHRemoveDialog() {
	if a.remoteSSHRemove == nil {
		return
	}
	ui.DialogFor(a.remoteSSHRemove, func(host remoteHostEntry, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(420)), s.MaxWidth(s.Percent(92)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.RemoteSSHRemoveTitle))
		ui.Text(a.t(i18n.RemoteSSHRemoveTitle)).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true),
		)
		ui.Text(a.tf(i18n.RemoteSSHRemoveConfirmFormat, host.Name)).Style(
			s.FontSize(theme.FontSM), s.Wrap(true),
		)
		ui.Dynamic(func() {
			errText := strings.TrimSpace(a.remoteSSHRemoveErr.Get())
			if errText == "" {
				return
			}
			ui.Text(errText).Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger), s.Wrap(true))
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
			s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.ButtonBase().Label(a.t(i18n.CommonCancel)).Disabled(a.remoteSSHMutating.Get).
				OnClick(func() { a.remoteSSHRemove.Set(remoteHostEntry{}) }).
				Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
			ui.ButtonBase().Label(a.t(i18n.RemoteSSHRemoveAction)).Disabled(a.remoteSSHMutating.Get).
				OnClick(func() { a.removeRemoteSSHHost(host) }).
				Children(func() { ui.Text(a.t(i18n.RemoteSSHRemoveAction)) })
		})
	})
}
