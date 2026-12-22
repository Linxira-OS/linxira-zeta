// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestNotesMetaRecoveryAndBounds(t *testing.T) {
	meta := map[string]any{NotesTextMetaKey: "# hello\nworld"}
	text, damaged := notesTextFromMeta(meta)
	if damaged || text != "# hello\nworld" {
		t.Fatalf("notesTextFromMeta = %q damaged=%v", text, damaged)
	}
	meta[NotesTextMetaKey] = 42
	if text, damaged := notesTextFromMeta(meta); text != "" || !damaged {
		t.Fatalf("malformed notes meta = %q damaged=%v, want empty damaged", text, damaged)
	}
	if text, damaged := notesTextFromMeta(map[string]any{}); text != "" || damaged {
		t.Fatalf("missing notes meta = %q damaged=%v", text, damaged)
	}

	oversized := strings.Repeat("界", notesMaxBytes)
	bounded, trimmed := boundNotesText(oversized)
	if !trimmed {
		t.Fatal("oversized note was not reported as trimmed")
	}
	if len(bounded) > notesMaxBytes {
		t.Fatalf("bounded note = %d bytes, limit %d", len(bounded), notesMaxBytes)
	}
	if !strings.HasPrefix(bounded, "界") || strings.ContainsRune(bounded, '\uFFFD') {
		t.Fatal("note truncation split a rune")
	}
}

func TestMetaDraftCoalescesEditsAndMergesSnapshots(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	draft := newMetaDraft(time.Hour, func(value string) error {
		mu.Lock()
		saved = append(saved, value)
		mu.Unlock()
		return nil
	}, nil)
	draft.load(1, "server")
	draft.edit("a")
	draft.edit("ab")
	draft.edit("abc")
	mu.Lock()
	if len(saved) != 0 {
		t.Fatalf("save ran before the debounce flush: %v", saved)
	}
	mu.Unlock()
	if state := draft.state(); state.Status != metaSavePending {
		t.Fatalf("status after edits = %q, want pending", state.Status)
	}

	// A dirty local draft wins over an incoming snapshot.
	if value, changed := draft.load(2, "stale server"); changed || value != "abc" {
		t.Fatalf("dirty merge = %q changed=%v, want abc false", value, changed)
	}
	draft.flush()
	mu.Lock()
	if len(saved) != 1 || saved[0] != "abc" {
		t.Fatalf("saved after flush = %v, want [abc]", saved)
	}
	mu.Unlock()
	if state := draft.state(); state.Status != metaSaveSaved {
		t.Fatalf("status after flush = %q, want saved", state.Status)
	}

	// The pre-save snapshot has the same version and must not revert local text.
	if value, changed := draft.load(1, "server"); changed || value != "abc" {
		t.Fatalf("stale same-version merge = %q changed=%v", value, changed)
	}
	// The server echo clears the pending echo guard without changing text.
	if value, changed := draft.load(2, "abc"); changed || value != "abc" {
		t.Fatalf("echo merge = %q changed=%v", value, changed)
	}
	// Once clean, a newer snapshot is authoritative.
	if value, changed := draft.load(3, "remote"); !changed || value != "remote" {
		t.Fatalf("clean remote merge = %q changed=%v", value, changed)
	}
	// Older versions must never replace newer accepted data.
	if value, changed := draft.load(2, "older"); changed || value != "remote" {
		t.Fatalf("older merge = %q changed=%v", value, changed)
	}
}

