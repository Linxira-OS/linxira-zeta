// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestParseRemoteSshHosts(t *testing.T) {
	raw := `{"hosts":[{"id":"ssh-1","name":"prod","host":"prod.example","username":"lin","port":2222,"remotePort":43143,"cwd":"/srv/app","scope":"user"}]}`
	hosts, err := parseRemoteSshHosts([]byte(raw))
	if err != nil || len(hosts) != 1 {
		t.Fatalf("parse = %+v, %v", hosts, err)
	}
	if hosts[0].ID != "ssh-1" || hosts[0].Name != "prod" || hosts[0].RemotePort != 43143 {
		t.Fatalf("host = %+v", hosts[0])
	}
	list, err := parseRemoteSshHosts([]byte(`[{"name":"lab","host":"lab.example","remotePort":43143}]`))
	if err != nil || len(list) != 1 || list[0].Name != "lab" {
		t.Fatalf("list parse = %+v, %v", list, err)
	}
	if _, err := parseRemoteSshHosts([]byte(`{"hosts":[{"name":"bad","host":"h","remotePort":0}]}`)); err == nil {
		t.Fatal("invalid remotePort accepted")
	}
	if _, err := parseRemoteSshHosts([]byte(`not json`)); err == nil {
		t.Fatal("malformed host list accepted")
	}
}

func TestRemoteAttachBlockMeta(t *testing.T) {
	meta := remoteAttachBlockMeta(remoteHostEntry{Name: "prod"}, `C:\Zeta\zetacode.exe`, `C:\workspace`)
	// A `shell` controller starts an interactive login shell and ignores
	// cmd/cmd:args; wavesrv only executes the argv through `cmd`.
	if meta["view"] != "term" || meta["controller"] != "cmd" || meta["cmd"] != `C:\Zeta\zetacode.exe` {
		t.Fatalf("meta = %+v", meta)
	}
	if meta["cmd:shell"] != false {
		t.Fatalf("cmd:shell = %v", meta["cmd:shell"])
	}
	if meta["cmd:cwd"] != `C:\workspace` {
		t.Fatalf("cmd:cwd = %v", meta["cmd:cwd"])
	}
	args, ok := meta["cmd:args"].([]string)
	if !ok || strings.Join(args, " ") != "remote attach prod" {
		t.Fatalf("cmd:args = %#v", meta["cmd:args"])
	}
	empty := remoteAttachBlockMeta(remoteHostEntry{Name: "prod"}, "  ", " ")
	if empty["cmd"] != "zetacode" {
		t.Fatalf("empty CLI fallback = %v", empty["cmd"])
	}
	if _, ok := empty["cmd:cwd"]; ok {
		t.Fatalf("blank cwd must not pin the attach block: %+v", empty)
	}
	if empty["controller"] != "cmd" {
		t.Fatalf("controller = %v", empty["controller"])
	}
}

func TestRemoteListCommandUsesWorkspaceDir(t *testing.T) {
	workspace := t.TempDir()
	cmd := remoteListCommand(context.Background(), "  "+workspace+"  ")
	if cmd.Dir != workspace {
		t.Fatalf("remote list dir = %q, want workspace %q", cmd.Dir, workspace)
	}
	if got := strings.Join(cmd.Args[1:], " "); got != "remote list --json" {
		t.Fatalf("remote list args = %q", got)
	}
	if cmd := remoteListCommand(context.Background(), "   "); cmd.Dir != "" {
		t.Fatalf("blank workspace pinned dir %q", cmd.Dir)
	}
}

func TestRemoteCLIUnsupportedErrorNamesCLIAndVersion(t *testing.T) {
	err := remoteCLIUnsupportedError(`C:\npm\zetacode.cmd`, "Error: unknown flag: --json\nRun `zetacode --help` for available flags.\n")
	if err == nil {
		t.Fatal("unknown flag from an old CLI was not classified")
	}
	msg := err.Error()
	for _, want := range []string{`C:\npm\zetacode.cmd`, "1.5.39", "ZETACODE_PATH"} {
		if !strings.Contains(msg, want) {
			t.Fatalf("compat error %q missing %q", msg, want)
		}
	}
	if remoteCLIUnsupportedError("zetacode", "ssh: connect to host prod.example port 22: refused") != nil {
		t.Fatal("unrelated CLI stderr was classified as an old CLI")
	}
}

