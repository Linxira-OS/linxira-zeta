// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"slices"
	"testing"

	"github.com/egoist/mygo/ui"
)

func editorModel(t *testing.T, r *Renderer, id string) *editorReducerState {
	t.Helper()
	entry := r.loc.editor(id)
	if entry == nil || entry.state == nil {
		t.Fatalf("missing editor model for %q", id)
	}
	return entry.state
}

func countEvents(events []Event, ev string) []Event {
	var out []Event
	for _, event := range events {
		if event.Ev == ev {
			out = append(out, event)
		}
	}
	return out
}

func TestInputCompositionSuppressesPreeditAndCommitsOneEdit(t *testing.T) {
	opts, events := collectEvents()
	first := tdoc(tnode("in1", "input", map[string]any{"text": "hello", "cursor": 5, "aria": "Search"}))
	r := NewRenderer(first, opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 200)
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Compose("に", 1)
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("preedit emitted events: %+v", *events)
	}
	if model := editorModel(t, r, "in1"); !model.Composing || model.Text != "helloに" {
		t.Fatalf("model during composition = %+v", model)
	}
	*events = nil
	tt.Type("日本")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 {
		t.Fatalf("commit events = %+v", *events)
	}
	edit := edits[0]
	if edit.From == nil || *edit.From != 5 || edit.To == nil || *edit.To != 5 || edit.Text != "日本" ||
		edit.Len == nil || *edit.Len != 5 || edit.Cursor == nil || *edit.Cursor != 7 {
		t.Fatalf("commit edit = %+v", edit)
	}
	if changes[0].Text != "hello日本" || changes[0].Cursor == nil || *changes[0].Cursor != 7 {
		t.Fatalf("commit change = %+v", changes[0])
	}
	model := editorModel(t, r, "in1")
	if model.Composing || model.Text != "hello日本" || !model.Dirty || model.HostText != "hello" {
		t.Fatalf("model after commit = %+v", model)
	}
}

func TestInputCompositionCancelEmitsNoEdit(t *testing.T) {
	opts, events := collectEvents()
	first := tdoc(tnode("in1", "input", map[string]any{"text": "hello", "cursor": 5, "aria": "Search"}))
	r := NewRenderer(first, opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 200)
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	tt.Compose("に", 1)
	tt.Frame()
	*events = nil
	tt.Compose("", 0)
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("cancel emitted edit/change: %+v", *events)
	}
	model := editorModel(t, r, "in1")
	if model.Composing || model.Text != "hello" || model.Dirty {
		t.Fatalf("model after cancel = %+v", model)
	}
	*events = nil
	tt.Type("!")
	tt.Frame()
	if changes := countEvents(*events, "change"); len(changes) != 1 || changes[0].Text != "hello!" {
		t.Fatalf("post-cancel typing = %+v", *events)
	}
}