func TestMetaDraftDebounceFiresAndRetries(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	fail := true
	draft := newMetaDraft(10*time.Millisecond, func(value string) error {
		mu.Lock()
		defer mu.Unlock()
		if fail {
			return errors.New("boom")
		}
		saved = append(saved, value)
		return nil
	}, nil)
	draft.load(1, "")
	draft.edit("first")
	deadline := time.Now().Add(2 * time.Second)
	for {
		state := draft.state()
		if state.Status == metaSaveError {
			if state.Err != "boom" {
				t.Fatalf("error state = %q", state.Err)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("debounced save did not run, status %q", state.Status)
		}
		time.Sleep(2 * time.Millisecond)
	}
	if !draft.isDirty() {
		t.Fatal("failed save lost the dirty draft")
	}

	fail = false
	draft.retry()
	waitForShellTest(t, "retry save", func() bool {
		return draft.state().Status == metaSaveSaved
	})
	mu.Lock()
	defer mu.Unlock()
	if len(saved) != 1 || saved[0] != "first" {
		t.Fatalf("retry saved = %v, want [first]", saved)
	}
}

func TestMetaDraftDefersSerializationUntilWrite(t *testing.T) {
	serialized := 0
	saved := ""
	snapshot := func() string {
		serialized++
		return "snapshot"
	}
	draft := newMetaDraft(time.Hour, func(value string) error {
		saved = value
		return nil
	}, nil)
	draft.load(1, "")
	draft.editDeferred(snapshot)
	draft.editDeferred(snapshot)
	if serialized != 0 {
		t.Fatalf("serialized %d times before the debounce flush", serialized)
	}
	draft.flush()
	if serialized != 1 || saved != "snapshot" {
		t.Fatalf("serialized=%d saved=%q, want one snapshot write", serialized, saved)
	}
}

func TestMetaDraftKeepsEditsMadeDuringSave(t *testing.T) {
	var mu sync.Mutex
	saved := []string{}
	started := make(chan struct{})
	release := make(chan struct{})
	var first sync.Once
	draft := newMetaDraft(time.Hour, func(value string) error {
		mu.Lock()
		saved = append(saved, value)
		mu.Unlock()
		first.Do(func() {
			close(started)
			<-release
		})
		return nil
	}, nil)
	draft.load(1, "")
	draft.edit("first")
	go draft.flush()
	<-started
	if state := draft.state(); state.Status != metaSaveSaving {
		t.Fatalf("in-flight status = %q, want saving", state.Status)
	}
	draft.edit("second")
	if got := draft.current(); got != "second" {
		t.Fatalf("current during save = %q", got)
	}
	close(release)
	waitForShellTest(t, "first save completion", func() bool {
		return draft.state().Status == metaSavePending
	})
	if !draft.isDirty() {
		t.Fatal("edit made during save was treated as saved")
	}
	draft.flush()
	mu.Lock()
	got := append([]string(nil), saved...)
	mu.Unlock()
	if len(got) != 2 || got[0] != "first" || got[1] != "second" {
		t.Fatalf("saved writes = %v, want [first second]", got)
	}
}

func TestNotesStateDamagedRecoveryClearsOnEdit(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	state := app.notesState("block-1")
	state.observe(1, "", true, false)
	if !state.damaged.Peek() {
		t.Fatal("non-string notes metadata did not set the damaged flag")
	}
	state.edit("fresh")
	if state.damaged.Peek() {
		t.Fatal("editing did not clear the damaged flag")
	}
	if state.text.Peek() != "fresh" {
		t.Fatalf("editor text = %q", state.text.Peek())
	}
}

func TestNotesPersistenceWritesBlockMeta(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot(NotesViewID, nil))

	state := app.notesState("block-1")
	state.observe(1, "", false, false)
	state.edit("draft one")
	state.edit("draft two")
	state.flush()

	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 {
		t.Fatalf("setmeta calls = %v, want exactly one debounced write", calls)
	}
	if calls[0].ORef != "block:block-1" {
		t.Fatalf("oref = %q", calls[0].ORef)
	}
	if got := calls[0].Meta[NotesTextMetaKey]; got != "draft two" {
		t.Fatalf("notes:text = %v, want latest draft", got)
	}
	if state.draft.state().Status != metaSaveSaved {
		t.Fatalf("save status = %q", state.draft.state().Status)
	}
}

func TestNotesTesterRenderTypesAndReportsState(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	for _, want := range []string{"Notes", "Saved", "0 / 262144 bytes"} {
		if !tt.HasText(want) {
			t.Errorf("notes view missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("hello")
	if got := state.text.Peek(); got != "hello" {
		t.Fatalf("typed notes = %q, want hello", got)
	}
	tt.Frame()
	if !tt.HasText("Unsaved changes") {
		t.Fatalf("pending state missing; texts=%v", tt.Texts())
	}
	state.flush()
	tt.Frame()
	if !tt.HasText("Saved") {
		t.Fatalf("saved state missing; texts=%v", tt.Texts())
	}
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 || calls[0].Meta[NotesTextMetaKey] != "hello" {
		t.Fatalf("saved calls = %v", calls)
	}

	app.applyFullConfig(map[string]any{"app:language": i18n.LocaleChinese}, "", "")
	tt.Frame()
	for _, want := range []string{"笔记", "已保存"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese notes view missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestNotesTesterShowsSaveErrorWithoutRPC(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	snap := testSnapshot(NotesViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notesState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotesBlock(snap, block)
		})
	}, 1000, 700)
	defer tt.Close()
	tt.Frame()
	if err := tt.Focus("Notes editor"); err != nil {
		t.Fatalf("focus notes editor: %v", err)
	}
	tt.Type("offline")
	state.flush()
	tt.Frame()
	if state.draft.state().Status != metaSaveError {
		t.Fatalf("save status = %q, want error", state.draft.state().Status)
	}
	for _, want := range []string{"Couldn't save", "wavesrv connection is not ready"} {
		if !tt.HasText(want) {
			t.Errorf("error state missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestMetaDraftDiscardsSnapshotChangedWhileMaterializing(t *testing.T) {
	var saved []string
	draft := newMetaDraft(time.Hour, func(value string) error {
		saved = append(saved, value)
		return nil
	}, nil)
	draft.load(1, "")
	first := true
	draft.editDeferred(func() string {
		if first {
			first = false
			draft.edit("newer")
		}
		return "stale"
	})
	draft.flush()
	if len(saved) != 0 {
		t.Fatalf("stale snapshot was written: %v", saved)
	}
	if state := draft.state(); state.Status != metaSavePending {
		t.Fatalf("status after discarding stale snapshot = %q, want pending", state.Status)
	}
	draft.flush()
	if len(saved) != 1 || saved[0] != "newer" {
		t.Fatalf("saved after recovery = %v, want [newer]", saved)
	}
}