func TestParseRemoteSshHostsRejectsInvalidNames(t *testing.T) {
	for _, name := range []string{"-oProxyCommand=calc", "prod host", "prod;rm", "prod/../x"} {
		raw := `{"hosts":[{"name":"` + name + `","host":"h","remotePort":43143}]}`
		if _, err := parseRemoteSshHosts([]byte(raw)); err == nil {
			t.Fatalf("invalid host name %q accepted", name)
		}
	}
	if !validRemoteHostName("prod-1.example_2") {
		t.Fatal("valid host name rejected")
	}
}

func TestRemoteSSHDialogListsHostsAndAttachesThroughTunnel(t *testing.T) {
	orig := runRemoteListCLI
	defer func() { runRemoteListCLI = orig }()
	workspace := t.TempDir()
	var listDirs []string
	runRemoteListCLI = func(_ context.Context, dir string) ([]byte, error) {
		listDirs = append(listDirs, dir)
		return []byte(`{"hosts":[{"id":"ssh-1","name":"prod","host":"prod.example","username":"lin","remotePort":43143,"scope":"project"}]}`), nil
	}
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"cmd:cwd": workspace}))
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	app.openRemoteSSHSelector()
	waitForShellTestUI(t, tt, "remote hosts loaded", func() bool {
		hosts := app.remoteSSHHosts.Peek()
		return len(hosts) == 1 && hosts[0].Name == "prod"
	})
	if len(listDirs) != 1 || listDirs[0] != workspace {
		t.Fatalf("remote list dirs = %#v, want workspace %q", listDirs, workspace)
	}
	tt.Frame()
	if !tt.HasText("prod") || !tt.HasText("lin@prod.example") || !tt.HasText("gateway 127.0.0.1:43143") {
		t.Fatalf("Remote SSH dialog missing host details: %v", tt.Texts())
	}
	if err := tt.Click("prod"); err != nil {
		t.Fatalf("click remote host: %v", err)
	}
	tt.Frame()
	waitForShellTestUI(t, tt, "remote attach block", func() bool {
		return len(fake.callsOf("createblock")) > 0
	})
	call := fake.callsOf("createblock")[0]
	payload := decodeCreateBlockCall(t, call.Data)
	meta := payload.BlockDef.Meta
	if meta["view"] != "term" || meta["cmd:shell"] != false || meta["controller"] != "cmd" {
		t.Fatalf("remote attach meta = %+v", meta)
	}
	if meta["cmd:cwd"] != workspace {
		t.Fatalf("remote attach cwd = %v, want workspace %q", meta["cmd:cwd"], workspace)
	}
	args, _ := meta["cmd:args"].([]any)
	if len(args) != 3 || args[0] != "remote" || args[1] != "attach" || args[2] != "prod" {
		t.Fatalf("remote attach args = %#v", meta["cmd:args"])
	}
	if app.remoteSSHOpen.Peek() {
		t.Fatal("dialog did not close after choosing host")
	}
}

func TestRemoteSSHHostMetaAndCLIPath(t *testing.T) {
	if got := remoteCLIPath(); strings.TrimSpace(got) == "" {
		t.Fatal("empty CLI path")
	}
	meta := remoteHostMeta(remoteHostEntry{
		Name: "v6", Host: "::1", Username: "lin", Port: 22, RemotePort: 43143, Scope: "user",
	})
	if !strings.Contains(meta, "lin@[::1]:22") {
		t.Fatalf("IPv6 host meta = %q", meta)
	}
	sample := remoteHostEntry{Name: "prod", Host: "prod.example", RemotePort: 43143}
	if !remoteHostsEqual([]remoteHostEntry{sample}, []remoteHostEntry{sample}) {
		t.Fatal("equal host lists did not compare equal")
	}
	if remoteHostsEqual([]remoteHostEntry{sample}, []remoteHostEntry{{Name: "other"}}) {
		t.Fatal("different host lists compared equal")
	}
}

