// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"slices"
	"unicode/utf16"
)

// This file is the pure Go port of the React TSP editor reducer in
// terminal/frontend/app/view/term/tsp/renderer.tsx. It keeps the same
// optimistic editing model: local input is drawn at once, host revisions are
// adopted unless they are stale echoes of an older edit, IME preedit updates
// emit nothing, and the commit reports one minimal diff from the
// pre-composition snapshot.

// editorTextState is one editor text/caret/selection snapshot in UTF-16
// offsets, the units TSP uses on the wire.
type editorTextState struct {
	Text   string
	Cursor int
	Anchor *int // nil is a collapsed caret
}

// editorHostValues are the controlled values a guest last sent for a field.
type editorHostValues struct {
	Text      string
	Cursor    *int // nil is null
	Anchor    *int // nil is null while HasAnchor is true
	HasAnchor bool // false means the guest did not speak about the anchor
}

// editorReducerState is the field's editing model: host state, optimistic
// local state, composition snapshot and undo/redo/sent history.
type editorReducerState struct {
	editorTextState
	HostText    string
	Dirty       bool
	Composing   bool
	Composition *editorTextState
	PendingHost *editorHostValues
	Undos       []editorTextState
	Redos       []editorTextState
	Sent        []string
}

// editorModelEntry is the node-local state the native renderer keeps across
// document revisions, keyed by node id in localStore.
type editorModelEntry struct {
	state      *editorReducerState
	resyncSeen float64
	hasResync  bool
}

type editorActionKind uint8

const (
	editorActionHost editorActionKind = iota
	editorActionResync
	editorActionInput
	editorActionSelect
	editorActionCompositionStart
	editorActionCompositionUpdate
	editorActionCompositionEnd
	editorActionUndo
	editorActionRedo
	editorActionSent
)

type editorAction struct {
	Kind   editorActionKind
	Host   editorHostValues
	Text   string
	Cursor int
	Anchor *int
}

const (
	editorHistoryLimit = 200
	editorSentLimit    = 8
)

func cloneEditorIntPtr(p *int) *int {
	if p == nil {
		return nil
	}
	return new(*p)
}

