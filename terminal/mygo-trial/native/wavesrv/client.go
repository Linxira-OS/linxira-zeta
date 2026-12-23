// SPDX-License-Identifier: Apache-2.0

package wavesrv

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/websocket"
)

const authKeyHeader = "X-AuthKey"

// Client talks to the local wavesrv HTTP service and WSH RPC websocket.
type Client struct {
	web, ws *url.URL
	key     string
	http    *http.Client
}

// NewClient creates a client for validated loopback endpoints.
func NewClient(web, ws *url.URL, authKey string) *Client {
	transport := &http.Transport{Proxy: nil}
	return &Client{
		web: web, ws: ws, key: authKey,
		http: &http.Client{
			Transport: transport,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

// HTTPClient exposes the internal HTTP client for callers that stream files.
func (c *Client) HTTPClient() *http.Client { return c.http }

// AuthKeyHeader returns the header name used for backend auth.
func AuthKeyHeader() string { return authKeyHeader }

// WebURL returns the base web endpoint.
func (c *Client) WebURL() *url.URL { return c.web }

// AuthKey returns the backend authentication key for callers that must
// construct their own requests (for example the native terminal stream).
func (c *Client) AuthKey() string { return c.key }

// TermFileURL builds the wavesrv `/wave/file` endpoint for a terminal block.
func (c *Client) TermFileURL(blockID string) string {
	base := strings.TrimRight(c.web.String(), "/") + "/wave/file"
	q := url.Values{}
	q.Set("name", "term")
	q.Set("zoneid", blockID)
	return base + "?" + q.Encode()
}

// WSURL returns the base websocket endpoint.
func (c *Client) WSURL() *url.URL { return c.ws }

type serviceRequest struct {
	Service   string     `json:"service"`
	Method    string     `json:"method"`
	UIContext *UIContext `json:"uicontext,omitempty"`
	Args      []any      `json:"args"`
}

type serviceReply struct {
	Success bool              `json:"success,omitempty"`
	Error   string            `json:"error,omitempty"`
	Data    json.RawMessage   `json:"data,omitempty"`
	Updates []json.RawMessage `json:"updates,omitempty"`
}

// Service calls a wavesrv service method over HTTP. It decodes `data` into
// dst when dst is non-nil. uiCtx may be nil for methods that do not need it.
func (c *Client) Service(ctx context.Context, service, method string, uiCtx *UIContext, dst any, args ...any) error {
	if args == nil {
		args = []any{}
	}
	body, err := json.Marshal(serviceRequest{Service: service, Method: method, UIContext: uiCtx, Args: args})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.web.String()+"/wave/service", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set(authKeyHeader, c.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s.%s: %s", service, method, resp.Status)
	}
	var reply serviceReply
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&reply); err != nil {
		return err
	}
	if reply.Error != "" {
		return fmt.Errorf("%s.%s: %s", service, method, reply.Error)
	}
	if dst != nil && len(reply.Data) != 0 && string(reply.Data) != "null" {
		if err := json.Unmarshal(reply.Data, dst); err != nil {
			return fmt.Errorf("decode %s.%s: %w", service, method, err)
		}
	}
	return nil
}

func randomRequestID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("req-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

// RPC is a single WSH websocket connection with a stable route id.
type RPC struct {
	client  *Client
	conn    *websocket.Conn
	route   string
	writeMu sync.Mutex

	mu      sync.Mutex
	pending map[string]chan rpcMessage
	events  chan WaveEvent
	closed  chan struct{}
	closeMu sync.Once
	readErr error

	cmdMu sync.RWMutex
	cmdFn func(context.Context, string, json.RawMessage) (any, error)
}

type rpcMessage struct {
	Command string          `json:"command,omitempty"`
	ReqID   string          `json:"reqid,omitempty"`
	ResID   string          `json:"resid,omitempty"`
	Route   string          `json:"route,omitempty"`
	Source  string          `json:"source,omitempty"`
	Cont    bool            `json:"cont,omitempty"`
	Error   string          `json:"error,omitempty"`
	Data    json.RawMessage `json:"data,omitempty"`
}

type wsEnvelope struct {
	Type      string          `json:"type,omitempty"`
	EventType string          `json:"eventtype,omitempty"`
	Data      json.RawMessage `json:"data,omitempty"`
}

// Dial connects the WSH websocket with a stable route id. For a tab-scoped
// connection stableID is typically "tab:<tabID>".
func (c *Client) Dial(ctx context.Context, stableID string) (*RPC, error) {
	if stableID == "" {
		return nil, errors.New("wavesrv: stable id is required")
	}
	wsURL := *c.ws
	if wsURL.Scheme == "http" {
		wsURL.Scheme = "ws"
	} else if wsURL.Scheme == "https" {
		wsURL.Scheme = "wss"
	}
	wsURL.Path = strings.TrimRight(wsURL.Path, "/") + "/ws"
	q := wsURL.Query()
	q.Set("stableid", stableID)
	wsURL.RawQuery = q.Encode()

	origin := &url.URL{Scheme: "http", Host: wsURL.Host}
	cfg, err := websocket.NewConfig(wsURL.String(), origin.String())
	if err != nil {
		return nil, err
	}
	cfg.Header.Set(authKeyHeader, c.key)
	conn, err := cfg.DialContext(ctx)
	if err != nil {
		return nil, err
	}
	r := &RPC{
		client:  c,
		conn:    conn,
		route:   stableID,
		pending: make(map[string]chan rpcMessage),
		events:  make(chan WaveEvent, 256),
		closed:  make(chan struct{}),
	}
	if err := r.sendRaw(rpcMessage{Command: "routeannounce", Route: "$control", Source: r.route, Data: rawString(r.route)}); err != nil {
		conn.Close()
		return nil, err
	}
	go r.readLoop()
	return r, nil
}

func rawString(s string) json.RawMessage {
	b, _ := json.Marshal(s)
	return b
}

// SetCommandHandler installs the handler for RPC commands routed to this
// connection (for example Electron-era webtab/webselector commands).
func (r *RPC) SetCommandHandler(fn func(context.Context, string, json.RawMessage) (any, error)) {
	r.cmdMu.Lock()
	r.cmdFn = fn
	r.cmdMu.Unlock()
}

// AnnounceRoute advertises an additional route on this connection, as the
// Electron main process does with the "electron" route.
func (r *RPC) AnnounceRoute(route string) error {
	if route == "" {
		return nil
	}
	return r.sendRaw(rpcMessage{
		Command: "routeannounce", Route: "$control", Source: route, Data: rawString(route),
	})
}

// Route returns the connection route id.
func (r *RPC) Route() string { return r.route }

// Events returns the event stream. Events are delivered from the read loop.
func (r *RPC) Events() <-chan WaveEvent { return r.events }

// Done closes when the connection ends.
func (r *RPC) Done() <-chan struct{} { return r.closed }

// Close closes the websocket and fails pending calls.
func (r *RPC) Close() error {
	var err error
	r.closeMu.Do(func() {
		close(r.closed)
		err = r.conn.Close()
		r.mu.Lock()
		for id, ch := range r.pending {
			delete(r.pending, id)
			close(ch)
		}
		r.mu.Unlock()
		close(r.events)
	})
	return err
}

func (r *RPC) sendRaw(msg rpcMessage) error {
	r.writeMu.Lock()
	defer r.writeMu.Unlock()
	env := map[string]any{"wscommand": "rpc", "message": msg}
	return websocket.JSON.Send(r.conn, env)
}

// Call performs one request/response RPC. data and dst may be nil.
func (r *RPC) Call(ctx context.Context, command string, data any, dst any) error {
	reqID := randomRequestID()
	var rawData json.RawMessage
	if data != nil {
		b, err := json.Marshal(data)
		if err != nil {
			return err
		}
		rawData = b
	}
	ch := make(chan rpcMessage, 1)
	r.mu.Lock()
	select {
	case <-r.closed:
		r.mu.Unlock()
		return errors.New("wavesrv: rpc connection closed")
	default:
	}
	r.pending[reqID] = ch
	r.mu.Unlock()
	msg := rpcMessage{Source: r.route, Command: command, ReqID: reqID}
	if len(rawData) != 0 {
		msg.Data = rawData
	}
	if err := r.sendRaw(msg); err != nil {
		r.mu.Lock()
		delete(r.pending, reqID)
		r.mu.Unlock()
		return err
	}
	select {
	case reply, ok := <-ch:
		if !ok {
			return errors.New("wavesrv: rpc connection closed")
		}
		if reply.Error != "" {
			return fmt.Errorf("%s: %s", command, reply.Error)
		}
		if dst != nil && len(reply.Data) != 0 && string(reply.Data) != "null" {
			if err := json.Unmarshal(reply.Data, dst); err != nil {
				return fmt.Errorf("decode %s: %w", command, err)
			}
		}
		return nil
	case <-ctx.Done():
		r.mu.Lock()
		delete(r.pending, reqID)
		r.mu.Unlock()
		return ctx.Err()
	case <-r.closed:
		return errors.New("wavesrv: rpc connection closed")
	}
}

func (r *RPC) readLoop() {
	defer func() {
		_ = r.Close()
	}()
	for {
		var env wsEnvelope
		if err := websocket.JSON.Receive(r.conn, &env); err != nil {
			r.mu.Lock()
			r.readErr = err
			r.mu.Unlock()
			return
		}
		if env.Type == "ping" {
			r.writeMu.Lock()
			err := websocket.JSON.Send(r.conn, map[string]any{
				"type": "pong", "stime": time.Now().UnixMilli(),
			})
			r.writeMu.Unlock()
			if err != nil {
				return
			}
			continue
		}
		if env.Type == "pong" || (env.EventType == "" && len(env.Data) == 0) {
			continue
		}
		var msg rpcMessage
		if strings.EqualFold(env.EventType, "rpc") || env.EventType == "" {
			if err := json.Unmarshal(env.Data, &msg); err != nil {
				continue
			}
		} else {
			// Some transports send the RpcMessage directly in data.
			if err := json.Unmarshal(env.Data, &msg); err != nil {
				continue
			}
		}
		if msg.ResID != "" {
			r.mu.Lock()
			ch := r.pending[msg.ResID]
			if !msg.Cont && ch != nil {
				delete(r.pending, msg.ResID)
			}
			r.mu.Unlock()
			if ch != nil {
				if !msg.Cont {
					ch <- msg
					close(ch)
				}
			}
			continue
		}
		if msg.Command == "eventrecv" {
			var ev WaveEvent
			if json.Unmarshal(msg.Data, &ev) == nil {
				select {
				case r.events <- ev:
				default:
					// Keep the read loop responsive under a burst; consumers
					// can resubscribe/refetch state after a full buffer.
				}
			}
			continue
		}
		if msg.Command != "" && msg.ReqID != "" {
			req := msg
			go r.handleCommand(req)
			continue
		}
	}
}

func (r *RPC) handleCommand(msg rpcMessage) {
	r.cmdMu.RLock()
	fn := r.cmdFn
	r.cmdMu.RUnlock()
	reply := rpcMessage{ResID: msg.ReqID, Source: r.route}
	if fn == nil {
		reply.Error = fmt.Sprintf("command %q not implemented", msg.Command)
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		result, err := fn(ctx, msg.Command, msg.Data)
		cancel()
		if err != nil {
			reply.Error = err.Error()
		} else if result != nil {
			raw, err := json.Marshal(result)
			if err != nil {
				reply.Error = err.Error()
			} else {
				reply.Data = raw
			}
		}
	}
	if err := r.sendRaw(reply); err != nil {
		return
	}
}

// Subscribe asks wavesrv's wps broker to send events to this route.
func (r *RPC) Subscribe(ctx context.Context, event string, scopes []string, allScopes bool) error {
	if scopes == nil {
		scopes = []string{}
	}
	return r.Call(ctx, "eventsub", map[string]any{
		"event": event, "scopes": scopes, "allscopes": allScopes,
	}, nil)
}

// Unsubscribe removes one event subscription.
func (r *RPC) Unsubscribe(ctx context.Context, event string) error {
	return r.Call(ctx, "eventunsub", event, nil)
}

// ResizeTerminal sends a terminal grid size change through controllerinput.
func (r *RPC) ResizeTerminal(ctx context.Context, tabID, blockID string, cols, rows int) error {
	return r.Call(ctx, "controllerinput", map[string]any{
		"blockid":  blockID,
		"termsize": map[string]int{"rows": rows, "cols": cols},
	}, nil)
}

// ControllerInputRaw calls controllerinput with arbitrary additional fields.
func (r *RPC) ControllerInputRaw(ctx context.Context, blockID string, extra map[string]any) error {
	data := map[string]any{"blockid": blockID}
	for k, v := range extra {
		data[k] = v
	}
	return r.Call(ctx, "controllerinput", data, nil)
}

// ControllerInput sends base64 input bytes to a terminal block.
func (r *RPC) ControllerInput(ctx context.Context, blockID string, input []byte) error {
	return r.Call(ctx, "controllerinput", map[string]any{
		"blockid": blockID, "inputdata64": encodeBase64(input),
	}, nil)
}

func encodeBase64(b []byte) string {
	return base64.StdEncoding.EncodeToString(b)
}

// ResyncTerminal asks wavesrv to attach/start the terminal controller for a block.
func (r *RPC) ResyncTerminal(ctx context.Context, tabID, blockID string, cols, rows int) error {
	return r.Call(ctx, "controllerresync", map[string]any{
		"tabid": tabID, "blockid": blockID,
		"rtopts": map[string]any{"termsize": map[string]int{"rows": rows, "cols": cols}},
	}, nil)
}

// ControllerDestroy asks wavesrv to discard the controller for a block.
func (r *RPC) ControllerDestroy(ctx context.Context, blockID string) error {
	return r.Call(ctx, "controllerdestroy", blockID, nil)
}

// RestartTerminal destroys and resyncs a terminal block controller so a
// connection or durability change starts a fresh session.
func (r *RPC) RestartTerminal(ctx context.Context, tabID, blockID string, cols, rows int) error {
	if err := r.ControllerDestroy(ctx, blockID); err != nil {
		return err
	}
	return r.ResyncTerminal(ctx, tabID, blockID, cols, rows)
}

// ControllerStatus fetches the shell controller's live process/resource
// status through the block service. Older backends leave the resource fields
// empty; callers must treat that as unknown/unsupported, not as zero limits.
func (c *Client) ControllerStatus(ctx context.Context, blockID string) (*ControllerStatusData, error) {
	var data ControllerStatusData
	if err := c.Service(ctx, "block", "GetControllerStatus", nil, &data, blockID); err != nil {
		return nil, err
	}
	return &data, nil
}

// SetResourceLimits asks the block controller to enforce CPU cores (0 =
// unlimited) and memory MB (0 = unlimited) for one terminal block.
func (c *Client) SetResourceLimits(ctx context.Context, blockID string, cpuCores float64, memoryMB int64) (*ControllerStatusData, error) {
	var data ControllerStatusData
	if err := c.Service(ctx, "block", "SetResourceLimits", nil, &data, blockID, cpuCores, memoryMB); err != nil {
		return nil, err
	}
	return &data, nil
}

// ListTerminalSessions lists the durable shell/task sessions this terminal's
// job controller manages. It reads the job service projection only: no agent
// or conversation storage is involved.
func (c *Client) ListTerminalSessions(ctx context.Context) ([]TerminalSession, error) {
	var raw json.RawMessage
	if err := c.Service(ctx, "job", "ListTerminalSessions", nil, &raw); err != nil {
		return nil, err
	}
	return parseTerminalSessions(raw)
}

// parseTerminalSessions decodes the job service payload leniently: rows that
// are not objects or carry no job id are skipped, and unknown fields are
// ignored so newer backends keep working.
func parseTerminalSessions(raw json.RawMessage) ([]TerminalSession, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(raw, &rows); err != nil {
		return nil, fmt.Errorf("decode job.ListTerminalSessions: %w", err)
	}
	sessions := make([]TerminalSession, 0, len(rows))
	for _, row := range rows {
		var session TerminalSession
		if err := json.Unmarshal(row, &session); err != nil {
			continue
		}
		if strings.TrimSpace(session.JobID) == "" {
			continue
		}
		sessions = append(sessions, session)
	}
	return sessions, nil
}

// BlockJobStatus fetches durable/job status for a block over WSH.
func (r *RPC) BlockJobStatus(ctx context.Context, blockID string) (*BlockJobStatusData, error) {
	var data BlockJobStatusData
	if err := r.Call(ctx, "blockjobstatus", blockID, &data); err != nil {
		return nil, err
	}
	return &data, nil
}

// FileRead reads a local or remote file over WSH (`fileread`). Remote paths
// use FormatRemoteURI output.
func (r *RPC) FileRead(ctx context.Context, path string) (*FileData, error) {
	var data FileData
	if err := r.Call(ctx, "fileread", FileData{Info: &FileInfo{Path: path}}, &data); err != nil {
		return nil, err
	}
	return &data, nil
}

// FileWrite writes file bytes over WSH (`filewrite`), base64-encoding data.
func (r *RPC) FileWrite(ctx context.Context, path string, data []byte) error {
	return r.Call(ctx, "filewrite", FileData{
		Info:   &FileInfo{Path: path},
		Data64: encodeBase64(data),
	}, nil)
}

// SetMeta updates wave object metadata over WSH.
func (r *RPC) SetMeta(ctx context.Context, oref string, meta map[string]any) error {
	return r.Call(ctx, "setmeta", map[string]any{"oref": oref, "meta": meta}, nil)
}

// UpdateWorkspaceTabIDs persists the workspace tab order over WSH.
func (r *RPC) UpdateWorkspaceTabIDs(ctx context.Context, workspaceID string, tabIDs []string) error {
	return r.Call(ctx, "updateworkspacetabids", map[string]any{
		"args": []any{workspaceID, tabIDs},
	}, nil)
}

// UpdateTabName renames a tab over WSH.
func (r *RPC) UpdateTabName(ctx context.Context, tabID, name string) error {
	return r.Call(ctx, "updatetabname", map[string]any{
		"args": []any{tabID, name},
	}, nil)
}

// CreateBlock creates a block and queues its layout insertion over WSH.
func (r *RPC) CreateBlock(ctx context.Context, tabID string, blockDef map[string]any, targetBlockID, targetAction string) (string, error) {
	data := map[string]any{
		"tabid":    tabID,
		"blockdef": blockDef,
		"focused":  true,
	}
	if targetBlockID != "" && targetAction != "" {
		data["targetblockid"] = targetBlockID
		data["targetaction"] = targetAction
	}
	var oref string
	if err := r.Call(ctx, "createblock", data, &oref); err != nil {
		return "", err
	}
	if i := strings.IndexByte(oref, ':'); i >= 0 {
		return oref[i+1:], nil
	}
	return oref, nil
}

// BlockInfo fetches block identity over WSH.
func (r *RPC) BlockInfo(ctx context.Context, blockID string) (*BlockInfoData, error) {
	var data BlockInfoData
	if err := r.Call(ctx, "blockinfo", blockID, &data); err != nil {
		return nil, err
	}
	return &data, nil
}

// CreateSubBlock creates a child block in a pane block.
func (r *RPC) CreateSubBlock(ctx context.Context, parentBlockID string, blockDef *BlockDef) (string, error) {
	var oref string
	if err := r.Call(ctx, "createsubblock", map[string]any{
		"parentblockid": parentBlockID, "blockdef": blockDef,
	}, &oref); err != nil {
		return "", err
	}
	if i := strings.IndexByte(oref, ':'); i >= 0 {
		return oref[i+1:], nil
	}
	return oref, nil
}

// DeleteBlock removes a block and queues its layout leaf removal.
func (r *RPC) DeleteBlock(ctx context.Context, blockID string) error {
	return r.Call(ctx, "deleteblock", map[string]any{"blockid": blockID}, nil)
}

// DeleteSubBlock removes a child block from its parent pane.
func (r *RPC) DeleteSubBlock(ctx context.Context, blockID string) error {
	return r.Call(ctx, "deletesubblock", map[string]any{"blockid": blockID}, nil)
}

// ConvertBlockToPane converts a leaf block into a pane block.
func (r *RPC) ConvertBlockToPane(ctx context.Context, tabID, blockID string) (string, error) {
	var paneID string
	if err := r.Call(ctx, "convertblocktopane", map[string]any{
		"tabid": tabID, "blockid": blockID,
	}, &paneID); err != nil {
		return "", err
	}
	return paneID, nil
}
