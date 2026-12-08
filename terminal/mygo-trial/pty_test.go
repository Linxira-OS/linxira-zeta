// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

func TestBridgePTY(t *testing.T) {
	testBridgePTY(t, false)
}

func TestNativeConnPTY(t *testing.T) {
	if library := os.Getenv("MYGO_GHOSTTY_VT"); !filepath.IsAbs(library) {
		t.Skip("set MYGO_GHOSTTY_VT to the verified native library's absolute path")
	}
	testBridgePTY(t, true)
}

func testBridgePTY(t *testing.T, native bool) {
	t.Helper()
	shell := os.Getenv("ZETA_MYGO_TEST_SHELL")
	if shell == "" {
		t.Skip("set ZETA_MYGO_TEST_SHELL to PowerShell 7 (Windows) or sh (Linux)")
	}
	if !filepath.IsAbs(shell) {
		t.Fatal("ZETA_MYGO_TEST_SHELL must be an absolute path")
	}
	dist, bin, profile := testBackendPaths(t)
	ctx, cancel := context.WithTimeout(context.Background(), 18*time.Second)
	defer cancel()
	b, err := startBackend(ctx, bin, dist, profile)
	if err != nil {
		t.Fatal(err)
	}
	defer b.close()
	view, err := b.initialView(ctx)
	if err != nil {
		t.Fatal(err)
	}

	server := httptest.NewUnstartedServer(nil)
	bridge := newBridge(server.Listener.Addr().String(), randomKey(), nil, b)
	server.Config.Handler = bridge
	server.Start()
	defer server.Close()
	prefix := server.URL + bridge.prefix
	command := `printf 'zeta-pty-ready\n'; IFS= read -r line; printf 'zeta-pty-result:%s\n' "$line"`
	options := []string{}
	input := "round-trip\n"
	if runtime.GOOS == "windows" {
		command = `[Console]::WriteLine('zeta-pty-ready'); $line = [Console]::ReadLine(); [Console]::WriteLine(('zeta-pty-result:' + $line))`
		options = []string{"-NoProfile", "-NoLogo"}
		input = "round-trip\r"
	}
	if native {
		if runtime.GOOS == "windows" {
			command = `[Console]::Write(([string][char]27 + ']877;tsp;` + nativeHello + `' + [char]27 + '\')); ` + command
			command += `; [Console]::WriteLine(('zeta-pty-size:{0}x{1}' -f [Console]::WindowWidth, [Console]::WindowHeight)); $next = [Console]::ReadLine(); [Console]::WriteLine(('zeta-pty-resumed:' + $line + '/' + $next))`
		} else {
			command = `printf '\033_tsp;%s\033\\' '` + nativeHello + `'; ` + command
			command += `; set -- $(stty size < /dev/tty); printf 'zeta-pty-size:%sx%s\n' "$2" "$1"; IFS= read -r next; printf 'zeta-pty-resumed:%s/%s\n' "$line" "$next"`
		}
	}
	meta := map[string]any{
		"view": "term", "controller": "cmd", "cmd": command,
		"cmd:cwd": filepath.Join(profile, "home"), "term:localshellpath": shell, "term:localshellopts": options,
	}
	body, err := json.Marshal(map[string]any{
		"service": "object", "method": "CreateBlock",
		"uicontext": map[string]string{"windowid": view.WindowID, "activetabid": view.TabID},
		"args":      []any{map[string]any{"meta": meta}, nil},
	})
	if err != nil {
		t.Fatal(err)
	}
	client := server.Client()
	request := func(method, path string, body io.Reader) *http.Response {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, method, prefix+path, body)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", server.URL)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return res
	}
	response := request(http.MethodPost, "/wave/service", strings.NewReader(string(body)))
	var created struct {
		ID    string `json:"data"`
		Error string `json:"error"`
	}
	err = json.NewDecoder(response.Body).Decode(&created)
	response.Body.Close()
	if err != nil || response.StatusCode != http.StatusOK || created.Error != "" || created.ID == "" {
		t.Fatalf("create terminal block: status=%d reply=%+v error=%v", response.StatusCode, created, err)
	}

	route := "tab:" + view.TabID
	config, err := websocket.NewConfig("ws"+strings.TrimPrefix(prefix, "http")+"/ws?stableid="+url.QueryEscape(route), server.URL)
	if err != nil {
		t.Fatal(err)
	}
	conn, err := config.DialContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	var rpcMu sync.Mutex
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	send := func(message map[string]any) {
		t.Helper()
		message["source"] = route
		if err := websocket.JSON.Send(conn, map[string]any{"wscommand": "rpc", "message": message}); err != nil {
			t.Fatal(err)
		}
	}
	send(map[string]any{"command": "routeannounce", "route": "$control", "data": route})
	call := func(command string, data map[string]any) error {
		rpcMu.Lock()
		defer rpcMu.Unlock()
		id := randomKey()
		message := map[string]any{"source": route, "command": command, "reqid": id, "data": data}
		if err := websocket.JSON.Send(conn, map[string]any{"wscommand": "rpc", "message": message}); err != nil {
			return err
		}
		for {
			var message struct {
				Data struct {
					ResponseID string `json:"resid"`
					Error      string `json:"error"`
				} `json:"data"`
			}
			if err := websocket.JSON.Receive(conn, &message); err != nil {
				return fmt.Errorf("%s: %w", command, err)
			}
			if message.Data.ResponseID == id {
				if message.Data.Error != "" {
					return fmt.Errorf("%s: %s", command, message.Data.Error)
				}
				return nil
			}
		}
	}
	if err := call("controllerresync", map[string]any{
		"tabid": view.TabID, "blockid": created.ID,
		"rtopts": map[string]any{"termsize": map[string]int{"rows": 24, "cols": 80}},
	}); err != nil {
		t.Fatal(err)
	}
	fileURL := prefix + "/wave/file?name=term&zoneid=" + url.QueryEscape(created.ID)
	if native {
		testNativePTY(t, ctx, client, server.URL, fileURL, created.ID, input, call)
		return
	}
	waitForOutput := func(text string) {
		t.Helper()
		tick := time.NewTicker(40 * time.Millisecond)
		defer tick.Stop()
		for {
			res := request(http.MethodGet, "/wave/file?name=term&zoneid="+url.QueryEscape(created.ID), nil)
			output, err := io.ReadAll(io.LimitReader(res.Body, 64<<10))
			res.Body.Close()
			if err != nil || (res.StatusCode != http.StatusOK && res.StatusCode != http.StatusNoContent) {
				t.Fatalf("read terminal output: status=%d error=%v", res.StatusCode, err)
			}
			if strings.Contains(string(output), text) {
				return
			}
			select {
			case <-ctx.Done():
				t.Fatalf("terminal output missing %q: %q", text, output)
			case <-tick.C:
			}
		}
	}
	waitForOutput("zeta-pty-ready")
	if err := call("controllerinput", map[string]any{"blockid": created.ID, "inputdata64": base64.StdEncoding.EncodeToString([]byte(input))}); err != nil {
		t.Fatal(err)
	}
	waitForOutput("zeta-pty-result:round-trip")
}