func TestInputHostEchoSuppressionAndPersistence(t *testing.T) {
	opts, events := collectEvents()
	doc := func(text string, cursor int, extra map[string]any) *Document {
		props := map[string]any{"text": text, "cursor": cursor, "aria": "Search"}
		for k, v := range extra {
			props[k] = v
		}
		return tdoc(tnode("in1", "input", props))
	}
	r := NewRenderer(doc("hello", 5, nil), opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 200)
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Type("!")
	tt.Frame()
	if changes := countEvents(*events, "change"); len(changes) != 1 || changes[0].Text != "hello!" {
		t.Fatalf("typing events = %+v", *events)
	}
	model := editorModel(t, r, "in1")
	if !model.Dirty || !slices.Equal(model.Sent, []string{"hello!"}) {
		t.Fatalf("model after typing = %+v", model)
	}

	// A stale echo of the base text must not clobber the optimistic buffer.
	*events = nil
	r.SetDocument(doc("hello", 5, nil))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("stale echo emitted edit/change: %+v", *events)
	}
	model = editorModel(t, r, "in1")
	if model.Text != "hello!" || !model.Dirty {
		t.Fatalf("stale echo clobbered model: %+v", model)
	}
	if info, ok := tt.AccessNamed("Search"); !ok || info.Value != "hello!" {
		t.Fatalf("rebuilt input value = %q, ok=%v", info.Value, ok)
	}

	// A matching echo clears dirty and sent history without local churn.
	*events = nil
	r.SetDocument(doc("hello!", 6, nil))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("matching echo emitted edit/change: %+v", *events)
	}
	model = editorModel(t, r, "in1")
	if model.Dirty || len(model.Sent) != 0 || model.HostText != "hello!" {
		t.Fatalf("matching echo model = %+v", model)
	}

	// Type further and send an echo of the previous sent text: still stale.
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("refocus: %v", err)
	}
	tt.Type("?")
	tt.Frame()
	model = editorModel(t, r, "in1")
	if model.Text != "hello!?" {
		t.Fatalf("after typing = %+v", model)
	}
	*events = nil
	r.SetDocument(doc("hello!", 6, nil))
	tt.Frame()
	model = editorModel(t, r, "in1")
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); model.Text != "hello!?" || len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("older sent echo adopted: model=%+v events=%+v", model, *events)
	}

	// A resync revision takes the guest's text back even though it looks stale.
	r.SetDocument(doc("hello!", 6, map[string]any{"resync": 1}))
	tt.Frame()
	model = editorModel(t, r, "in1")
	if model.Text != "hello!" || model.Dirty {
		t.Fatalf("resync model = %+v", model)
	}

	// A programmatic host change is adopted with its selection.
	r.SetDocument(doc("replaced", 8, map[string]any{"anchor": 2}))
	tt.Frame()
	model = editorModel(t, r, "in1")
	if model.Text != "replaced" || model.Cursor != 8 || model.Anchor == nil || *model.Anchor != 2 || model.Dirty {
		t.Fatalf("programmatic model = %+v", model)
	}
}

func TestInputHostFrameDeferredDuringComposition(t *testing.T) {
	opts, events := collectEvents()
	doc := func(text string, cursor int) *Document {
		return tdoc(tnode("in1", "input", map[string]any{"text": text, "cursor": cursor, "aria": "Search"}))
	}
	r := NewRenderer(doc("hello", 5), opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 200)
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	tt.Compose("に", 1)
	tt.Frame()
	*events = nil
	r.SetDocument(doc("hello", 0))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("host frame during composition emitted edit/change: %+v", *events)
	}
	model := editorModel(t, r, "in1")
	if !model.Composing || model.PendingHost == nil || model.PendingHost.Text != "hello" {
		t.Fatalf("deferred host model = %+v", model)
	}
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("refocus: %v", err)
	}
	*events = nil
	tt.Type("日本")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 || edits[0].Text != "日本" || changes[0].Text != "hello日本" {
		t.Fatalf("commit after deferred frame = %+v", *events)
	}
	model = editorModel(t, r, "in1")
	if model.Composing || model.PendingHost != nil || model.Text != "hello日本" {
		t.Fatalf("model after deferred commit = %+v", model)
	}
}

func TestEditorCompositionSuppressesPreeditAndCommitsOneEdit(t *testing.T) {
	opts, events := collectEvents()
	first := tdoc(tnode("ed", "editor", map[string]any{"text": "hello", "cursor": 5, "aria": "Prompt"}))
	r := NewRenderer(first, opts)
	tt := ui.NewTester(func() { r.Mount() }, 500, 300)
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Compose("に", 1)
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("editor preedit emitted events: %+v", *events)
	}
	model := editorModel(t, r, "ed")
	if !model.Composing {
		t.Fatalf("editor model not composing: %+v", model)
	}
	*events = nil
	tt.Type("日本")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 {
		t.Fatalf("editor commit events = %+v", *events)
	}
	edit := edits[0]
	if edit.From == nil || *edit.From != 5 || edit.To == nil || *edit.To != 5 || edit.Text != "日本" ||
		edit.Len == nil || *edit.Len != 5 || edit.Cursor == nil || *edit.Cursor != 7 {
		t.Fatalf("editor commit edit = %+v", edit)
	}
	if changes[0].Text != "hello日本" {
		t.Fatalf("editor commit change = %+v", changes[0])
	}
	model = editorModel(t, r, "ed")
	if model.Composing || model.Text != "hello日本" || !model.Dirty || model.HostText != "hello" {
		t.Fatalf("editor model after commit = %+v", model)
	}
}

