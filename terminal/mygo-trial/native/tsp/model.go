// SPDX-License-Identifier: Apache-2.0

// Package tsp implements the native Zeta Terminal TSP v1 host and renderer.
//
// model.go is the shared view contract between the wire/host code and the
// native MyGo renderer. The host normalizes wire nodes into Documents; the
// renderer consumes Document values and reports Events without importing any
// terminal or protocol code.
package tsp

// Host limits the native host and renderer enforce on top of the protocol's
// own constants, which come from the TSP SDK (sdk.ProtocolVersion,
// sdk.DefaultAPC, sdk.DefaultCredits, sdk.MaxMessage, sdk.MaxBlob).
const (
	ActivationTimeout  = 1000 // milliseconds
	MaxOpsPerFrame     = 8192
	MaxNodesPerSurface = 50_000
	MaxSurfaces        = 8
	MaxNodeDepth       = 64
	MaxTextLength      = 4 * 1024 * 1024
	MaxStylesheetBytes = 64 * 1024
	MaxStylesheetTotal = 256 * 1024
	MaxBlobs           = 32
	MaxBlobTotalBytes  = 16 * 1024 * 1024
)

// Tone is the semantic chrome colour of a node.
type Tone string

const (
	ToneNeutral Tone = "neutral"
	ToneAccent  Tone = "accent"
	ToneInfo    Tone = "info"
	ToneSuccess Tone = "success"
	ToneWarning Tone = "warning"
	ToneError   Tone = "error"
	TonePending Tone = "pending"
	ToneMuted   Tone = "muted"
	ToneUser    Tone = "user"
)

// Span is one styled run of text. S is a space-separated token list
// ("muted", "strong", "accent", "code", …).
type Span struct {
	Text   string `json:"t"`
	Style  string `json:"s,omitempty"`
	Effect string `json:"fx,omitempty"`
	Href   string `json:"href,omitempty"`
}

// Text is a plain string or a slice of styled spans.
type Text = any

// Node is a normalized node ready for rendering.
type Node struct {
	ID       string         `json:"id"`
	Kind     string         `json:"kind"`
	Props    map[string]any `json:"props,omitempty"`
	Children []*Node        `json:"children,omitempty"`
	Reveal   string         `json:"reveal,omitempty"`
	Scroll   string         `json:"scroll,omitempty"`
}

// Document is a complete surface tree with an index of reachable nodes.
type Document struct {
	Roots []*Node          `json:"roots"`
	Nodes map[string]*Node `json:"nodes,omitempty"`
}

// Blob is one content-addressed image/media blob held by the host.
type Blob struct {
	Mime  string `json:"mime"`
	Bytes []byte `json:"bytes"`
}

// Picture is an annotated image returned to a guest.
type Picture struct {
	Mime string `json:"mime"`
	Data string `json:"data"`
	W    int    `json:"w"`
	H    int    `json:"h"`
}

// Event is a user interaction reported by the renderer to the host. The raw
// wire shapes are carried in Fields so a newer guest can add fields without
// changing the Go surface contract.
type Event struct {
	Ev      string         `json:"ev"`
	ID      string         `json:"id,omitempty"`
	Item    string         `json:"item,omitempty"`
	Act     string         `json:"act,omitempty"`
	Value   any            `json:"value,omitempty"`
	Text    string         `json:"text,omitempty"`
	Cursor  *int           `json:"cursor,omitempty"`
	Anchor  *int           `json:"anchor,omitempty"`
	From    *int           `json:"from,omitempty"`
	To      *int           `json:"to,omitempty"`
	Len     *int           `json:"len,omitempty"`
	On      *bool          `json:"on,omitempty"`
	Checked *bool          `json:"checked,omitempty"`
	Name    string         `json:"name,omitempty"`
	Mods    []string       `json:"mods,omitempty"`
	Fields  map[string]any `json:"-"`
}

// SurfaceMode is the TSP wire open mode.
type SurfaceMode string

const (
	SurfaceInline SurfaceMode = "inline"
	SurfaceScreen SurfaceMode = "screen"
	SurfaceFlow   SurfaceMode = "flow"
)

// Surface is the host's immutable snapshot of one open TSP surface.
type Surface struct {
	ID        string
	RootID    string
	Mode      SurfaceMode
	Title     string
	Role      string
	Font      string // "sans" or "mono"
	Listen    bool
	Closable  bool
	Styles    map[string]string
	Seq       int
	FocusedID string
	Revision  int
	Suspended bool
	Kept      bool
	Document  Document
}

// HostSnapshot is the whole host state published to the UI.
type HostSnapshot struct {
	Active          bool
	HelloSeen       bool
	Fallback        bool
	Disposed        bool
	Revision        int
	ActiveSurfaceID string
	Detached        map[string]string
	Surfaces        []Surface
	Cols            int
	// Cell is the terminal cell size the guest was told in hello/resize.
	// It is 8×16 until the shell reports real metrics.
	Cell         CellSize
	Dark         bool
	ReduceMotion bool
	Visible      bool
	Features     []string
}
