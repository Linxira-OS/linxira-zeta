// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"regexp"
	"strings"
	"sync"
	"time"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"
)

// DefaultActivationTimeout is how long after a hello the host waits for an
// open or frame before declaring ANSI fallback.
const DefaultActivationTimeout = time.Duration(ActivationTimeout) * time.Millisecond

var (
	blobIDRe   = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)
	blobMimeRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9.+-]*\/[A-Za-z0-9][A-Za-z0-9.+-]*$`)
	base64Re   = regexp.MustCompile(`^[A-Za-z0-9+/]*={0,2}$`)
)

// AfterFunc schedules f after d and returns a function that cancels it. It
// has the same contract as time.AfterFunc and exists so tests and embedders
// can drive the activation timeout deterministically. f may be invoked on
// another goroutine.
type AfterFunc func(d time.Duration, f func()) func()

// HostOptions configures a Host. All fields are optional; a nil Send simply
// drops outgoing bytes.
type HostOptions struct {
	// Send writes framed replies and events to the guest pty.
	Send func(string)
	// Cols returns the terminal width in columns. It is read once when the
	// host is constructed (Resize updates the cached width afterwards). A nil
	// callback or non-positive value defaults to 80.
	Cols func() int
	// Dark is the initial light/dark appearance used by hello.
	Dark bool
	// ReduceMotion is the initial reduced-motion setting used by hello.
	ReduceMotion bool
	// Visible is the initial pane visibility; nil defaults to true.
	Visible *bool
	// Features is the feature list advertised in hello and supported by
	// SupportsSurfaceInput. Empty strings are dropped and at most 64 are kept.
	Features []string
	// ActivationTimeout overrides DefaultActivationTimeout. The zero value
	// uses the default; a negative value schedules the fallback immediately.
	ActivationTimeout time.Duration
	// ReplyFraming selects APC (default), OSC 877, or ConPTY reply framing.
	ReplyFraming ReplyFraming
	// OnSnapshot is called synchronously for every published snapshot.
	OnSnapshot func(HostSnapshot)
	// OnHostQuery receives a guest host command
	// (q {"q":"host","cmd":"rail.toggle","side":"left"}). It runs after the
	// host releases its lock, so the callback may call back into the Host.
	// The host sends no reply for a host command; a false result means the
	// command was unknown and was ignored.
	OnHostQuery func(command string, fields map[string]any) bool
	// AfterFunc optionally replaces time.AfterFunc for the activation timer.
	AfterFunc AfterFunc
}

type pendingReply struct {
	verb  string
	value any
}

type emitRecord struct {
	snapshot  HostSnapshot
	listeners []func(HostSnapshot)
}

type listenerEntry struct {
	id uint64
	fn func(HostSnapshot)
}

// hostQuery is one guest host command waiting for delivery outside the lock.
type hostQuery struct {
	command string
	fields  map[string]any
}

// maxHostQueriesPerAccept bounds queued host commands from one pty read so a
// hostile guest cannot grow native memory with a single frame burst.
const maxHostQueriesPerAccept = 16

// Host is the terminal side of TSP: stream framing, document state, reply
// handling, blob storage and guest events. Public methods are safe for
// concurrent use from a main and UI goroutine; snapshot and Send callbacks run
// outside the host lock. Callbacks are invoked in a deterministic order.
type Host struct {
	mu sync.Mutex

	send              func(string)
	colsOption        func() int
	cols              int
	dark              bool
	reduceMotion      bool
	visible           bool
	features          []string
	cell              *CellSize
	activationTimeout time.Duration
	afterFunc         AfterFunc
	replyFraming      ReplyFraming
	onHostQuery       func(command string, fields map[string]any) bool
	hostQueries       []hostQuery

	timerGen          uint64
	stopTimer         func()
	fallback          bool
	helloSeen         bool
	guestSurfaceInput bool
	engaged           bool
	disposed          bool
	revision          int

	activeSurfaceID string
	surfaces        map[string]*surfaceState
	surfaceOrder    []string
	detached        map[string]string
	blobs           map[string]Blob
	blobOrder       []string
	blobBytes       int

	acceptDepth    int
	flushing       bool
	pendingReplies []pendingReply
	parser         TspStreamParser
	chunks         TspChunkReader

	listeners      []listenerEntry
	nextListenerID uint64
	snapshot       HostSnapshot
}

// NewHost constructs a host with the supplied options. The initial snapshot
// has revision 0 and no surfaces.
func NewHost(options HostOptions) *Host {
	h := &Host{
		send:              options.Send,
		colsOption:        options.Cols,
		cols:              80,
		dark:              options.Dark,
		reduceMotion:      options.ReduceMotion,
		visible:           true,
		features:          normalizeFeatures(options.Features),
		activationTimeout: DefaultActivationTimeout,
		afterFunc:         options.AfterFunc,
		replyFraming:      options.ReplyFraming,
		onHostQuery:       options.OnHostQuery,
		surfaces:          make(map[string]*surfaceState),
		detached:          make(map[string]string),
		blobs:             make(map[string]Blob),
	}
	if h.colsOption != nil {
		if cols := h.colsOption(); cols > 0 {
			h.cols = cols
		}
	}
	if options.Visible != nil {
		h.visible = *options.Visible
	}
	if options.ActivationTimeout > 0 {
		h.activationTimeout = options.ActivationTimeout
	} else if options.ActivationTimeout < 0 {
		h.activationTimeout = 0
	}
	if h.replyFraming == "" {
		h.replyFraming = FramingAPC
	}
	if h.afterFunc == nil {
		h.afterFunc = func(d time.Duration, f func()) func() {
			timer := time.AfterFunc(d, f)
			return func() { timer.Stop() }
		}
	}
	if options.OnSnapshot != nil {
		h.nextListenerID++
		h.listeners = append(h.listeners, listenerEntry{id: h.nextListenerID, fn: options.OnSnapshot})
	}
	h.snapshot = h.buildSnapshotLocked()
	return h
}

// Accept consumes raw pty bytes, strips complete TSP messages, applies them
// and returns only the bytes the terminal should draw plus the number of
// dropped TSP messages (oversized frames and malformed chunks).
func (h *Host) Accept(raw []byte) (passthrough []byte, dropped int) {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return raw, 0
	}
	h.acceptDepth++
	parsed := h.parser.Accept(raw)
	dropped = parsed.Dropped
	messages := parsed.Messages
	h.mu.Unlock()

	for _, message := range messages {
		h.mu.Lock()
		if h.disposed {
			h.mu.Unlock()
			break
		}
		whole, chunkDropped := h.chunks.feed(message)
		if chunkDropped {
			dropped++
		}
		var emits []emitRecord
		if whole != nil {
			emits = h.dispatchMessageLocked(*whole)
		}
		queries := h.takeHostQueriesLocked()
		h.mu.Unlock()
		if len(emits) > 0 {
			h.deliver(emits)
		}
		h.deliverHostQueries(queries)
	}

	h.mu.Lock()
	h.acceptDepth--
	shouldFlush := h.acceptDepth == 0 && !h.flushing && len(h.pendingReplies) > 0
	h.mu.Unlock()
	if shouldFlush {
		h.maybeFlush()
	}
	return parsed.Passthrough, dropped
}

// Snapshot returns the latest immutable host state.
func (h *Host) Snapshot() HostSnapshot {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.snapshot
}

// Blobs returns a copy of the blob store keyed by content address. Blob byte
// slices are shared and must not be mutated.
func (h *Host) Blobs() map[string]Blob {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make(map[string]Blob, len(h.blobs))
	for id, blob := range h.blobs {
		out[id] = blob
	}
	return out
}

// Subscribe registers a snapshot listener and returns an unsubscribe function.
// Listeners run synchronously outside the lock on every emit.
func (h *Host) Subscribe(listener func(HostSnapshot)) func() {
	if listener == nil {
		return func() {}
	}
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return func() {}
	}
	h.nextListenerID++
	id := h.nextListenerID
	h.listeners = append(h.listeners, listenerEntry{id: id, fn: listener})
	h.mu.Unlock()
	return func() {
		h.mu.Lock()
		for index, entry := range h.listeners {
			if entry.id == id {
				h.listeners = append(h.listeners[:index], h.listeners[index+1:]...)
				break
			}
		}
		h.mu.Unlock()
	}
}

// SendEvent sends one interaction event to the guest once the host is
// engaged. If Fields has no sf, the active surface id is attached so renderer
// events naturally address the surface the user is interacting with.
func (h *Host) SendEvent(event Event) {
	if event.Ev == "" {
		return
	}
	h.mu.Lock()
	if h.disposed || !h.engaged {
		h.mu.Unlock()
		return
	}
	if _, hasSurface := event.Fields["sf"]; !hasSurface && h.activeSurfaceID != "" {
		fields := make(map[string]any, len(event.Fields)+1)
		for key, value := range event.Fields {
			fields[key] = value
		}
		fields["sf"] = h.activeSurfaceID
		event.Fields = fields
	}
	h.sendJSONLocked("e", event)
	h.mu.Unlock()
	h.maybeFlush()
}

// SendSurfaceEvent sends an event addressed to sf. It is the native analogue
// of the React mount layer adding `sf` before calling sendEvent.
func (h *Host) SendSurfaceEvent(sf string, event Event) {
	fields := make(map[string]any, len(event.Fields)+1)
	for key, value := range event.Fields {
		fields[key] = value
	}
	fields["sf"] = sf
	event.Fields = fields
	h.SendEvent(event)
}

// SupportsSurfaceInput reports whether both peers negotiated addressed
// surface input events.
func (h *Host) SupportsSurfaceInput() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.guestSurfaceInput && h.hasFeatureLocked(SurfaceInputFeature)
}

// SendKey sends a key sequence to one surface. Addressing uses a wire `key`
// event when surface input was negotiated; otherwise the active surface gets
// the raw sequence and background or non-listening surfaces get nothing.
func (h *Host) SendKey(id, seq string) {
	h.mu.Lock()
	surface := h.surfaces[id]
	if surface == nil || surface.kept || !surface.listen {
		h.mu.Unlock()
		return
	}
	if h.guestSurfaceInput && h.hasFeatureLocked(SurfaceInputFeature) {
		h.sendJSONLocked("e", keyEvent{Ev: "key", Sf: id, Seq: seq})
		h.mu.Unlock()
		h.maybeFlush()
		return
	}
	active := id == h.activeSurfaceID
	h.mu.Unlock()
	if active && h.send != nil {
		h.send(seq)
	}
	h.maybeFlush()
}

// Resize reports a terminal width change. An optional cell size updates the
// value advertised in hello and resize events. One resize event is sent per
// actual change.
func (h *Host) Resize(cols int, cell ...CellSize) {
	if cols < 1 {
		return
	}
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	next := cols
	if next > 10_000 {
		next = 10_000
	}
	changed := next != h.cols
	h.cols = next
	if len(cell) > 0 && isValidCell(cell[0]) {
		nextCell := cell[0]
		if h.cell == nil || h.cell.W != nextCell.W || h.cell.H != nextCell.H {
			h.cell = &nextCell
			changed = true
		}
	}
	if !changed {
		h.mu.Unlock()
		return
	}
	emits := h.emitLocked()
	event := resizeEvent{Ev: "resize", Cols: h.cols}
	if h.cell != nil {
		cellCopy := *h.cell
		event.Cell = &cellCopy
	}
	h.sendJSONLocked("e", event)
	h.mu.Unlock()
	h.finish(emits)
}

func isValidCell(cell CellSize) bool {
	return cell.W > 0 && cell.H > 0 && !math.IsNaN(cell.W) && !math.IsNaN(cell.H) &&
		!math.IsInf(cell.W, 0) && !math.IsInf(cell.H, 0)
}

// cellValue returns the cell size advertised to the guest. The 8×16 default
// matches the value hello reported before the shell forwarded real metrics.
func (h *Host) cellValue() CellSize {
	if h.cell != nil && isValidCell(*h.cell) {
		return *h.cell
	}
	return CellSize{W: 8, H: 16}
}

// SetTheme reports the terminal's light/dark appearance.
func (h *Host) SetTheme(dark bool) {
	h.mu.Lock()
	if h.disposed || dark == h.dark {
		h.mu.Unlock()
		return
	}
	h.dark = dark
	emits := h.emitLocked()
	h.sendJSONLocked("e", themeEvent{Ev: "theme", Dark: dark})
	h.mu.Unlock()
	h.finish(emits)
}

// SetReduceMotion reports a reduced-motion setting change.
func (h *Host) SetReduceMotion(reduce bool) {
	h.mu.Lock()
	if h.disposed || reduce == h.reduceMotion {
		h.mu.Unlock()
		return
	}
	h.reduceMotion = reduce
	emits := h.emitLocked()
	h.sendJSONLocked("e", motionEvent{Ev: "motion", Reduce: reduce})
	h.mu.Unlock()
	h.finish(emits)
}

// SetVisible reports whether the pane is visible.
func (h *Host) SetVisible(visible bool) {
	h.mu.Lock()
	if h.disposed || visible == h.visible {
		h.mu.Unlock()
		return
	}
	h.visible = visible
	emits := h.emitLocked()
	h.sendJSONLocked("e", visibleEvent{Ev: "visible", Visible: visible})
	h.mu.Unlock()
	h.finish(emits)
}

// SetFeatures replaces the feature list the terminal advertises.
func (h *Host) SetFeatures(features []string) {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	next := normalizeFeatures(features)
	if stringSlicesEqual(next, h.features) {
		h.mu.Unlock()
		return
	}
	h.features = next
	emits := h.emitLocked()
	h.sendJSONLocked("e", featuresEvent{Ev: "features", Features: next})
	h.mu.Unlock()
	h.finish(emits)
}

// ActivateSurface brings one live surface to the viewport from the host's
// surface tabs. A split-owned page and a screen covering an inline surface
// cannot be switched this way.
func (h *Host) ActivateSurface(id string) {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	surface := h.surfaces[id]
	if surface == nil || surface.kept || h.activeSurfaceID == id {
		h.mu.Unlock()
		return
	}
	if _, detached := h.detached[id]; detached {
		h.mu.Unlock()
		return
	}
	if len(h.detached) > 0 {
		h.mu.Unlock()
		return
	}
	if surface.mode == SurfaceInline {
		for _, sid := range h.surfaceOrder {
			other := h.surfaces[sid]
			if other != nil && !other.kept && other.mode == SurfaceScreen {
				h.mu.Unlock()
				return
			}
		}
	}
	h.activateLocked(id)
	emits := h.emitLocked()
	h.mu.Unlock()
	h.finish(emits)
}

// AttachPagePane claims a live non-inline surface for one split block.
func (h *Host) AttachPagePane(id, blockID string) bool {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return false
	}
	surface := h.surfaces[id]
	if surface == nil || surface.kept || surface.mode == SurfaceInline {
		h.mu.Unlock()
		return false
	}
	if owner, exists := h.detached[id]; exists && owner != "" {
		h.mu.Unlock()
		return owner == blockID
	}
	h.detached[id] = blockID
	h.activateLocked(id)
	emits := h.emitLocked()
	h.mu.Unlock()
	h.finish(emits)
	return true
}

// ReleasePagePane returns a live page to the original terminal.
func (h *Host) ReleasePagePane(id, blockID string) {
	h.mu.Lock()
	if h.disposed || h.detached[id] != blockID {
		h.mu.Unlock()
		return
	}
	delete(h.detached, id)
	emits := h.emitLocked()
	h.mu.Unlock()
	h.finish(emits)
}

// TransferPagePane moves a detached page from a block that went away to the
// block that still shows the surface. It fails unless fromBlockID is the
// current owner, so a live page is never stolen.
func (h *Host) TransferPagePane(id, fromBlockID, toBlockID string) bool {
	h.mu.Lock()
	if h.disposed || toBlockID == "" || h.detached[id] != fromBlockID {
		h.mu.Unlock()
		return false
	}
	surface := h.surfaces[id]
	if surface == nil || surface.kept || surface.mode == SurfaceInline {
		h.mu.Unlock()
		return false
	}
	h.detached[id] = toBlockID
	emits := h.emitLocked()
	h.mu.Unlock()
	h.finish(emits)
	return true
}

// CloseSurface closes a closable surface from the host chrome and tells the
// guest with a `gone` event.
func (h *Host) CloseSurface(id string) {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	surface := h.surfaces[id]
	if surface == nil || !surface.closable || surface.kept {
		h.mu.Unlock()
		return
	}
	h.deleteSurfaceLocked(id)
	delete(h.detached, id)
	if h.activeSurfaceID == id {
		h.activeSurfaceID = h.nextActiveSurfaceLocked(id)
	}
	emits := h.emitLocked()
	h.sendJSONLocked("e", goneEvent{Ev: "gone", Sf: id, IDs: []string{id}})
	h.mu.Unlock()
	h.finish(emits)
}

// Reset clears parsing and documents for a new pty stream, keeping appearance
// settings.
func (h *Host) Reset() {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	h.clearActivationTimerLocked()
	h.parser.Reset()
	h.chunks.Clear()
	h.surfaces = make(map[string]*surfaceState)
	h.surfaceOrder = nil
	h.detached = make(map[string]string)
	h.blobs = make(map[string]Blob)
	h.blobOrder = nil
	h.blobBytes = 0
	h.pendingReplies = nil
	h.activeSurfaceID = ""
	h.fallback = false
	h.helloSeen = false
	h.guestSurfaceInput = false
	h.engaged = false
	emits := h.emitLocked()
	h.mu.Unlock()
	h.finish(emits)
}

// Dispose stops parsing and events and clears all session state. It is safe to
// call more than once.
func (h *Host) Dispose() {
	h.mu.Lock()
	if h.disposed {
		h.mu.Unlock()
		return
	}
	h.disposed = true
	h.clearActivationTimerLocked()
	h.parser.Reset()
	h.chunks.Clear()
	h.surfaces = make(map[string]*surfaceState)
	h.surfaceOrder = nil
	h.detached = make(map[string]string)
	h.blobs = make(map[string]Blob)
	h.blobOrder = nil
	h.blobBytes = 0
	h.activeSurfaceID = ""
	emits := h.emitLocked()
	h.listeners = nil
	h.mu.Unlock()
	h.finish(emits)
}

func (h *Host) finish(emits []emitRecord) {
	if len(emits) > 0 {
		h.deliver(emits)
	}
	h.maybeFlush()
}

func (h *Host) deliver(emits []emitRecord) {
	for _, emit := range emits {
		for _, listener := range emit.listeners {
			h.callListener(listener, emit.snapshot)
		}
	}
}

func (h *Host) callListener(listener func(HostSnapshot), snapshot HostSnapshot) {
	defer func() { _ = recover() }()
	listener(snapshot)
}

// takeHostQueriesLocked removes queued host commands; the caller delivers
// them after releasing the lock.
func (h *Host) takeHostQueriesLocked() []hostQuery {
	if len(h.hostQueries) == 0 {
		return nil
	}
	queries := h.hostQueries
	h.hostQueries = nil
	return queries
}

// deliverHostQueries invokes the host-query callback outside the host lock so
// a callback may call back into the Host (for example, to send an event).
func (h *Host) deliverHostQueries(queries []hostQuery) {
	if len(queries) == 0 || h.onHostQuery == nil {
		return
	}
	for _, query := range queries {
		func() {
			defer func() { _ = recover() }()
			h.onHostQuery(query.command, query.fields)
		}()
	}
}

func (h *Host) emitLocked() []emitRecord {
	h.revision++
	snapshot := h.buildSnapshotLocked()
	h.snapshot = snapshot
	if len(h.listeners) == 0 {
		return nil
	}
	listeners := make([]func(HostSnapshot), len(h.listeners))
	for index, entry := range h.listeners {
		listeners[index] = entry.fn
	}
	return []emitRecord{{snapshot: snapshot, listeners: listeners}}
}

func (h *Host) buildSnapshotLocked() HostSnapshot {
	surfaces := make([]Surface, 0, len(h.surfaceOrder))
	for _, id := range h.surfaceOrder {
		state := h.surfaces[id]
		if state == nil {
			continue
		}
		surfaces = append(surfaces, Surface{
			ID:        state.id,
			RootID:    state.rootID,
			Mode:      state.mode,
			Title:     state.title,
			Role:      state.role,
			Font:      state.font,
			Listen:    state.listen,
			Closable:  state.closable,
			Styles:    copyStringMap(state.styles),
			Seq:       intFromSeq(state.seq),
			FocusedID: state.focusedID,
			Revision:  state.revision,
			Suspended: state.suspended,
			Kept:      state.kept,
			Document:  state.document,
		})
	}
	detached := make(map[string]string, len(h.detached))
	for id, blockID := range h.detached {
		detached[id] = blockID
	}
	features := make([]string, len(h.features))
	copy(features, h.features)
	return HostSnapshot{
		Active:          h.activeSurfaceID != "" && len(h.surfaces) > 0,
		HelloSeen:       h.helloSeen,
		Fallback:        h.fallback,
		Disposed:        h.disposed,
		Revision:        h.revision,
		ActiveSurfaceID: h.activeSurfaceID,
		Detached:        detached,
		Surfaces:        surfaces,
		Cols:            h.cols,
		Cell:            h.cellValue(),
		Dark:            h.dark,
		ReduceMotion:    h.reduceMotion,
		Visible:         h.visible,
		Features:        features,
	}
}

func (h *Host) sendJSONLocked(verb string, value any) {
	if h.disposed || !h.engaged {
		return
	}
	h.pendingReplies = append(h.pendingReplies, pendingReply{verb: verb, value: value})
}

func (h *Host) maybeFlush() {
	h.mu.Lock()
	if h.acceptDepth > 0 || h.flushing || len(h.pendingReplies) == 0 {
		h.mu.Unlock()
		return
	}
	h.flushing = true
	batch := h.pendingReplies
	h.pendingReplies = nil
	h.mu.Unlock()
	for {
		for _, reply := range batch {
			h.writeReply(reply)
		}
		h.mu.Lock()
		if len(h.pendingReplies) == 0 {
			h.flushing = false
			h.mu.Unlock()
			return
		}
		batch = h.pendingReplies
		h.pendingReplies = nil
		h.mu.Unlock()
	}
}

func (h *Host) writeReply(reply pendingReply) {
	body, err := json.Marshal(reply.value)
	if err != nil {
		return
	}
	text := string(body)
	if h.replyFraming == FramingConPTY {
		text = EscapeConPTYJSON(text)
	}
	message := EncodeTsp(reply.verb, text, nil)
	if h.send != nil {
		h.send(FrameReply(message, h.replyFraming))
	}
}

func (h *Host) parseObject(body string) (map[string]any, bool) {
	var value any
	if err := json.Unmarshal([]byte(body), &value); err != nil {
		return nil, false
	}
	return asObject(value)
}

func (h *Host) dispatchMessageLocked(message RawTspMessage) []emitRecord {
	switch message.Verb {
	case "q":
		return h.onQueryLocked(message.Body)
	case "o":
		return h.onOpenLocked(message.Body)
	case "f":
		return h.onFrameLocked(message.Body)
	case "s":
		return h.onStylesheetLocked(message.Body)
	case "b":
		return h.onBlobLocked(message)
	case "x":
		return h.onCloseLocked(message.Body)
	default:
		return nil
	}
}

func (h *Host) onQueryLocked(body string) []emitRecord {
	query, ok := h.parseObject(body)
	if !ok {
		return nil
	}
	kind, ok := query["q"].(string)
	if !ok {
		return nil
	}
	switch kind {
	case "hello":
		h.engaged = true
		h.helloSeen = true
		h.guestSurfaceInput = false
		if features, ok := query["features"].([]any); ok {
			for _, raw := range features {
				if feature, ok := raw.(string); ok && feature == SurfaceInputFeature {
					h.guestSurfaceInput = true
					break
				}
			}
		}
		cell := h.cellValue()
		reply := helloReply{
			R:            "hello",
			V:            sdk.ProtocolVersion,
			Term:         "zeta",
			Ver:          HostVersion,
			Kinds:        sdk.Kinds,
			Features:     h.features,
			APC:          sdk.DefaultAPC,
			Credits:      sdk.DefaultCredits,
			Cols:         h.cols,
			Cell:         cell,
			Dark:         h.dark,
			ReduceMotion: h.reduceMotion,
			Hour12:       false,
		}
		h.sendJSONLocked("r", reply)
		emits := h.emitLocked()
		h.scheduleActivationTimeoutLocked()
		return emits
	case "blobs":
		h.engaged = true
		have := make([]string, 0)
		seen := make(map[string]struct{})
		if ids, ok := query["ids"].([]any); ok {
			for _, raw := range ids {
				id, ok := raw.(string)
				if !ok {
					continue
				}
				if _, duplicate := seen[id]; duplicate {
					continue
				}
				if _, present := h.blobs[id]; !present {
					continue
				}
				seen[id] = struct{}{}
				have = append(have, id)
			}
		}
		h.sendJSONLocked("r", blobsReply{R: "blobs", Have: have})
		return nil
	case "host":
		command, ok := query["cmd"].(string)
		if !ok {
			return nil
		}
		command = strings.TrimSpace(command)
		if command == "" || len(h.hostQueries) >= maxHostQueriesPerAccept {
			return nil
		}
		// Host commands are fire-and-forget: no reply is queued here, and an
		// unknown command is simply ignored by the callback.
		h.hostQueries = append(h.hostQueries, hostQuery{command: command, fields: query})
		return nil
	}
	return nil
}

func (h *Host) onBlobLocked(message RawTspMessage) []emitRecord {
	mime, hasMime := message.Params["mime"]
	if !hasMime || len(mime) > 128 || !blobMimeRe.MatchString(mime) {
		return nil
	}
	sentID, hasSentID := message.Params["id"]
	if hasSentID {
		if _, exists := h.blobs[sentID]; exists {
			return nil
		}
	}
	bytes, ok := decodeBlob(message.Body)
	if !ok {
		return nil
	}
	id := sentID
	if !hasSentID {
		id = SHA256Hex(bytes)
	}
	if !blobIDRe.MatchString(id) {
		return nil
	}
	if _, exists := h.blobs[id]; exists {
		return nil
	}
	for len(h.blobs) > 0 && (len(h.blobs) >= MaxBlobs || h.blobBytes+len(bytes) > MaxBlobTotalBytes) {
		oldest := h.blobOrder[0]
		h.blobOrder = h.blobOrder[1:]
		evicted := h.blobs[oldest]
		delete(h.blobs, oldest)
		h.blobBytes -= len(evicted.Bytes)
	}
	if h.blobBytes+len(bytes) > MaxBlobTotalBytes {
		return nil
	}
	h.blobs[id] = Blob{Mime: mime, Bytes: bytes}
	h.blobOrder = append(h.blobOrder, id)
	h.blobBytes += len(bytes)
	return h.emitLocked()
}

func decodeBlob(body string) ([]byte, bool) {
	if len(body) == 0 || len(body)%4 != 0 || len(body) > (sdk.MaxBlob+2)/3*4+4 {
		return nil, false
	}
	if !base64Re.MatchString(body) {
		return nil, false
	}
	decoded, err := base64.StdEncoding.DecodeString(body)
	if err != nil {
		return nil, false
	}
	if len(decoded) > sdk.MaxBlob {
		return nil, false
	}
	return decoded, true
}

func (h *Host) onOpenLocked(body string) []emitRecord {
	open, ok := h.parseObject(body)
	if !ok {
		return nil
	}
	id, ok := isIDValue(open["id"])
	if !ok {
		return nil
	}
	mode := SurfaceInline
	if rawMode, exists := open["mode"]; exists {
		modeText, ok := rawMode.(string)
		if !ok {
			return nil
		}
		switch SurfaceMode(modeText) {
		case SurfaceInline:
			mode = SurfaceInline
		case SurfaceScreen:
			mode = SurfaceScreen
		case SurfaceFlow:
			mode = SurfaceFlow
		default:
			return nil
		}
	}
	title, titleSet := open["title"].(string)
	role, roleSet := open["role"].(string)
	font := ""
	if rawFont, ok := open["font"].(string); ok && (rawFont == "sans" || rawFont == "mono") {
		font = rawFont
	}
	listenValue, listenSet := asBool(open["listen"])
	closable := isTrue(open["closable"])
	existing, exists := h.surfaces[id]
	if exists && isTrue(open["adopt"]) {
		updated := *existing
		updated.mode = mode
		if titleSet {
			updated.title = title
		}
		if roleSet {
			updated.role = role
		}
		if font != "" {
			updated.font = font
		}
		if listenSet {
			updated.listen = listenValue
		}
		if closable {
			updated.closable = true
		}
		updated.kept = false
		h.setSurfaceLocked(id, &updated)
	} else {
		created := h.createSurfaceLocked(id, mode, title, role, true)
		if created == nil {
			return nil
		}
		if font != "" || listenSet || closable {
			updated := *created
			if font != "" {
				updated.font = font
			}
			if listenSet {
				updated.listen = listenValue
			}
			if closable {
				updated.closable = true
			}
			h.setSurfaceLocked(id, &updated)
		}
	}
	h.activateLocked(id)
	return h.emitLocked()
}

func (h *Host) onStylesheetLocked(body string) []emitRecord {
	sheet, ok := h.parseObject(body)
	if !ok {
		return nil
	}
	name, ok := sheet["name"].(string)
	if !ok || !IsStylesheetName(name) {
		return nil
	}
	sf := h.activeSurfaceID
	if raw, ok := sheet["sf"].(string); ok {
		sf = raw
	}
	if sf == "" {
		return nil
	}
	surface := h.surfaces[sf]
	if surface == nil {
		return nil
	}
	css := ""
	cssSet := false
	if rawCSS, ok := sheet["css"].(string); ok && rawCSS != "" {
		bytes := UTF8ByteLength(rawCSS)
		if bytes > MaxStylesheetBytes {
			return nil
		}
		total := 0
		for styleName, value := range surface.styles {
			if styleName != name {
				total += UTF8ByteLength(value)
			}
		}
		if total+bytes > MaxStylesheetTotal {
			return nil
		}
		css = rawCSS
		cssSet = true
	}
	styles := copyStringMap(surface.styles)
	if cssSet {
		styles[name] = css
	} else {
		delete(styles, name)
	}
	updated := *surface
	updated.styles = styles
	updated.revision = surface.revision + 1
	h.setSurfaceLocked(sf, &updated)
	return h.emitLocked()
}

func (h *Host) onCloseLocked(body string) []emitRecord {
	closeReq, ok := h.parseObject(body)
	if !ok {
		return nil
	}
	id, ok := isIDValue(closeReq["id"])
	if !ok {
		return nil
	}
	surface := h.surfaces[id]
	if surface == nil {
		return nil
	}
	delete(h.detached, id)
	if isTrue(closeReq["keep"]) {
		nodes := make(map[string]*hostNode, len(surface.nodes))
		for nodeID, node := range surface.nodes {
			nodes[nodeID] = node
		}
		for _, live := range []string{"dock", "layer", "side"} {
			if nodes[live] != nil {
				removeSubtree(nodes, live)
			}
		}
		updated := *surface
		updated.nodes = nodes
		updated.document = buildDocument(nodes, updated.rootID)
		updated.focusedID = ""
		updated.suspended = false
		updated.kept = true
		updated.revision = surface.revision + 1
		h.setSurfaceLocked(id, &updated)
	} else {
		h.deleteSurfaceLocked(id)
	}
	if h.activeSurfaceID == id {
		h.activeSurfaceID = h.nextActiveSurfaceLocked(id)
	}
	return h.emitLocked()
}

func (h *Host) onFrameLocked(body string) []emitRecord {
	frame, ok := h.parseObject(body)
	if !ok {
		return nil
	}
	sf, ok := isIDValue(frame["sf"])
	if !ok {
		return nil
	}
	seq, ok := parseFiniteNumber(frame["s"])
	if !ok {
		return nil
	}
	opsRaw, exists := frame["ops"]
	if !exists {
		return nil
	}
	ops, ok := opsRaw.([]any)
	if !ok {
		return nil
	}
	if len(ops) > MaxOpsPerFrame {
		h.sendErrorLocked(sf, seq, nil, "frame op limit")
		return nil
	}
	surface := h.surfaces[sf]
	if surface == nil {
		if len(h.surfaces) >= MaxSurfaces {
			h.sendErrorLocked(sf, seq, nil, "surface limit")
			return nil
		}
		if h.helloSeen {
			h.sendErrorLocked(sf, seq, nil, "unknown surface "+sf)
			return nil
		}
		surface = h.createSurfaceLocked(sf, SurfaceInline, "", "", false)
		if surface == nil {
			h.sendErrorLocked(sf, seq, nil, "surface limit")
			return nil
		}
	} else if surface.kept {
		updated := *surface
		updated.kept = false
		h.setSurfaceLocked(sf, &updated)
		surface = &updated
	}
	var shown *surfaceState
	if h.activeSurfaceID != "" {
		shown = h.surfaces[h.activeSurfaceID]
	}
	if len(h.detached) == 0 && (surface.mode == SurfaceScreen || shown == nil || shown.mode != SurfaceScreen) {
		h.activateLocked(sf)
	} else {
		h.engaged = true
		h.fallback = false
		h.clearActivationTimerLocked()
	}
	nodes := make(map[string]*hostNode, len(surface.nodes))
	for nodeID, node := range surface.nodes {
		nodes[nodeID] = node
	}
	focusedID := surface.focusedID
	suspended := surface.suspended
	for index, rawOp := range ops {
		name := ""
		var opSlice []any
		if slice, ok := rawOp.([]any); ok && len(slice) > 0 {
			opSlice = slice
			if text, ok := slice[0].(string); ok {
				name = text
			}
		}
		switch name {
		case "suspend":
			suspended = true
			continue
		case "resume":
			suspended = false
			continue
		case "focus":
			if len(opSlice) > 1 && opSlice[1] == nil {
				focusedID = ""
				continue
			}
			target, ok := isIDValue(opAt(opSlice, 1))
			if ok && nodes[target] != nil {
				focusedID = target
			} else {
				h.sendErrorLocked(sf, seq, intPtr(index), "invalid focus")
			}
			continue
		}
		if errMsg := applyOp(nodes, rawOp); errMsg != "" {
			h.sendErrorLocked(sf, seq, intPtr(index), errMsg)
		}
	}
	if focusedID != "" && nodes[focusedID] == nil {
		focusedID = ""
	}
	updated := *surface
	updated.seq = seq
	updated.focusedID = focusedID
	updated.suspended = suspended
	updated.nodes = nodes
	updated.document = buildDocument(nodes, updated.rootID)
	updated.revision = surface.revision + 1
	h.setSurfaceLocked(sf, &updated)
	emits := h.emitLocked()
	h.sendJSONLocked("e", ackEvent{Ev: "ack", Sf: sf, S: seq})
	return emits
}

func (h *Host) sendErrorLocked(sf string, seq float64, op *int, msg string) {
	h.sendJSONLocked("e", errorEvent{Ev: "error", Sf: sf, S: seq, Msg: msg, Op: op})
}

func intPtr(value int) *int {
	return &value
}

func (h *Host) createSurfaceLocked(id string, mode SurfaceMode, title, role string, allowReplace bool) *surfaceState {
	if existing, exists := h.surfaces[id]; exists && !allowReplace {
		return existing
	}
	if _, exists := h.surfaces[id]; !exists && len(h.surfaces) >= MaxSurfaces {
		return nil
	}
	root := &hostNode{id: id, kind: "col", props: map[string]any{}}
	nodes := map[string]*hostNode{id: root}
	state := &surfaceState{
		id:       id,
		rootID:   id,
		mode:     mode,
		title:    title,
		role:     role,
		listen:   true,
		styles:   make(map[string]string),
		nodes:    nodes,
		document: buildDocument(nodes, id),
	}
	h.setSurfaceLocked(id, state)
	return state
}

func (h *Host) setSurfaceLocked(id string, state *surfaceState) {
	if _, exists := h.surfaces[id]; !exists {
		h.surfaceOrder = append(h.surfaceOrder, id)
	}
	h.surfaces[id] = state
}

func (h *Host) deleteSurfaceLocked(id string) {
	if _, exists := h.surfaces[id]; !exists {
		return
	}
	delete(h.surfaces, id)
	for index, existingID := range h.surfaceOrder {
		if existingID == id {
			h.surfaceOrder = append(h.surfaceOrder[:index], h.surfaceOrder[index+1:]...)
			break
		}
	}
}

func (h *Host) nextActiveSurfaceLocked(closedID string) string {
	for _, id := range h.surfaceOrder {
		if id == closedID {
			continue
		}
		surface := h.surfaces[id]
		if surface == nil || surface.kept {
			continue
		}
		if _, detached := h.detached[id]; detached {
			continue
		}
		return id
	}
	return ""
}

func (h *Host) activateLocked(id string) {
	h.engaged = true
	h.fallback = false
	h.activeSurfaceID = id
	h.clearActivationTimerLocked()
}

func (h *Host) clearActivationTimerLocked() {
	h.timerGen++
	if h.stopTimer != nil {
		stop := h.stopTimer
		h.stopTimer = nil
		stop()
	}
}

func (h *Host) scheduleActivationTimeoutLocked() {
	h.clearActivationTimerLocked()
	if h.disposed || len(h.surfaces) > 0 {
		return
	}
	generation := h.timerGen
	delay := h.activationTimeout
	fire := func() {
		h.mu.Lock()
		if h.timerGen != generation {
			h.mu.Unlock()
			return
		}
		h.stopTimer = nil
		if h.disposed || len(h.surfaces) > 0 {
			h.mu.Unlock()
			return
		}
		h.fallback = true
		emits := h.emitLocked()
		h.mu.Unlock()
		h.finish(emits)
	}
	stop := h.afterFunc(delay, fire)
	h.stopTimer = stop
}

func (h *Host) hasFeatureLocked(feature string) bool {
	for _, existing := range h.features {
		if existing == feature {
			return true
		}
	}
	return false
}

func normalizeFeatures(features []string) []string {
	out := make([]string, 0, len(features))
	for _, feature := range features {
		if feature == "" {
			continue
		}
		if len(out) >= 64 {
			break
		}
		out = append(out, feature)
	}
	return out
}

func stringSlicesEqual(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for index := range a {
		if a[index] != b[index] {
			return false
		}
	}
	return true
}
