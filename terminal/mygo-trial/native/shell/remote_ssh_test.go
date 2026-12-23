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
	meta := remoteAttachBlockMeta(remoteHostEntry{Name: "prod"}, `C:\Zeta\zetacode.exe`)
	if meta["view"] != "term" || meta["controller"] != "shell" || meta["cmd"] != `C:\Zeta\zetacode.exe` {
		t.Fatalf("meta = %+v", meta)
	}
	if meta["cmd:shell"] != false {
		t.Fatalf("cmd:shell = %v", meta["cmd:shell"])
	}
	args, ok := meta["cmd:args"].([]string)
	if !ok || strings.Join(args, " ") != "remote attach prod" {
		t.Fatalf("cmd:args = %#v", meta["cmd:args"])
	}
}

func TestRemoteSSHDialogListsHostsAndAttachesThroughTunnel(t *testing.T) {
	orig := runRemoteListCLI
	defer func() { runRemoteListCLI = orig }()
	runRemoteListCLI = func(context.Context) ([]byte, error) {
		return []byte(`{"hosts":[{"id":"ssh-1","name":"prod","host":"prod.example","username":"lin","remotePort":43143,"scope":"user"}]}`), nil
	}
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("notes", nil))
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()

	app.openRemoteSSHSelector()
	waitForShellTestUI(t, tt, "remote hosts loaded", func() bool {
		hosts := app.remoteSSHHosts.Peek()
		return len(hosts) == 1 && hosts[0].Name == "prod"
	})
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
	if payload.BlockDef.Meta["view"] != "term" || payload.BlockDef.Meta["cmd:shell"] != false {
		t.Fatalf("remote attach meta = %+v", payload.BlockDef.Meta)
	}
	args, _ := payload.BlockDef.Meta["cmd:args"].([]any)
	if len(args) != 3 || args[0] != "remote" || args[1] != "attach" || args[2] != "prod" {
		t.Fatalf("remote attach args = %#v", payload.BlockDef.Meta["cmd:args"])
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