func TestEditorCompositionCancelEmitsNoEdit(t *testing.T) {
	opts, events := collectEvents()
	first := tdoc(tnode("ed", "editor", map[string]any{"text": "hello", "cursor": 5, "aria": "Prompt"}))
	r := NewRenderer(first, opts)
	tt := ui.NewTester(func() { r.Mount() }, 500, 300)
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	tt.Compose("に", 1)
	tt.Frame()
	*events = nil
	tt.Compose("", 0)
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("editor cancel emitted edit/change: %+v", *events)
	}
	model := editorModel(t, r, "ed")
	if model.Composing || model.Text != "hello" || model.Dirty {
		t.Fatalf("editor model after cancel = %+v", model)
	}
	*events = nil
	tt.Type("!")
	tt.Frame()
	changes := countEvents(*events, "change")
	if len(changes) != 1 || changes[0].Text != "hello!" {
		t.Fatalf("editor post-cancel typing = %+v", *events)
	}
}

func TestEditorHostEchoSuppressionAndPersistence(t *testing.T) {
	opts, events := collectEvents()
	doc := func(text string, cursor int, extra map[string]any) *Document {
		props := map[string]any{"text": text, "cursor": cursor, "aria": "Prompt"}
		for k, v := range extra {
			props[k] = v
		}
		return tdoc(tnode("ed", "editor", props))
	}
	r := NewRenderer(doc("hello", 5, nil), opts)
	tt := ui.NewTester(func() { r.Mount() }, 500, 300)
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Type("!")
	tt.Frame()
	if changes := countEvents(*events, "change"); len(changes) != 1 || changes[0].Text != "hello!" {
		t.Fatalf("editor typing events = %+v", *events)
	}
	model := editorModel(t, r, "ed")
	if !model.Dirty {
		t.Fatalf("editor model after typing = %+v", model)
	}

	// A stale echo of the base text keeps the optimistic buffer across the
	// document revision so the rebuilt editor starts from "hello!".
	*events = nil
	r.SetDocument(doc("hello", 5, nil))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("editor stale echo emitted edit/change: %+v", *events)
	}
	model = editorModel(t, r, "ed")
	if model.Text != "hello!" || !model.Dirty {
		t.Fatalf("editor stale echo clobbered model: %+v", model)
	}
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("refocus: %v", err)
	}
	*events = nil
	tt.Type("?")
	tt.Frame()
	changes := countEvents(*events, "change")
	if len(changes) != 1 || changes[0].Text != "hello!?" {
		t.Fatalf("editor continued typing = %+v events=%+v", changes, *events)
	}

	// Matching echo clears dirty/sent.
	*events = nil
	r.SetDocument(doc("hello!?", 7, nil))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("editor matching echo emitted edit/change: %+v", *events)
	}
	model = editorModel(t, r, "ed")
	if model.Dirty || len(model.Sent) != 0 || model.HostText != "hello!?" {
		t.Fatalf("editor matching echo model = %+v", model)
	}
}

