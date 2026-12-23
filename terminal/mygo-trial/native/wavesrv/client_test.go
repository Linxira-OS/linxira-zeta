// SPDX-License-Identifier: Apache-2.0

package wavesrv

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

func TestServiceAndSnapshot(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/wave/service" || r.Header.Get("X-AuthKey") != "key" {
			http.Error(w, "bad", http.StatusForbidden)
			return
		}
		var req struct {
			Service string `json:"service"`
			Method  string `json:"method"`
			Args    []any  `json:"args"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Errorf("decode request: %v", err)
			http.Error(w, "bad", 400)
			return
		}
		mu.Lock()
		calls = append(calls, req.Service+"."+req.Method)
		mu.Unlock()
		var data any
		switch req.Service + "." + req.Method {
		case "workspace.SetActiveTab", "workspace.CreateTab", "object.UpdateObjectMeta":
			data = nil
		case "client.GetClientData":
			data = map[string]any{"oid": "client-1", "windowids": []string{"win-1"}}
		case "window.GetWindow":
			data = map[string]any{"oid": "win-1", "workspaceid": "ws-1"}
		case "workspace.GetWorkspace":
			data = map[string]any{"oid": "ws-1", "tabids": []string{"tab-1"}, "activetabid": "tab-1"}
		case "object.GetObject":
			oref, _ := req.Args[0].(string)
			switch oref {
			case "tab:tab-1":
				data = map[string]any{"oid": "tab-1", "layoutstate": "layout-1", "blockids": []string{"pane-1"}}
			case "layout:layout-1":
				data = map[string]any{
					"oid": "layout-1",
					"rootnode": map[string]any{
						"id": "n1", "flexDirection": "row", "size": 10,
						"children": []any{
							map[string]any{"id": "n2", "flexDirection": "row", "size": 5, "data": map[string]any{"blockId": "pane-1"}},
						},
					},
				}
			case "block:pane-1":
				data = map[string]any{"oid": "pane-1", "meta": map[string]any{"view": "pane", "pane:active": "term-1"}, "subblockids": []string{"term-1"}}
			case "block:term-1":
				data = map[string]any{"oid": "term-1", "meta": map[string]any{"view": "term"}}
			default:
				data = nil
			}
		default:
			http.Error(w, "unknown "+req.Service+"."+req.Method, 400)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": data})
	}))
	defer srv.Close()
	webURL, _ := url.Parse(srv.URL)
	c := NewClient(webURL, webURL, "key")
	ctx := t.Context()
	view, err := c.InitialView(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if view.WindowID != "win-1" || view.WorkspaceID != "ws-1" || view.TabID != "tab-1" {
		t.Fatalf("view = %+v", view)
	}
	snap, err := c.LoadSnapshot(ctx, view)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Blocks) != 2 || snap.Blocks["term-1"] == nil || snap.Layout.RootNode == nil {
		t.Fatalf("snapshot = %+v", snap)
	}
	if leaf := SnapshotBlockForLeaf(snap, "pane-1"); leaf == nil || leaf.OID != "term-1" {
		t.Fatalf("leaf block = %+v", leaf)
	}
	if err := c.SetActiveTab(ctx, "ws-1", "tab-1"); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(calls) == 0 || !strings.Contains(strings.Join(calls, ","), "workspace.SetActiveTab") {
		t.Fatalf("calls = %v", calls)
	}
}

func TestRPCAndEvents(t *testing.T) {
	var mu sync.Mutex
	gotInput := ""
	var gotTabOrder []string
	gotTabRename := ""
	gotCreatedTab, gotCreatedURL := "", ""
	wsDone := make(chan struct{})
	var srv *httptest.Server
	srv = httptest.NewServer(websocket.Handler(func(ws *websocket.Conn) {
		defer close(wsDone)
		if ws.Request().Header.Get("X-AuthKey") != "key" || ws.Request().URL.Query().Get("stableid") != "tab:tab-1" {
			t.Errorf("handshake headers = %v query=%v", ws.Request().Header, ws.Request().URL.RawQuery)
			return
		}
		for {
			var env struct {
				WSCommand string          `json:"wscommand"`
				Message   json.RawMessage `json:"message"`
			}
			if err := websocket.JSON.Receive(ws, &env); err != nil {
				return
			}
			var msg struct {
				Command string          `json:"command"`
				ReqID   string          `json:"reqid"`
				Source  string          `json:"source"`
				Data    json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(env.Message, &msg); err != nil {
				t.Errorf("message: %v", err)
				return
			}
			reply := func(data any) {
				raw, _ := json.Marshal(data)
				_ = websocket.JSON.Send(ws, map[string]any{
					"eventtype": "rpc",
					"data": map[string]any{
						"command": msg.Command, "resid": msg.ReqID, "source": "wavesrv",
						"data": json.RawMessage(raw),
					},
				})
			}
			switch msg.Command {
			case "routeannounce":
				// no response
			case "eventsub":
				reply(nil)
				_ = websocket.JSON.Send(ws, map[string]any{
					"eventtype": "rpc",
					"data": map[string]any{
						"command": "eventrecv", "source": "wavesrv",
						"data": map[string]any{"event": "config", "data": map[string]any{"ok": true}},
					},
				})
			case "controllerinput":
				var payload struct {
					InputData64 string `json:"inputdata64"`
				}
				_ = json.Unmarshal(msg.Data, &payload)
				mu.Lock()
				gotInput = payload.InputData64
				mu.Unlock()
				reply(nil)
			case "updateworkspacetabids":
				var payload struct {
					Args []json.RawMessage `json:"args"`
				}
				_ = json.Unmarshal(msg.Data, &payload)
				if len(payload.Args) == 2 {
					var tabIDs []string
					_ = json.Unmarshal(payload.Args[1], &tabIDs)
					mu.Lock()
					gotTabOrder = tabIDs
					mu.Unlock()
				}
				reply(nil)
			case "updatetabname":
				var payload struct {
					Args []json.RawMessage `json:"args"`
				}
				_ = json.Unmarshal(msg.Data, &payload)
				if len(payload.Args) == 2 {
					var tabID, name string
					_ = json.Unmarshal(payload.Args[0], &tabID)
					_ = json.Unmarshal(payload.Args[1], &name)
					mu.Lock()
					gotTabRename = tabID + "=" + name
					mu.Unlock()
				}
				reply(nil)
			case "createblock":
				var payload struct {
					TabID    string `json:"tabid"`
					BlockDef struct {
						Meta map[string]any `json:"meta"`
					} `json:"blockdef"`
				}
				_ = json.Unmarshal(msg.Data, &payload)
				mu.Lock()
				gotCreatedTab = payload.TabID
				gotCreatedURL, _ = payload.BlockDef.Meta["url"].(string)
				mu.Unlock()
				reply("block:block-new")
			default:
				reply(nil)
			}
		}
	}))
	defer srv.Close()
	wsURL, _ := url.Parse(srv.URL)
	c := NewClient(wsURL, wsURL, "key")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := c.Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	if err := rpc.Subscribe(ctx, "config", nil, true); err != nil {
		t.Fatal(err)
	}
	select {
	case ev := <-rpc.Events():
		if ev.Event != "config" {
			t.Fatalf("event = %+v", ev)
		}
	case <-ctx.Done():
		t.Fatal("timeout waiting for event")
	}
	if err := rpc.ControllerInput(ctx, "term-1", []byte("hello")); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	got := gotInput
	mu.Unlock()
	if got != "aGVsbG8=" {
		t.Fatalf("input64 = %q", got)
	}
	if err := rpc.ResizeTerminal(ctx, "tab-1", "term-1", 90, 30); err != nil {
		t.Fatal(err)
	}
	if err := rpc.UpdateWorkspaceTabIDs(ctx, "ws-1", []string{"tab-2", "tab-1"}); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	tabOrder := append([]string(nil), gotTabOrder...)
	mu.Unlock()
	if strings.Join(tabOrder, ",") != "tab-2,tab-1" {
		t.Fatalf("tab order payload = %v", tabOrder)
	}
	if err := rpc.UpdateTabName(ctx, "tab-1", "Focus"); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	rename := gotTabRename
	mu.Unlock()
	if rename != "tab-1=Focus" {
		t.Fatalf("tab rename payload = %q", rename)
	}
	blockID, err := rpc.CreateBlock(ctx, "tab-1", map[string]any{
		"meta": map[string]any{"view": "web", "url": "https://example.com/"},
	}, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if blockID != "block-new" {
		t.Fatalf("created block id = %q", blockID)
	}
	mu.Lock()
	createdTab, createdURL := gotCreatedTab, gotCreatedURL
	mu.Unlock()
	if createdTab != "tab-1" || createdURL != "https://example.com/" {
		t.Fatalf("createblock payload tab=%q url=%q", createdTab, createdURL)
	}
	if err := rpc.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case <-wsDone:
	case <-time.After(2 * time.Second):
		t.Fatal("websocket server did not close")
	}
}

func TestRPCCommandHandlerAndExtraRoute(t *testing.T) {
	type response struct {
		ResID  string          `json:"resid"`
		Source string          `json:"source"`
		Error  string          `json:"error"`
		Data   json.RawMessage `json:"data"`
	}
	var mu sync.Mutex
	var routes []string
	responses := make(chan response, 2)
	wsDone := make(chan struct{})
	srv := httptest.NewServer(websocket.Handler(func(ws *websocket.Conn) {
		defer close(wsDone)
		seenElectron := false
		for {
			var env struct {
				WSCommand string          `json:"wscommand"`
				Message   json.RawMessage `json:"message"`
			}
			if err := websocket.JSON.Receive(ws, &env); err != nil {
				return
			}
			var msg struct {
				Command string          `json:"command"`
				ReqID   string          `json:"reqid"`
				ResID   string          `json:"resid"`
				Source  string          `json:"source"`
				Data    json.RawMessage `json:"data"`
				Error   string          `json:"error"`
			}
			if err := json.Unmarshal(env.Message, &msg); err != nil {
				t.Errorf("message: %v", err)
				return
			}
			if msg.Command == "routeannounce" {
				mu.Lock()
				routes = append(routes, msg.Source)
				mu.Unlock()
				if msg.Source == "electron" && !seenElectron {
					seenElectron = true
					_ = websocket.JSON.Send(ws, map[string]any{
						"eventtype": "rpc",
						"data": map[string]any{
							"command": "webtablist", "reqid": "req-1",
							"data": map[string]any{"blockid": "b1"},
						},
					})
					_ = websocket.JSON.Send(ws, map[string]any{
						"eventtype": "rpc",
						"data": map[string]any{
							"command": "webfail", "reqid": "req-2",
							"data": map[string]any{},
						},
					})
				}
				continue
			}
			if msg.ResID != "" {
				responses <- response{ResID: msg.ResID, Source: msg.Source, Error: msg.Error, Data: msg.Data}
			}
		}
	}))
	defer srv.Close()
	wsURL, _ := url.Parse(srv.URL)
	c := NewClient(wsURL, wsURL, "key")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := c.Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	rpc.SetCommandHandler(func(_ context.Context, command string, raw json.RawMessage) (any, error) {
		switch command {
		case "webtablist":
			return []string{"t1"}, nil
		default:
			return nil, errors.New("boom")
		}
	})
	if err := rpc.AnnounceRoute("electron"); err != nil {
		t.Fatal(err)
	}
	got := map[string]response{}
	for len(got) < 2 {
		select {
		case r := <-responses:
			got[r.ResID] = r
		case <-ctx.Done():
			t.Fatalf("timed out waiting for command responses: %+v", got)
		}
	}
	if string(got["req-1"].Data) != `["t1"]` || got["req-1"].Error != "" {
		t.Fatalf("webtablist response = %+v data=%s", got["req-1"], got["req-1"].Data)
	}
	if got["req-2"].Error != "boom" {
		t.Fatalf("error response = %+v", got["req-2"])
	}
	mu.Lock()
	defer mu.Unlock()
	joined := strings.Join(routes, ",")
	if !strings.Contains(joined, "tab:tab-1") || !strings.Contains(joined, "electron") {
		t.Fatalf("announced routes = %v", routes)
	}
	_ = rpc.Close()
	select {
	case <-wsDone:
	case <-time.After(2 * time.Second):
		t.Fatal("websocket server did not close")
	}
}

func TestRPCJobStatusFileOpsAndRestart(t *testing.T) {
	var mu sync.Mutex
	var order []string
	gotReadPath, gotWritePath, gotWriteData := "", "", ""
	gotResyncTab, gotResyncBlock := "", ""
	gotResyncCols, gotResyncRows := 0, 0
	srv := httptest.NewServer(websocket.Handler(func(ws *websocket.Conn) {
		for {
			var env struct {
				WSCommand string          `json:"wscommand"`
				Message   json.RawMessage `json:"message"`
			}
			if err := websocket.JSON.Receive(ws, &env); err != nil {
				return
			}
			var msg struct {
				Command string          `json:"command"`
				ReqID   string          `json:"reqid"`
				Data    json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(env.Message, &msg); err != nil {
				t.Errorf("message: %v", err)
				return
			}
			reply := func(data any) {
				raw, _ := json.Marshal(data)
				_ = websocket.JSON.Send(ws, map[string]any{
					"eventtype": "rpc",
					"data": map[string]any{
						"command": msg.Command, "resid": msg.ReqID, "source": "wavesrv",
						"data": json.RawMessage(raw),
					},
				})
			}
			switch msg.Command {
			case "routeannounce":
			case "blockjobstatus":
				var blockID string
				_ = json.Unmarshal(msg.Data, &blockID)
				reply(map[string]any{
					"blockid": blockID, "jobid": "job-1", "status": "connected",
					"versionts": 42, "cmdexitcode": 7,
				})
			case "fileread":
				var payload FileData
				_ = json.Unmarshal(msg.Data, &payload)
				if payload.Info != nil {
					mu.Lock()
					gotReadPath = payload.Info.Path
					mu.Unlock()
				}
				reply(FileData{
					Info:   &FileInfo{Path: gotReadPath, Name: "note.md", Size: 5},
					Data64: base64.StdEncoding.EncodeToString([]byte("hello")),
				})
			case "filewrite":
				var payload FileData
				_ = json.Unmarshal(msg.Data, &payload)
				if payload.Info != nil {
					mu.Lock()
					gotWritePath = payload.Info.Path
					gotWriteData = payload.Data64
					mu.Unlock()
				}
				reply(nil)
			case "controllerdestroy":
				var blockID string
				_ = json.Unmarshal(msg.Data, &blockID)
				mu.Lock()
				order = append(order, "destroy:"+blockID)
				mu.Unlock()
				reply(nil)
			case "controllerresync":
				var payload struct {
					TabID   string `json:"tabid"`
					BlockID string `json:"blockid"`
					RTOpts  struct {
						TermSize struct {
							Cols int `json:"cols"`
							Rows int `json:"rows"`
						} `json:"termsize"`
					} `json:"rtopts"`
				}
				_ = json.Unmarshal(msg.Data, &payload)
				mu.Lock()
				order = append(order, "resync:"+payload.BlockID)
				gotResyncTab, gotResyncBlock = payload.TabID, payload.BlockID
				gotResyncCols, gotResyncRows = payload.RTOpts.TermSize.Cols, payload.RTOpts.TermSize.Rows
				mu.Unlock()
				reply(nil)
			default:
				reply(nil)
			}
		}
	}))
	defer srv.Close()
	wsURL, _ := url.Parse(srv.URL)
	c := NewClient(wsURL, wsURL, "key")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := c.Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()

	status, err := rpc.BlockJobStatus(ctx, "block-1")
	if err != nil {
		t.Fatalf("BlockJobStatus: %v", err)
	}
	if status.BlockID != "block-1" || status.JobID != "job-1" || status.Status != "connected" ||
		status.VersionTs != 42 || status.CmdExitCode == nil || *status.CmdExitCode != 7 {
		t.Fatalf("job status = %+v", status)
	}
	uri := FormatRemoteURI("box", "/remote/note.md")
	if uri != "wsh://box//remote/note.md" {
		t.Fatalf("FormatRemoteURI = %q", uri)
	}
	if got := FormatRemoteURI("", "~/note.md"); got != "wsh://local/~/note.md" {
		t.Fatalf("FormatRemoteURI local = %q", got)
	}
	file, err := rpc.FileRead(ctx, uri)
	if err != nil {
		t.Fatalf("FileRead: %v", err)
	}
	if file.Info == nil || file.Info.Name != "note.md" || file.Data64 != base64.StdEncoding.EncodeToString([]byte("hello")) {
		t.Fatalf("file read = %+v", file)
	}
	if err := rpc.FileWrite(ctx, uri, []byte("updated")); err != nil {
		t.Fatalf("FileWrite: %v", err)
	}
	if err := rpc.RestartTerminal(ctx, "tab-1", "block-1", 120, 40); err != nil {
		t.Fatalf("RestartTerminal: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if gotReadPath != uri {
		t.Fatalf("fileread path = %q, want %q", gotReadPath, uri)
	}
	if gotWritePath != uri || gotWriteData != base64.StdEncoding.EncodeToString([]byte("updated")) {
		t.Fatalf("filewrite path=%q data=%q", gotWritePath, gotWriteData)
	}
	if len(order) != 2 || order[0] != "destroy:block-1" || order[1] != "resync:block-1" {
		t.Fatalf("restart order = %v", order)
	}
	if gotResyncTab != "tab-1" || gotResyncBlock != "block-1" || gotResyncCols != 120 || gotResyncRows != 40 {
		t.Fatalf("resync payload = tab=%q block=%q size=%dx%d", gotResyncTab, gotResyncBlock, gotResyncCols, gotResyncRows)
	}
}

func TestRPCAnswersServerPing(t *testing.T) {
	pong := make(chan map[string]any, 1)
	srv := httptest.NewServer(websocket.Handler(func(ws *websocket.Conn) {
		// Dial sends routeannounce first; then send a server ping and read pong.
		var first map[string]any
		_ = websocket.JSON.Receive(ws, &first)
		_ = websocket.JSON.Send(ws, map[string]any{"type": "ping", "stime": 1})
		for {
			var msg map[string]any
			if err := websocket.JSON.Receive(ws, &msg); err != nil {
				return
			}
			if msg["type"] == "pong" {
				select {
				case pong <- msg:
				default:
				}
				return
			}
		}
	}))
	defer srv.Close()
	wsURL, _ := url.Parse(srv.URL)
	c := NewClient(wsURL, wsURL, "key")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	rpc, err := c.Dial(ctx, "tab:tab-1")
	if err != nil {
		t.Fatal(err)
	}
	defer rpc.Close()
	select {
	case msg := <-pong:
		if msg["type"] != "pong" {
			t.Fatalf("pong = %v", msg)
		}
	case <-ctx.Done():
		t.Fatal("timed out waiting for pong")
	}
}

func TestListTerminalSessionsServiceCall(t *testing.T) {
	var mu sync.Mutex
	var gotBody struct {
		Service string            `json:"service"`
		Method  string            `json:"method"`
		Args    []json.RawMessage `json:"args"`
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/wave/service" || r.Header.Get("X-AuthKey") != "key" {
			http.Error(w, "bad", http.StatusForbidden)
			return
		}
		mu.Lock()
		defer mu.Unlock()
		if err := json.NewDecoder(r.Body).Decode(&gotBody); err != nil {
			http.Error(w, "bad", 400)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "data": []map[string]any{{
			"jobid": "job-1", "kind": "shell", "connection": "ssh://box",
			"cmd": "/bin/bash", "cwd": "/srv/app", "attachedblockid": "block-1",
			"managerstatus": "running", "connected": true, "startts": 10,
			"unexpectedfield": "tolerated",
		}}})
	}))
	defer srv.Close()
	webURL, _ := url.Parse(srv.URL)
	sessions, err := NewClient(webURL, webURL, "key").ListTerminalSessions(context.Background())
	if err != nil {
		t.Fatalf("ListTerminalSessions: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if gotBody.Service != "job" || gotBody.Method != "ListTerminalSessions" || len(gotBody.Args) != 0 {
		t.Fatalf("service request = %+v", gotBody)
	}
	if len(sessions) != 1 {
		t.Fatalf("sessions = %+v", sessions)
	}
	got := sessions[0]
	if got.JobID != "job-1" || got.Kind != "shell" || got.Connection != "ssh://box" ||
		got.Cmd != "/bin/bash" || got.Cwd != "/srv/app" || got.AttachedBlockID != "block-1" ||
		got.ManagerStatus != "running" || !got.Connected || got.StartTs != 10 {
		t.Fatalf("session = %+v", got)
	}
}

func TestListTerminalSessionsSkipsMalformedRows(t *testing.T) {
	payload := json.RawMessage(`[
		{"jobid":"job-1","cmd":"/bin/bash","connection":"ssh://box","managerstatus":"running"},
		null,
		"not-an-object",
		{"cmd":"/bin/zsh"},
		{"jobid":"   "},
		{"jobid":"job-2","cmd":"/usr/bin/make","managerstatus":"done","unknown":{"nested":true}},
		{"jobid":"job-3","cmdargs":["-l"],"connected":false,"startts":1000}
	]`)
	sessions, err := parseTerminalSessions(payload)
	if err != nil {
		t.Fatalf("parseTerminalSessions: %v", err)
	}
	if len(sessions) != 3 {
		t.Fatalf("sessions = %+v, want 3 valid rows", sessions)
	}
	if sessions[0].JobID != "job-1" || sessions[1].JobID != "job-2" || sessions[2].JobID != "job-3" {
		t.Fatalf("row order changed: %+v", sessions)
	}
	if sessions[2].CmdArgs[0] != "-l" || sessions[2].StartTs != 1000 {
		t.Fatalf("job-3 fields = %+v", sessions[2])
	}
}

func TestListTerminalSessionsPayloadShapes(t *testing.T) {
	if sessions, err := parseTerminalSessions(nil); err != nil || sessions != nil {
		t.Fatalf("empty payload = %+v, %v", sessions, err)
	}
	if sessions, err := parseTerminalSessions(json.RawMessage("null")); err != nil || sessions != nil {
		t.Fatalf("null payload = %+v, %v", sessions, err)
	}
	if sessions, err := parseTerminalSessions(json.RawMessage("[]")); err != nil || len(sessions) != 0 {
		t.Fatalf("empty list = %+v, %v", sessions, err)
	}
	if _, err := parseTerminalSessions(json.RawMessage(`{"jobid":"job-1"}`)); err == nil {
		t.Fatal("object payload should be an error")
	}
}

func TestListTerminalSessionsServiceErrorSurfaces(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "job store unavailable"})
	}))
	defer srv.Close()
	webURL, _ := url.Parse(srv.URL)
	_, err := NewClient(webURL, webURL, "key").ListTerminalSessions(context.Background())
	if err == nil || !strings.Contains(err.Error(), "job store unavailable") {
		t.Fatalf("error = %v, want the backend error", err)
	}
}
