// SPDX-License-Identifier: Apache-2.0

// Package wavesrv is a minimal native Go client for Zeta Terminal's wavesrv
// backend: the HTTP service endpoint (`/wave/service`), the WebSocket WSH RPC
// transport (`/ws`), and typed workspace/layout snapshots.
package wavesrv

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
)

// Window mirrors waveobj.Window.
type Window struct {
	OID         string         `json:"oid"`
	Version     int            `json:"version"`
	WorkspaceID string         `json:"workspaceid"`
	Meta        map[string]any `json:"meta,omitempty"`
}

// Workspace mirrors waveobj.Workspace.
type Workspace struct {
	OID         string         `json:"oid"`
	Version     int            `json:"version"`
	Name        string         `json:"name,omitempty"`
	Icon        string         `json:"icon,omitempty"`
	Color       string         `json:"color,omitempty"`
	TabIDs      []string       `json:"tabids"`
	ActiveTabID string         `json:"activetabid"`
	Meta        map[string]any `json:"meta,omitempty"`
}

// Tab mirrors waveobj.Tab.
type Tab struct {
	OID         string         `json:"oid"`
	Version     int            `json:"version"`
	Name        string         `json:"name,omitempty"`
	LayoutState string         `json:"layoutstate,omitempty"`
	BlockIDs    []string       `json:"blockids,omitempty"`
	Meta        map[string]any `json:"meta,omitempty"`
}

// TermSize is a terminal grid size.
type TermSize struct {
	Rows int `json:"rows"`
	Cols int `json:"cols"`
}

// RuntimeOpts mirrors waveobj.RuntimeOpts.
type RuntimeOpts struct {
	TermSize TermSize `json:"termsize,omitempty"`
}

// Block mirrors waveobj.Block.
type Block struct {
	OID         string         `json:"oid"`
	Version     int            `json:"version"`
	ParentORef  string         `json:"parentoref,omitempty"`
	RuntimeOpts *RuntimeOpts   `json:"runtimeopts,omitempty"`
	Meta        map[string]any `json:"meta,omitempty"`
	SubBlockIDs []string       `json:"subblockids,omitempty"`
	JobID       string         `json:"jobid,omitempty"`
	OType       string         `json:"otype,omitempty"`
}

// BlockDef mirrors waveobj.BlockDef.
type BlockDef struct {
	Files map[string]map[string]any `json:"files,omitempty"`
	Meta  map[string]any            `json:"meta,omitempty"`
}

// UIContext identifies the window/tab for services that accept one.
type UIContext struct {
	WindowID    string `json:"windowid"`
	ActiveTabID string `json:"activetabid"`
}

// LayoutData is the leaf data of a layout node.
type LayoutData struct {
	BlockID string `json:"blockId"`
}

// LayoutNode is one node of the persisted flex layout tree.
type LayoutNode struct {
	ID            string        `json:"id"`
	Data          *LayoutData   `json:"data,omitempty"`
	Children      []*LayoutNode `json:"children,omitempty"`
	FlexDirection string        `json:"flexDirection"`
	Size          float64       `json:"size"`
}

// LayoutState mirrors waveobj.LayoutState, with its root decoded as a tree.
type LayoutState struct {
	OID             string         `json:"oid"`
	Version         int            `json:"version"`
	RootNode        *LayoutNode    `json:"rootnode,omitempty"`
	MagnifiedNodeID string         `json:"magnifiednodeid,omitempty"`
	FocusedNodeID   string         `json:"focusednodeid,omitempty"`
	PendingActions  []LayoutAction `json:"pendingbackendactions,omitempty"`
	Meta            map[string]any `json:"meta,omitempty"`
}

// LayoutAction mirrors waveobj.LayoutActionData.
type LayoutAction struct {
	ActionType    string `json:"actiontype,omitempty"`
	ActionID      string `json:"actionid,omitempty"`
	BlockID       string `json:"blockid,omitempty"`
	NodeSize      *uint  `json:"nodesize,omitempty"`
	IndexArr      *[]int `json:"indexarr,omitempty"`
	Focused       bool   `json:"focused,omitempty"`
	Magnified     bool   `json:"magnified,omitempty"`
	Ephemeral     bool   `json:"ephemeral,omitempty"`
	TargetBlockID string `json:"targetblockid,omitempty"`
	Position      string `json:"position,omitempty"`
}

// InitialView is returned by the initial client/window/workspace lookup.
type InitialView struct {
	ClientID    string
	WindowID    string
	WorkspaceID string
	TabID       string
	Activate    bool
	TosAgreed   int64
}

// WaveObjectUpdate is one entry in a waveobj:update event.
type WaveObjectUpdate struct {
	UpdateType string         `json:"updatetype"`
	ORef       string         `json:"oref"`
	OID        string         `json:"oid,omitempty"`
	OType      string         `json:"otype,omitempty"`
	Version    int            `json:"version,omitempty"`
	Meta       map[string]any `json:"meta,omitempty"`
	Obj        map[string]any `json:"obj,omitempty"`
}

// WaveEvent is a published wps event delivered by eventrecv.
type WaveEvent struct {
	Event  string         `json:"event"`
	Scopes []string       `json:"scopes,omitempty"`
	Sender string         `json:"sender,omitempty"`
	Data   any            `json:"data,omitempty"`
	Raw    map[string]any `json:"-"`
}