func TestInputSelectionPreservedAcrossRevisionAndTyping(t *testing.T) {
	opts, events := collectEvents()
	doc := func(cursor int, anchor any) *Document {
		props := map[string]any{"text": "hello", "cursor": cursor, "aria": "Search"}
		if anchor != nil {
			props["anchor"] = anchor
		}
		return tdoc(tnode("in1", "input", props))
	}
	r := NewRenderer(doc(5, nil), opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 200)
	r.SetDocument(doc(1, 4))
	tt.Frame()
	model := editorModel(t, r, "in1")
	if model.Cursor != 1 || model.Anchor == nil || *model.Anchor != 4 {
		t.Fatalf("model selection = %+v", model)
	}
	if info, ok := tt.AccessNamed("Search"); !ok || info.Value != "hello" {
		t.Fatalf("input value = %q ok=%v", info.Value, ok)
	}
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Type("X")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 {
		t.Fatalf("selection replace events = %+v", *events)
	}
	edit := edits[0]
	if *edit.From != 1 || *edit.To != 4 || edit.Text != "X" || *edit.Len != 5 || *edit.Cursor != 2 {
		t.Fatalf("selection replace edit = %+v", edit)
	}
	if changes[0].Text != "hXo" {
		t.Fatalf("selection replace change = %+v", changes[0])
	}
	model = editorModel(t, r, "in1")
	if model.Text != "hXo" || model.Cursor != 2 || model.Anchor != nil {
		t.Fatalf("model after replace = %+v", model)
	}
}

func TestEditorSelectionPreservedAcrossRevisionAndTyping(t *testing.T) {
	opts, events := collectEvents()
	doc := func(cursor int, anchor any) *Document {
		props := map[string]any{"text": "hello", "cursor": cursor, "aria": "Prompt"}
		if anchor != nil {
			props["anchor"] = anchor
		}
		return tdoc(tnode("ed", "editor", props))
	}
	r := NewRenderer(doc(5, nil), opts)
	tt := ui.NewTester(func() { r.Mount() }, 500, 300)
	r.SetDocument(doc(1, 4))
	tt.Frame()
	model := editorModel(t, r, "ed")
	if model.Cursor != 1 || model.Anchor == nil || *model.Anchor != 4 {
		t.Fatalf("editor model selection = %+v", model)
	}
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	*events = nil
	tt.Type("X")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 {
		t.Fatalf("editor selection replace events = %+v", *events)
	}
	edit := edits[0]
	if *edit.From != 1 || *edit.To != 4 || edit.Text != "X" || *edit.Len != 5 || *edit.Cursor != 2 {
		t.Fatalf("editor selection replace edit = %+v", edit)
	}
	if changes[0].Text != "hXo" {
		t.Fatalf("editor selection replace change = %+v", changes[0])
	}
	model = editorModel(t, r, "ed")
	if model.Text != "hXo" || model.Cursor != 2 || model.Anchor != nil {
		t.Fatalf("editor model after replace = %+v", model)
	}
}

func TestEditorHostFrameDeferredDuringComposition(t *testing.T) {
	opts, events := collectEvents()
	doc := func(text string, cursor int) *Document {
		return tdoc(tnode("ed", "editor", map[string]any{"text": text, "cursor": cursor, "aria": "Prompt"}))
	}
	r := NewRenderer(doc("hello", 5), opts)
	tt := ui.NewTester(func() { r.Mount() }, 500, 300)
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus: %v", err)
	}
	tt.Compose("に", 1)
	tt.Frame()
	*events = nil
	r.SetDocument(doc("hello", 0))
	tt.Frame()
	if edits, changes := countEvents(*events, "edit"), countEvents(*events, "change"); len(edits) != 0 || len(changes) != 0 {
		t.Fatalf("host frame during composition emitted edit/change: %+v", *events)
	}
	model := editorModel(t, r, "ed")
	if !model.Composing || model.PendingHost == nil || model.PendingHost.Text != "hello" {
		t.Fatalf("deferred host model = %+v", model)
	}
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("refocus: %v", err)
	}
	*events = nil
	tt.Type("日本")
	tt.Frame()
	edits := countEvents(*events, "edit")
	changes := countEvents(*events, "change")
	if len(edits) != 1 || len(changes) != 1 || edits[0].Text != "日本" || changes[0].Text != "hello日本" {
		t.Fatalf("commit after deferred frame = %+v", *events)
	}
	model = editorModel(t, r, "ed")
	if model.Composing || model.PendingHost != nil || model.Text != "hello日本" {
		t.Fatalf("model after deferred commit = %+v", model)
	}
}