func editorIntPtrEqual(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func cloneEditorHost(host editorHostValues) editorHostValues {
	return editorHostValues{
		Text:      host.Text,
		Cursor:    cloneEditorIntPtr(host.Cursor),
		Anchor:    cloneEditorIntPtr(host.Anchor),
		HasAnchor: host.HasAnchor,
	}
}

func editorSnapshot(state editorTextState) editorTextState {
	return editorTextState{Text: state.Text, Cursor: state.Cursor, Anchor: cloneEditorIntPtr(state.Anchor)}
}

func (state *editorReducerState) textState() editorTextState {
	return editorSnapshot(state.editorTextState)
}

// clampEditorOffset clamps a UTF-16 offset to text, rounding a split surrogate
// pair down, as the React helper does.
func clampEditorOffset(text string, offset int) int {
	if offset <= 0 {
		return 0
	}
	units := utf16.Encode([]rune(text))
	if offset >= len(units) {
		return len(units)
	}
	at := offset
	if at > 0 && at < len(units) {
		unit := units[at]
		previous := units[at-1]
		if unit >= 0xdc00 && unit <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff {
			at--
		}
	}
	return at
}

// editorSelectionRange returns the ordered [start, end) a caret and anchor
// describe, and false when collapsed or absent.
func editorSelectionRange(anchor *int, cursor int) (start, end int, ok bool) {
	if anchor == nil {
		return 0, 0, false
	}
	start, end = *anchor, cursor
	if start > end {
		start, end = end, start
	}
	if end <= start {
		return 0, 0, false
	}
	return start, end, true
}

// diffUTF16 returns the minimal replaced range between oldText and newText in
// UTF-16 offsets, matching the wire edit event's shape.
func diffUTF16(oldText, newText string) (from, to int, inserted string, oldLen int) {
	oldU := utf16.Encode([]rune(oldText))
	newU := utf16.Encode([]rune(newText))
	oldLen = len(oldU)
	from = 0
	for from < len(oldU) && from < len(newU) && oldU[from] == newU[from] {
		from++
	}
	oldEnd, newEnd := len(oldU), len(newU)
	for oldEnd > from && newEnd > from && oldU[oldEnd-1] == newU[newEnd-1] {
		oldEnd--
		newEnd--
	}
	to = oldEnd
	inserted = string(utf16.Decode(newU[from:newEnd]))
	return from, to, inserted, oldLen
}

// editorSpliceUTF16 replaces the UTF-16 range [start, end) of text with insert.
func editorSpliceUTF16(text string, start, end int, insert string) string {
	units := utf16.Encode([]rune(text))
	start = max(0, min(start, len(units)))
	end = max(start, min(end, len(units)))
	added := utf16.Encode([]rune(insert))
	out := make([]uint16, 0, len(units)-(end-start)+len(added))
	out = append(out, units[:start]...)
	out = append(out, added...)
	out = append(out, units[end:]...)
	return string(utf16.Decode(out))
}

func normalizeEditorAnchor(text string, cursor int, anchor *int) *int {
	if anchor == nil {
		return nil
	}
	at := clampEditorOffset(text, *anchor)
	if at == cursor {
		return nil
	}
	return new(at)
}

func editorStateAt(text string, cursor int, anchor *int) editorTextState {
	caret := clampEditorOffset(text, cursor)
	return editorTextState{Text: text, Cursor: caret, Anchor: normalizeEditorAnchor(text, caret, anchor)}
}

func editorHostState(host editorHostValues) editorTextState {
	caret := utf16Len(host.Text)
	if host.Cursor != nil {
		caret = *host.Cursor
	}
	return editorStateAt(host.Text, caret, host.Anchor)
}

func pushEditorHistory(stack []editorTextState, entry editorTextState) []editorTextState {
	next := append(slices.Clone(stack), editorSnapshot(entry))
	if len(next) > editorHistoryLimit {
		next = next[len(next)-editorHistoryLimit:]
	}
	return next
}

func pushEditorSent(stack []string, text string) []string {
	if len(stack) > 0 && stack[len(stack)-1] == text {
		return slices.Clone(stack)
	}
	next := append(slices.Clone(stack), text)
	if len(next) > editorSentLimit {
		next = next[len(next)-editorSentLimit:]
	}
	return next
}

// initEditorState is the initial model for a field's current guest props.
func initEditorState(host editorHostValues) *editorReducerState {
	state := editorHostState(host)
	return &editorReducerState{
		editorTextState: state,
		HostText:        host.Text,
	}
}

func adoptEditorHost(state *editorReducerState, host editorHostValues) *editorReducerState {
	next := *state
	next.editorTextState = editorHostState(host)
	next.HostText = host.Text
	next.Dirty = false
	next.Composition = nil
	next.PendingHost = nil
	next.Redos = nil
	next.Sent = nil
	return &next
}

func reduceEditorHost(state *editorReducerState, host editorHostValues, force bool) *editorReducerState {
	if state.Composing {
		next := *state
		parked := cloneEditorHost(host)
		next.PendingHost = &parked
		return &next
	}
	if host.Text == state.Text {
		cursor := state.Cursor
		if host.Cursor != nil {
			cursor = clampEditorOffset(host.Text, *host.Cursor)
		}
		var anchor *int
		if !host.HasAnchor {
			anchor = cloneEditorIntPtr(state.Anchor)
		} else {
			anchor = normalizeEditorAnchor(host.Text, cursor, host.Anchor)
		}
		next := *state
		next.HostText = host.Text
		next.Cursor = cursor
		next.Anchor = anchor
		next.Dirty = false
		next.PendingHost = nil
		next.Sent = nil
		return &next
	}
	// A guest echo of an older edit, or of the text this one was based on, is
	// behind the optimistic buffer already drawn; keep the user's text. A
	// resync revision is the guest saying it rejected that edit, so the echo
	// is authoritative and the optimistic buffer must give way.
	if !force && state.Dirty && (slices.Contains(state.Sent, host.Text) || host.Text == state.HostText) {
		return state
	}
	return adoptEditorHost(state, host)
}

func reduceEditorInput(state *editorReducerState, text string, cursor int, anchor *int) *editorReducerState {
	next := editorStateAt(text, cursor, anchor)
	changed := next.Text != state.Text
	if state.Composing {
		out := *state
		out.editorTextState = next
		out.Dirty = next.Text != state.HostText
		return &out
	}
	out := *state
	out.editorTextState = next
	out.Dirty = next.Text != state.HostText
	if changed {
		out.Undos = pushEditorHistory(state.Undos, state.editorTextState)
		out.Redos = nil
		out.Sent = pushEditorSent(state.Sent, next.Text)
	}
	return &out
}

func reduceEditorCompositionEnd(state *editorReducerState, text string, cursor int, anchor *int) *editorReducerState {
	next := editorStateAt(text, cursor, anchor)
	base := state.textState()
	if state.Composition != nil {
		base = editorSnapshot(*state.Composition)
	}
	changed := next.Text != base.Text
	out := *state
	out.editorTextState = next
	out.Composing = false
	out.Composition = nil
	out.PendingHost = nil
	out.Dirty = next.Text != state.HostText
	if changed {
		out.Undos = pushEditorHistory(state.Undos, base)
		out.Redos = nil
		out.Sent = pushEditorSent(state.Sent, next.Text)
	}
	pending := state.PendingHost
	if pending == nil {
		return &out
	}
	if pending.Text == next.Text {
		out.HostText = next.Text
		out.Dirty = false
		out.Sent = nil
		if pending.Cursor != nil {
			out.Cursor = clampEditorOffset(next.Text, *pending.Cursor)
		}
		if pending.HasAnchor {
			out.Anchor = normalizeEditorAnchor(next.Text, out.Cursor, pending.Anchor)
		}
		return &out
	}
	// A frame that predates or points at the composition text is the guest
	// catching up; it must not clobber what the IME just committed. state.Text
	// is the last preedit shown, which a stale host echo can also match.
	if pending.Text == base.Text || pending.Text == state.Text || pending.Text == state.HostText ||
		slices.Contains(state.Sent, pending.Text) {
		return &out
	}
	return adoptEditorHost(&out, *pending)
}

// reduceEditorState is the pure model transition used by the input and editor
// views; it returns the same pointer when an action changes nothing.
func reduceEditorState(state *editorReducerState, action editorAction) *editorReducerState {
	switch action.Kind {
	case editorActionHost:
		return reduceEditorHost(state, action.Host, false)
	case editorActionResync:
		return reduceEditorHost(state, action.Host, true)
	case editorActionInput:
		return reduceEditorInput(state, action.Text, action.Cursor, action.Anchor)
	case editorActionSelect:
		cursor := clampEditorOffset(state.Text, action.Cursor)
		out := *state
		out.Cursor = cursor
		out.Anchor = normalizeEditorAnchor(state.Text, cursor, action.Anchor)
		return &out
	case editorActionCompositionStart:
		if state.Composing {
			return state
		}
		cursor := clampEditorOffset(state.Text, action.Cursor)
		base := editorSnapshot(state.editorTextState)
		out := *state
		out.Cursor = cursor
		out.Anchor = normalizeEditorAnchor(state.Text, cursor, action.Anchor)
		out.Composing = true
		out.Composition = &base
		out.PendingHost = nil
		return &out
	case editorActionCompositionUpdate:
		return reduceEditorInput(state, action.Text, action.Cursor, action.Anchor)
	case editorActionCompositionEnd:
		return reduceEditorCompositionEnd(state, action.Text, action.Cursor, action.Anchor)
	case editorActionUndo:
		if state.Composing || len(state.Undos) == 0 {
			return state
		}
		previous := state.Undos[len(state.Undos)-1]
		out := *state
		out.editorTextState = previous
		out.Dirty = previous.Text != state.HostText
		out.Undos = slices.Clone(state.Undos[:len(state.Undos)-1])
		out.Redos = pushEditorHistory(state.Redos, state.editorTextState)
		out.PendingHost = nil
		return &out
	case editorActionRedo:
		if state.Composing || len(state.Redos) == 0 {
			return state
		}
		next := state.Redos[len(state.Redos)-1]
		out := *state
		out.editorTextState = next
		out.Dirty = next.Text != state.HostText
		out.Undos = pushEditorHistory(state.Undos, state.editorTextState)
		out.Redos = slices.Clone(state.Redos[:len(state.Redos)-1])
		out.PendingHost = nil
		return &out
	case editorActionSent:
		out := *state
		out.Sent = pushEditorSent(state.Sent, action.Text)
		return &out
	}
	return state
}

func editorAnchorValue(anchor *int) any {
	if anchor == nil {
		return nil
	}
	return *anchor
}

func editorSnapshotEvent(n *Node, state editorTextState) Event {
	fields := map[string]any{
		"id":     n.ID,
		"text":   state.Text,
		"cursor": state.Cursor,
		"anchor": editorAnchorValue(state.Anchor),
	}
	if start, end, ok := editorSelectionRange(state.Anchor, state.Cursor); ok {
		fields["selection"] = []int{start, end}
	}
	if mode := asString(n.Props["mode"]); mode != "" {
		fields["mode"] = mode
	}
	cursor := state.Cursor
	return Event{
		Ev:     "editor",
		ID:     n.ID,
		Text:   state.Text,
		Cursor: &cursor,
		Anchor: cloneEditorIntPtr(state.Anchor),
		Fields: fields,
	}
}

// buildEditorTransitionEvents reports the events one editor transition owes:
// a range edit and full-value change when the text moved relative to baseText
// (the pre-composition snapshot for an IME commit), and a full editor state
// for every text, caret or selection move.
func buildEditorTransitionEvents(n *Node, before, after editorTextState, baseText *string) []Event {
	base := before.Text
	if baseText != nil {
		base = *baseText
	}
	changed := base != after.Text
	selectionChanged := before.Cursor != after.Cursor || !editorIntPtrEqual(before.Anchor, after.Anchor)
	if !changed && !selectionChanged {
		return nil
	}
	events := make([]Event, 0, 3)
	if changed {
		from, to, inserted, oldLen := diffUTF16(base, after.Text)
		fromP, toP, lenP, cursorP := from, to, oldLen, after.Cursor
		events = append(events, Event{
			Ev:     "edit",
			ID:     n.ID,
			From:   &fromP,
			To:     &toP,
			Text:   inserted,
			Len:    &lenP,
			Cursor: &cursorP,
			Fields: map[string]any{
				"id":     n.ID,
				"from":   from,
				"to":     to,
				"text":   inserted,
				"len":    oldLen,
				"cursor": after.Cursor,
			},
		})
	}
	events = append(events, editorSnapshotEvent(n, after))
	if changed {
		fields := map[string]any{
			"id":     n.ID,
			"text":   after.Text,
			"cursor": after.Cursor,
			"anchor": editorAnchorValue(after.Anchor),
		}
		if start, end, ok := editorSelectionRange(after.Anchor, after.Cursor); ok {
			fields["selection"] = []int{start, end}
		}
		if mode := asString(n.Props["mode"]); mode != "" {
			fields["mode"] = mode
		}
		cursor := after.Cursor
		events = append(events, Event{
			Ev:     "change",
			ID:     n.ID,
			Text:   after.Text,
			Cursor: &cursor,
			Anchor: cloneEditorIntPtr(after.Anchor),
			Fields: fields,
		})
	}
	return events
}

// buildEditorEvents reports the events an editor/input owes for one
// controlled value change, matching the React helper of the same name.
func buildEditorEvents(n *Node, oldText, newText string, cursor int, anchor *int) []Event {
	after := editorStateAt(newText, cursor, anchor)
	before := editorTextState{Text: oldText, Cursor: after.Cursor, Anchor: nil}
	return buildEditorTransitionEvents(n, before, after, &oldText)
}