func TestNormalizeRemoteHostDraftValidatesLikeTheCLI(t *testing.T) {
	draft, fieldErr := normalizeRemoteHostDraft(remoteHostDraft{
		Name: "  lab  ", Host: " 192.0.2.10 ", Username: " lin ", Port: " 022 ",
		KeyPath: " ~/.ssh/id_ed25519 ", Cwd: " /srv/app ",
	})
	if fieldErr != "" {
		t.Fatalf("valid draft rejected with %q", fieldErr)
	}
	want := remoteHostDraft{
		Name: "lab", Host: "192.0.2.10", Username: "lin", Port: "22",
		KeyPath: "~/.ssh/id_ed25519", Cwd: "/srv/app",
	}
	if draft != want {
		t.Fatalf("normalized draft = %+v, want %+v", draft, want)
	}
	// Optional fields may stay empty; the CLI then keeps the stored value.
	optional, fieldErr := normalizeRemoteHostDraft(remoteHostDraft{Name: "lab", Host: "lab.example"})
	if fieldErr != "" || optional.Port != "" || optional.Username != "" || optional.KeyPath != "" {
		t.Fatalf("minimal draft = %+v, %q", optional, fieldErr)
	}

	cases := []struct {
		name  string
		draft remoteHostDraft
		want  i18n.Key
	}{
		{"empty name", remoteHostDraft{Host: "lab.example"}, i18n.RemoteSSHInvalidName},
		{"flag-like name", remoteHostDraft{Name: "-oProxyCommand=calc", Host: "lab.example"}, i18n.RemoteSSHInvalidName},
		{"space in name", remoteHostDraft{Name: "prod host", Host: "lab.example"}, i18n.RemoteSSHInvalidName},
		{"missing host", remoteHostDraft{Name: "lab"}, i18n.RemoteSSHInvalidHost},
		{"flag-like host", remoteHostDraft{Name: "lab", Host: "-oProxyCommand=calc"}, i18n.RemoteSSHInvalidHost},
		{"host with space", remoteHostDraft{Name: "lab", Host: "lab example"}, i18n.RemoteSSHInvalidHost},
		{"flag-like user", remoteHostDraft{Name: "lab", Host: "h", Username: "-lroot"}, i18n.RemoteSSHInvalidUser},
		{"user with space", remoteHostDraft{Name: "lab", Host: "h", Username: "li n"}, i18n.RemoteSSHInvalidUser},
		{"port zero", remoteHostDraft{Name: "lab", Host: "h", Port: "0"}, i18n.RemoteSSHInvalidPort},
		{"port too high", remoteHostDraft{Name: "lab", Host: "h", Port: "65536"}, i18n.RemoteSSHInvalidPort},
		{"port not a number", remoteHostDraft{Name: "lab", Host: "h", Port: "22a"}, i18n.RemoteSSHInvalidPort},
		{"control char in key path", remoteHostDraft{Name: "lab", Host: "h", KeyPath: "a\x01b"}, i18n.RemoteSSHInvalidPath},
		{"control char in cwd", remoteHostDraft{Name: "lab", Host: "h", Cwd: "a\tb"}, i18n.RemoteSSHInvalidPath},
	}
	for _, tc := range cases {
		if _, got := normalizeRemoteHostDraft(tc.draft); got != tc.want {
			t.Errorf("%s: field error = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestRemoteHostAddArgs(t *testing.T) {
	full := remoteHostAddArgs(remoteHostDraft{
		Name: "prod", Host: "prod.example", Username: "lin", Port: "2222",
		KeyPath: "~/.ssh/id_ed25519", Cwd: "/srv/app",
	})
	want := []string{
		"remote", "add", "prod", "--host", "prod.example",
		"--user", "lin", "--port", "2222", "--key", "~/.ssh/id_ed25519", "--cwd", "/srv/app",
	}
	if strings.Join(full, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("full add args = %#v, want %#v", full, want)
	}
	// Optional flags are omitted, not passed empty, so the CLI keeps the
	// stored value instead of writing "" over it.
	minimal := remoteHostAddArgs(remoteHostDraft{Name: "lab", Host: "192.0.2.10"})
	if strings.Join(minimal, " ") != "remote add lab --host 192.0.2.10" {
		t.Fatalf("minimal add args = %#v", minimal)
	}
	// Values that differ only by flags stay separate argv elements: no shell
	// string is built, so a space inside a value cannot split it.
	spaced := remoteHostAddArgs(remoteHostDraft{Name: "lab", Host: "h", Cwd: "/srv/my app"})
	if len(spaced) != 7 || spaced[6] != "/srv/my app" {
		t.Fatalf("spaced cwd add args = %#v", spaced)
	}
}

func TestRemoteHostRemoveArgsCarriesScope(t *testing.T) {
	if got := strings.Join(remoteHostRemoveArgs("prod", "project"), " "); got != "remote remove prod --scope project" {
		t.Fatalf("project remove args = %q", got)
	}
	if got := strings.Join(remoteHostRemoveArgs("prod", "user"), " "); got != "remote remove prod --scope user" {
		t.Fatalf("user remove args = %q", got)
	}
	// An entry parsed without a scope removes by name, exactly as the logged-in
	// operator would type it.
	if got := strings.Join(remoteHostRemoveArgs("prod", ""), " "); got != "remote remove prod" {
		t.Fatalf("scopeless remove args = %q", got)
	}
	if got := strings.Join(remoteHostRemoveArgs("prod", "elsewhere"), " "); got != "remote remove prod" {
		t.Fatalf("unknown scope leaked into argv: %q", got)
	}
}

func TestRemoteMutationCommandUsesWorkspaceDir(t *testing.T) {
	workspace := t.TempDir()
	cmd := remoteMutationCommand(context.Background(), "  "+workspace+"  ", remoteHostAddArgs(remoteHostDraft{Name: "lab", Host: "h"}))
	if cmd.Dir != workspace {
		t.Fatalf("mutation dir = %q, want workspace %q", cmd.Dir, workspace)
	}
	if got := strings.Join(cmd.Args[1:], " "); got != "remote add lab --host h" {
		t.Fatalf("mutation args = %q", got)
	}
	if cmd := remoteMutationCommand(context.Background(), "   ", nil); cmd.Dir != "" {
		t.Fatalf("blank workspace pinned dir %q", cmd.Dir)
	}
}

func TestRemoteSSHFormSubmitsAddThroughTheCLI(t *testing.T) {
	origList, origMutation := runRemoteListCLI, runRemoteMutationCLI
	defer func() { runRemoteListCLI, runRemoteMutationCLI = origList, origMutation }()
	workspace := t.TempDir()
	runRemoteListCLI = func(context.Context, string) ([]byte, error) { return []byte(`{"hosts":[]}`), nil }
	// The CLI stub runs on the mutation goroutine; a channel is the
	// synchronization point the test polls and reads (a shared slice raced).
	type mutationCall struct {
		dir  string
		args []string
	}
	calls := make(chan mutationCall, 4)
	runRemoteMutationCLI = func(_ context.Context, dir string, args []string) error {
		calls <- mutationCall{dir: dir, args: args}
		return nil
	}
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) { return nil, nil })
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"cmd:cwd": workspace}))
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	app.openRemoteSSHSelector()
	waitForShellTestUI(t, tt, "empty host list", func() bool {
		return !app.remoteSSHLoading.Peek()
	})

	app.openRemoteSSHAddForm()
	tt.Frame()
	tt.Focus("Host name")
	tt.Type("lab")
	tt.Focus("SSH address")
	tt.Type("192.0.2.10")
	tt.Focus("SSH user")
	tt.Type("lin")
	tt.Focus("SSH port")
	tt.Type("2222")
	tt.Focus("Identity key path")
	tt.Type("~/.ssh/id_ed25519")
	tt.Focus("Remote working directory")
	tt.Type("/srv/app")
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save: %v", err)
	}
	waitForShellTestUI(t, tt, "add mutation", func() bool { return len(calls) == 1 })
	call := <-calls
	want := []string{
		"remote", "add", "lab", "--host", "192.0.2.10",
		"--user", "lin", "--port", "2222", "--key", "~/.ssh/id_ed25519", "--cwd", "/srv/app",
	}
	if strings.Join(call.args, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("add argv = %#v, want %#v", call.args, want)
	}
	if call.dir != workspace {
		t.Fatalf("add dir = %q, want workspace %q", call.dir, workspace)
	}
	if app.remoteSSHForm.Peek().Open {
		t.Fatal("form stayed open after a successful add")
	}
}

