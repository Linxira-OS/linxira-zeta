// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"reflect"
	"testing"
)

func testNode(props map[string]any) *Node {
	if props == nil {
		props = map[string]any{}
	}
	return &Node{ID: "e1", Kind: "editor", Props: props}
}

func testEditorState(text string, cursor int, anchor *int) *editorReducerState {
	return initEditorState(editorHostValues{
		Text:      text,
		Cursor:    new(cursor),
		Anchor:    cloneEditorIntPtr(anchor),
		HasAnchor: anchor != nil,
	})
}

func hostValues(text string, cursor int, anchorSet bool, anchor *int) editorHostValues {
	return editorHostValues{Text: text, Cursor: new(cursor), Anchor: cloneEditorIntPtr(anchor), HasAnchor: anchorSet}
}

func inputAction(text string, cursor int, anchor *int) editorAction {
	return editorAction{Kind: editorActionInput, Text: text, Cursor: cursor, Anchor: cloneEditorIntPtr(anchor)}
}

func TestClampEditorOffsetAndSelectionRange(t *testing.T) {
	if got := clampEditorOffset("abc", -2); got != 0 {
		t.Fatalf("clamp(-2) = %d, want 0", got)
	}
	if got := clampEditorOffset("abc", 99); got != 3 {
		t.Fatalf("clamp(99) = %d, want 3", got)
	}
	if got := clampEditorOffset("a😀b", 2); got != 1 {
		t.Fatalf("clamp split surrogate = %d, want 1", got)
	}
	if got := clampEditorOffset("a😀b", 3); got != 3 {
		t.Fatalf("clamp after emoji = %d, want 3", got)
	}
	if start, end, ok := editorSelectionRange(new(2), 5); !ok || start != 2 || end != 5 {
		t.Fatalf("selection(2,5) = %d,%d,%v", start, end, ok)
	}
	if start, end, ok := editorSelectionRange(new(5), 2); !ok || start != 2 || end != 5 {
		t.Fatalf("selection(5,2) = %d,%d,%v", start, end, ok)
	}
	if _, _, ok := editorSelectionRange(new(3), 3); ok {
		t.Fatal("collapsed selection reported a range")
	}
	if _, _, ok := editorSelectionRange(nil, 3); ok {
		t.Fatal("missing anchor reported a range")
	}
}

func TestDiffUTF16AndSplice(t *testing.T) {
	from, to, inserted, oldLen := diffUTF16("abc", "abcd")
	if from != 3 || to != 3 || inserted != "d" || oldLen != 3 {
		t.Fatalf("diffUTF16 = %d,%d,%q,%d", from, to, inserted, oldLen)
	}
	from, to, inserted, oldLen = diffUTF16("hello", "hello日本")
	if from != 5 || to != 5 || inserted != "日本" || oldLen != 5 {
		t.Fatalf("diff emoji/ime = %d,%d,%q,%d", from, to, inserted, oldLen)
	}
	if got := editorSpliceUTF16("hello", 5, 5, "に"); got != "helloに" {
		t.Fatalf("splice = %q", got)
	}
	if got := editorSpliceUTF16("a😀b", 1, 3, "x"); got != "axb" {
		t.Fatalf("splice surrogate = %q", got)
	}
}

func TestBuildEditorEvents(t *testing.T) {
	node := testNode(map[string]any{"mode": "INSERT"})
	events := buildEditorEvents(node, "abc", "abcd", 4, new(1))
	if len(events) != 3 {
		t.Fatalf("events = %+v", events)
	}
	edit := events[0]
	if edit.Ev != "edit" || edit.ID != "e1" || edit.From == nil || *edit.From != 3 || edit.To == nil || *edit.To != 3 ||
		edit.Text != "d" || edit.Len == nil || *edit.Len != 3 || edit.Cursor == nil || *edit.Cursor != 4 {
		t.Fatalf("edit = %+v", edit)
	}
	snapshot := events[1]
	if snapshot.Ev != "editor" || snapshot.ID != "e1" || snapshot.Text != "abcd" || *snapshot.Cursor != 4 ||
		snapshot.Anchor == nil || *snapshot.Anchor != 1 {
		t.Fatalf("editor = %+v", snapshot)
	}
	if !reflect.DeepEqual(snapshot.Fields["selection"], []int{1, 4}) || snapshot.Fields["mode"] != "INSERT" {
		t.Fatalf("editor fields = %+v", snapshot.Fields)
	}
	change := events[2]
	if change.Ev != "change" || change.Text != "abcd" || *change.Cursor != 4 || *change.Anchor != 1 ||
		change.Fields["mode"] != "INSERT" {
		t.Fatalf("change = %+v", change)
	}
}