// ControllerStatusData mirrors block.BlockControllerRuntimeStatus. Resource
// fields are additive and absent on older backends.
type ControllerStatusData struct {
	BlockID           string  `json:"blockid"`
	ShellProcStatus   string  `json:"shellprocstatus,omitempty"`
	ShellProcPid      int     `json:"shellprocpid,omitempty"`
	ShellProcPidStart int64   `json:"shellprocpidstart,omitempty"`
	ResourceMode      string  `json:"resourcemode,omitempty"`
	ResourceCPUCores  float64 `json:"resourcecpucores,omitempty"`
	ResourceMemoryMB  int64   `json:"resourcememorymb,omitempty"`
	ResourceError     string  `json:"resourceerror,omitempty"`
}

// BlockInfoData mirrors wshrpc.BlockInfoData.
type BlockInfoData struct {
	BlockID     string `json:"blockid"`
	TabID       string `json:"tabid"`
	WorkspaceID string `json:"workspaceid"`
}

// BlockJobStatusData mirrors wshrpc.BlockJobStatusData: the durable/job
// status reported by the `blockjobstatus` RPC and `block:jobstatus` event.
type BlockJobStatusData struct {
	BlockID       string `json:"blockid"`
	JobID         string `json:"jobid"`
	Status        string `json:"status,omitempty"`
	VersionTs     int64  `json:"versionts"`
	DoneReason    string `json:"donereason,omitempty"`
	StartupError  string `json:"startuperror,omitempty"`
	CmdExitTs     int64  `json:"cmdexitts,omitempty"`
	CmdExitCode   *int   `json:"cmdexitcode,omitempty"`
	CmdExitSignal string `json:"cmdexitsignal,omitempty"`
}

// TerminalSession mirrors wshrpc.TerminalSession: one durable shell/task job
// managed by the terminal's job controller, as returned by the job service's
// ListTerminalSessions. It carries terminal job identity only.
type TerminalSession struct {
	JobID           string   `json:"jobid"`
	Kind            string   `json:"kind,omitempty"`
	Connection      string   `json:"connection,omitempty"`
	Cmd             string   `json:"cmd,omitempty"`
	CmdArgs         []string `json:"cmdargs,omitempty"`
	Cwd             string   `json:"cwd,omitempty"`
	AttachedBlockID string   `json:"attachedblockid,omitempty"`
	ManagerStatus   string   `json:"managerstatus,omitempty"`
	DoneReason      string   `json:"donereason,omitempty"`
	StartupError    string   `json:"startuperror,omitempty"`
	Connected       bool     `json:"connected,omitempty"`
	StartTs         int64    `json:"startts,omitempty"`
	ExitTs          int64    `json:"exitts,omitempty"`
}

// FileData mirrors the wshrpc.FileData payload used by `fileread` and
// `filewrite`.
type FileData struct {
	Info   *FileInfo `json:"info,omitempty"`
	Data64 string    `json:"data64,omitempty"`
}

// FileInfo mirrors the subset of wshrpc.FileInfo used by native callers.
type FileInfo struct {
	Path      string `json:"path"`
	Dir       string `json:"dir,omitempty"`
	Name      string `json:"name,omitempty"`
	StatError string `json:"staterror,omitempty"`
	NotFound  bool   `json:"notfound,omitempty"`
	Size      int64  `json:"size,omitempty"`
	ModeStr   string `json:"modestr,omitempty"`
	ModTime   int64  `json:"modtime,omitempty"`
	IsDir     bool   `json:"isdir,omitempty"`
	MimeType  string `json:"mimetype,omitempty"`
	ReadOnly  bool   `json:"readonly,omitempty"`
}

// FormatRemoteURI formats a path with a connection name for fileread/filewrite,
// matching the frontend's formatRemoteUri: wsh://<connection>/<path>. Local
// connections use the "local" host when the connection is blank.
func FormatRemoteURI(connection, path string) string {
	conn := strings.TrimSpace(connection)
	if conn == "" {
		conn = "local"
	}
	return "wsh://" + conn + "/" + path
}

// ServiceResponse is the raw service envelope.
type ServiceResponse struct {
	Success bool              `json:"success,omitempty"`
	Error   string            `json:"error,omitempty"`
	Data    []byte            `json:"-"`
	Updates []json.RawMessage `json:"updates,omitempty"`
}

// ObjectRef builds "type:id".
func ObjectRef(otype, oid string) string {
	return otype + ":" + oid
}

// ParseEndpoints validates a loopback web and ws URL pair.
func ParseEndpoints(web, ws string) (*url.URL, *url.URL, error) {
	webURL, err := url.Parse(web)
	if err != nil {
		return nil, nil, err
	}
	wsURL, err := url.Parse(ws)
	if err != nil {
		return nil, nil, err
	}
	return webURL, wsURL, nil
}

// NewUIContext creates a UIContext for service calls.
func NewUIContext(windowID, tabID string) *UIContext {
	if windowID == "" && tabID == "" {
		return nil
	}
	return &UIContext{WindowID: windowID, ActiveTabID: tabID}
}

// Context helpers (avoid an extra context import in types.go).
var _ = context.Background