func TestRemoteSSHFormRejectsInvalidDraftWithoutCallingTheCLI(t *testing.T) {
	origMutation := runRemoteMutationCLI
	defer func() { runRemoteMutationCLI = origMutation }()
	called := false
	runRemoteMutationCLI = func(context.Context, string, []string) error {
		called = true
		return nil
	}
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) { return nil, nil })
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	app.openRemoteSSHAddForm()
	tt.Frame()
	tt.Focus("Host name")
	tt.Type("bad name")
	tt.Focus("SSH address")
	tt.Type("192.0.2.10")
	if err := tt.Click("Save"); err != nil {
		t.Fatalf("click save: %v", err)
	}
	tt.Frame()
	if called {
		t.Fatal("invalid name reached the CLI")
	}
	if !strings.Contains(app.remoteSSHFormError.Peek(), "Host names may only use") {
		t.Fatalf("form error = %q", app.remoteSSHFormError.Peek())
	}
	// The port is validated as an integer range before any write.
	app.remoteSSHName.Set("lab")
	app.remoteSSHPort.Set("70000")
	app.submitRemoteSSHForm()
	tt.Frame()
	if called {
		t.Fatal("out-of-range port reached the CLI")
	}
	if !strings.Contains(app.remoteSSHFormError.Peek(), "1 and 65535") {
		t.Fatalf("port error = %q", app.remoteSSHFormError.Peek())
	}
}

