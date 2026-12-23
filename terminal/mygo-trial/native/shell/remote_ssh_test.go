// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"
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