func TestBuildEditorTransitionEventsSelectionOnly(t *testing.T) {
	node := testNode(nil)
	before := editorTextState{Text: "hello", Cursor: 5}
	after := editorTextState{Text: "hello", Cursor: 1, Anchor: new(4)}
	events := buildEditorTransitionEvents(node, before, after, nil)
	if len(events) != 1 || events[0].Ev != "editor" || events[0].Fields["selection"] == nil {
		t.Fatalf("events = %+v", events)
	}
	if !reflect.DeepEqual(events[0].Fields["selection"], []int{1, 4}) {
		t.Fatalf("selection = %+v", events[0].Fields)
	}
}

func TestBuildEditorTransitionEventsCompositionBase(t *testing.T) {
	node := testNode(nil)
	before := editorTextState{Text: "helloに", Cursor: 7}
	after := editorTextState{Text: "hello日本", Cursor: 7}
	base := "hello"
	events := buildEditorTransitionEvents(node, before, after, &base)
	if len(events) != 3 {
		t.Fatalf("events = %+v", events)
	}
	if events[0].Ev != "edit" || *events[0].From != 5 || *events[0].To != 5 || events[0].Text != "日本" ||
		*events[0].Len != 5 || *events[0].Cursor != 7 {
		t.Fatalf("edit = %+v", events[0])
	}
	if events[1].Ev != "editor" || events[1].Text != "hello日本" || *events[1].Cursor != 7 {
		t.Fatalf("editor = %+v", events[1])
	}
	if events[2].Ev != "change" || events[2].Text != "hello日本" || *events[2].Cursor != 7 {
		t.Fatalf("change = %+v", events[2])
	}
}

func TestEditorStateOptimisticAndStaleHost(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, inputAction("hello!", 6, nil))
	if state.Text != "hello!" || !state.Dirty || !reflect.DeepEqual(state.Sent, []string{"hello!"}) {
		t.Fatalf("state = %+v", state)
	}
	stale := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello", 5, true, nil)})
	if stale != state {
		t.Fatalf("stale echo changed state: %+v", stale)
	}
	echoed := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello!", 6, true, nil)})
	if echoed.Text != "hello!" || echoed.Dirty || len(echoed.Sent) != 0 {
		t.Fatalf("echoed = %+v", echoed)
	}
}

func TestEditorStateIgnoresEarlierEchoWhileTyping(t *testing.T) {
	state := testEditorState("", 0, nil)
	state = reduceEditorState(state, inputAction("a", 1, nil))
	state = reduceEditorState(state, inputAction("ab", 2, nil))
	state = reduceEditorState(state, inputAction("abc", 3, nil))
	early := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("ab", 2, true, nil)})
	if early != state || early.Text != "abc" {
		t.Fatalf("early echo = %+v", early)
	}
}

func TestEditorStateAdoptsProgrammaticHostChange(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, inputAction("hello!", 6, nil))
	adopted := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("replaced", 8, true, new(2))})
	if adopted.Text != "replaced" || adopted.Cursor != 8 || adopted.Anchor == nil || *adopted.Anchor != 2 || adopted.Dirty {
		t.Fatalf("adopted = %+v", adopted)
	}
}

func TestEditorStateUndoRedo(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, inputAction("hello!", 6, nil))
	state = reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello!", 6, true, nil)})
	state = reduceEditorState(state, editorAction{Kind: editorActionUndo})
	if state.Text != "hello" || state.Cursor != 5 {
		t.Fatalf("undo = %+v", state)
	}
	state = reduceEditorState(state, editorAction{Kind: editorActionRedo})
	if state.Text != "hello!" || state.Cursor != 6 {
		t.Fatalf("redo = %+v", state)
	}
	state = reduceEditorState(state, editorAction{Kind: editorActionUndo})
	state = reduceEditorState(state, inputAction("hello?", 6, nil))
	if len(state.Redos) != 0 {
		t.Fatalf("new edit kept redos: %+v", state.Redos)
	}
	if got := reduceEditorState(state, editorAction{Kind: editorActionRedo}); got.Text != "hello?" {
		t.Fatalf("redo after new edit = %q", got.Text)
	}
}