func TestRemoteSSHEditPreservesKeyPathAndName(t *testing.T) {
	origMutation := runRemoteMutationCLI
	defer func() { runRemoteMutationCLI = origMutation }()
	calls := make(chan []string, 4)
	runRemoteMutationCLI = func(_ context.Context, _ string, args []string) error {
		calls <- args
		return nil
	}
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) { return nil, nil })
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)

	app.openRemoteSSHEditForm(remoteHostEntry{
		Name: "prod", Host: "prod.example", Username: "lin", Port: 2222,
		RemotePort: 43143, Cwd: "/srv/app", Scope: "project",
	})
	if got := app.remoteSSHForm.Peek(); !got.Open || got.Editing != "prod" {
		t.Fatalf("edit form state = %+v", got)
	}
	if got := app.remoteSSHKeyPath.Peek(); got != "" {
		t.Fatalf("edit prefilled a key path the list never carried: %q", got)
	}
	if app.remoteSSHPort.Peek() != "2222" || app.remoteSSHCwd.Peek() != "/srv/app" {
		t.Fatalf("edit form port/cwd = %q/%q", app.remoteSSHPort.Peek(), app.remoteSSHCwd.Peek())
	}

	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	app.remoteSSHAddress.Set("prod2.example")
	app.submitRemoteSSHForm()
	waitForShellTestUI(t, tt, "edit mutation", func() bool { return len(calls) == 1 })
	// `remote add` is the CLI's update path; an empty --key keeps the stored
	// identity file, and the existing scope is preserved by the CLI.
	want := "remote add prod --host prod2.example --user lin --port 2222 --cwd /srv/app"
	if got := strings.Join(<-calls, " "); got != want {
		t.Fatalf("edit argv = %q, want %q", got, want)
	}
}

func TestRemoteSSHRemoveAsksForConfirmationThenUsesScope(t *testing.T) {
	origMutation := runRemoteMutationCLI
	defer func() { runRemoteMutationCLI = origMutation }()
	calls := make(chan []string, 4)
	runRemoteMutationCLI = func(_ context.Context, _ string, args []string) error {
		calls <- args
		return nil
	}
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) { return nil, nil })
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)

	app.remoteSSHRemove.Set(remoteHostEntry{Name: "prod", Scope: "project"})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if len(calls) != 0 {
		t.Fatal("remove ran before confirmation")
	}
	if !tt.HasText("Remove host prod?") {
		t.Fatalf("confirmation copy missing: %v", tt.Texts())
	}
	if err := tt.Click("Remove host"); err != nil {
		t.Fatalf("click confirm: %v", err)
	}
	waitForShellTestUI(t, tt, "remove mutation", func() bool { return len(calls) == 1 })
	if got := strings.Join(<-calls, " "); got != "remote remove prod --scope project" {
		t.Fatalf("remove argv = %q", got)
	}
	if app.remoteSSHRemove.Peek().Name != "" {
		t.Fatal("remove dialog stayed open after success")
	}
}

func TestRemoteSSHDialogRowsNeverRenderSecrets(t *testing.T) {
	origList := runRemoteListCLI
	defer func() { runRemoteListCLI = origList }()
	runRemoteListCLI = func(context.Context, string) ([]byte, error) {
		// The CLI's JSON has no key or secret field today. Extra fields are
		// dropped by the typed overlay, so a future addition cannot leak here.
		return []byte(`{"hosts":[{"id":"ssh-1","name":"prod","host":"prod.example",` +
			`"username":"lin","remotePort":43143,"scope":"user",` +
			`"keyPath":"/home/lin/.ssh/id_ed25519","password":"hunter2","privateKey":"-----BEGIN"}]}`), nil
	}
	_, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) { return nil, nil })
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	app.openRemoteSSHSelector()
	waitForShellTestUI(t, tt, "hosts loaded", func() bool { return len(app.remoteSSHHosts.Peek()) == 1 })
	tt.Frame()
	texts := strings.Join(tt.Texts(), "\n")
	for _, secret := range []string{"id_ed25519", "hunter2", "BEGIN"} {
		if strings.Contains(texts, secret) {
			t.Fatalf("dialog rendered %q: %s", secret, texts)
		}
	}
	if !strings.Contains(texts, "prod") || !strings.Contains(texts, "gateway 127.0.0.1:43143") {
		t.Fatalf("dialog missing host facts: %s", texts)
	}
}