func TestEditorStateHostUpdateParkedDuringComposition(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionStart, Cursor: 5})
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionUpdate, Text: "helloに", Cursor: 7})
	during := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello", 0, true, nil)})
	if during.Text != "helloに" || !during.Composing || during.PendingHost == nil || during.PendingHost.Text != "hello" {
		t.Fatalf("during = %+v", during)
	}
	committed := reduceEditorState(during, editorAction{Kind: editorActionCompositionEnd, Text: "hello日本", Cursor: 7})
	if committed.Composing || committed.Text != "hello日本" || !committed.Dirty ||
		len(committed.Undos) != 1 || committed.Undos[0].Text != "hello" {
		t.Fatalf("committed = %+v", committed)
	}
	if committed.PendingHost != nil {
		t.Fatalf("pending host kept after commit: %+v", committed.PendingHost)
	}
}

func TestEditorStateAcceptsMatchingCommittedEcho(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionStart, Cursor: 5})
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionUpdate, Text: "helloに", Cursor: 7})
	state = reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello日本", 7, true, nil)})
	if state.Text != "helloに" {
		t.Fatalf("host frame leaked into preedit: %+v", state)
	}
	committed := reduceEditorState(state, editorAction{Kind: editorActionCompositionEnd, Text: "hello日本", Cursor: 7})
	if committed.Text != "hello日本" || committed.Dirty || committed.HostText != "hello日本" {
		t.Fatalf("committed = %+v", committed)
	}
}

func TestEditorStateIgnoresParkedPreeditEcho(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionStart, Cursor: 5})
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionUpdate, Text: "helloに", Cursor: 7})
	state = reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("helloに", 7, true, nil)})
	if state.PendingHost == nil || state.PendingHost.Text != "helloに" {
		t.Fatalf("pending = %+v", state.PendingHost)
	}
	committed := reduceEditorState(state, editorAction{Kind: editorActionCompositionEnd, Text: "hello日本", Cursor: 7})
	if committed.Text != "hello日本" || !committed.Dirty || committed.HostText != "hello" {
		t.Fatalf("committed = %+v", committed)
	}
}

func TestEditorStateAdoptsUnrelatedPendingHostAtCommit(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionStart, Cursor: 5})
	state = reduceEditorState(state, editorAction{Kind: editorActionCompositionUpdate, Text: "helloに", Cursor: 7})
	state = reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("replaced", 2, true, new(1))})
	committed := reduceEditorState(state, editorAction{Kind: editorActionCompositionEnd, Text: "hello日本", Cursor: 7})
	if committed.Text != "replaced" || committed.Cursor != 2 || committed.Anchor == nil || *committed.Anchor != 1 ||
		committed.Dirty || committed.Composing {
		t.Fatalf("committed = %+v", committed)
	}
}

func TestEditorStateResyncTakesHostTextBack(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, inputAction("hello!", 6, nil))
	if state.Dirty != true {
		t.Fatalf("expected dirty: %+v", state)
	}
	plain := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello", 5, true, nil)})
	if plain != state {
		t.Fatalf("plain echo changed optimistic state: %+v", plain)
	}
	resynced := reduceEditorState(state, editorAction{Kind: editorActionResync, Host: hostValues("hello", 5, true, nil)})
	if resynced.Text != "hello" || resynced.Cursor != 5 || resynced.Dirty {
		t.Fatalf("resynced = %+v", resynced)
	}
}

func TestEditorStateCaretMoveHasNoUndoStep(t *testing.T) {
	state := testEditorState("hello", 5, nil)
	state = reduceEditorState(state, editorAction{Kind: editorActionSelect, Cursor: 1, Anchor: new(4)})
	if state.Cursor != 1 || state.Anchor == nil || *state.Anchor != 4 || len(state.Undos) != 0 || state.Dirty {
		t.Fatalf("state = %+v", state)
	}
	echo := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello", 1, false, nil)})
	if echo.Cursor != 1 || echo.Anchor == nil || *echo.Anchor != 4 {
		t.Fatalf("echo without anchor = %+v", echo)
	}
	cleared := reduceEditorState(state, editorAction{Kind: editorActionHost, Host: hostValues("hello", 1, true, nil)})
	if cleared.Anchor != nil {
		t.Fatalf("cleared anchor = %+v", cleared.Anchor)
	}
}
