// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func TestNotebookDocRoundTripAndCellHelpers(t *testing.T) {
	doc := emptyNotebookDoc()
	doc, first := notebookAddCell(doc, notebookKindMarkdown)
	if first == "" {
		t.Fatal("add markdown returned no id")
	}
	doc, changed := notebookSetCellText(doc, first, "# Title\n\nBody")
	if !changed {
		t.Fatal("set first cell text did not change the document")
	}
	doc, second := notebookAddCell(doc, "unknown-kind")
	if got := doc.Cells[len(doc.Cells)-1].Kind; got != notebookKindText {
		t.Fatalf("unknown cell kind = %q, want text recovery", got)
	}
	doc, _ = notebookSetCellText(doc, second, "plain text")
	doc, third := notebookAddCell(doc, notebookKindText)
	doc, _ = notebookSetCellText(doc, third, "third")

	// Reorder up and down while keeping the other cells in order.
	doc, ok := notebookMoveCell(doc, third, -1)
	if !ok {
		t.Fatal("move third cell up failed")
	}
	if got := []string{doc.Cells[0].ID, doc.Cells[1].ID, doc.Cells[2].ID}; got[1] != third || got[2] != second {
		t.Fatalf("order after move up = %v, want [%s %s %s]", got, first, third, second)
	}
	doc, ok = notebookMoveCell(doc, third, 1)
	if !ok || doc.Cells[2].ID != third {
		t.Fatalf("move third cell down failed: ok=%v", ok)
	}
	if _, ok := notebookMoveCell(doc, first, -1); ok {
		t.Fatal("moving the first cell up must be a no-op")
	}

	doc, ok = notebookSetCellKind(doc, second, notebookKindMarkdown)
	if !ok || doc.Cells[notebookCellIndex(doc, second)].Kind != notebookKindMarkdown {
		t.Fatal("set cell kind failed")
	}

	raw := marshalNotebookDoc(doc)
	parsed, err := parseNotebookDoc(raw)
	if err != nil {
		t.Fatalf("round-trip parse: %v", err)
	}
	if parsed.Version != notebookFormatVersion {
		t.Fatalf("round-trip version = %d", parsed.Version)
	}
	if len(parsed.Cells) != 3 {
		t.Fatalf("round-trip cells = %d", len(parsed.Cells))
	}
	for i, want := range []notebookCell{
		{ID: first, Kind: notebookKindMarkdown, Text: "# Title\n\nBody"},
		{ID: second, Kind: notebookKindMarkdown, Text: "plain text"},
		{ID: third, Kind: notebookKindText, Text: "third"},
	} {
		got := parsed.Cells[i]
		if got != want {
			t.Fatalf("cell %d round-trip = %+v, want %+v", i, got, want)
		}
	}

	deleted, ok := notebookDeleteCell(parsed, second)
	if !ok || len(deleted.Cells) != 2 || notebookCellIndex(deleted, second) >= 0 {
		t.Fatalf("delete cell failed: ok=%v cells=%+v", ok, deleted.Cells)
	}
	if _, ok := notebookDeleteCell(deleted, "missing"); ok {
		t.Fatal("deleting a missing cell must report no change")
	}
}

func TestNotebookMalformedMetadataRecovery(t *testing.T) {
	empty, err := parseNotebookDoc("")
	if err != nil || len(empty.Cells) != 0 || empty.Version != notebookFormatVersion {
		t.Fatalf("empty parse = %+v err=%v", empty, err)
	}
	if doc, err := parseNotebookDoc("{not json"); err == nil || len(doc.Cells) != 0 {
		t.Fatalf("invalid JSON recovery = %+v err=%v", doc, err)
	}

	doc, err := parseNotebookDoc(`{"version":99,"cells":[{"id":"a","kind":"weird","text":"keep"}]}`)
	if err == nil {
		t.Fatal("future version did not report a recovery error")
	}
	if len(doc.Cells) != 1 || doc.Cells[0].Text != "keep" || doc.Cells[0].Kind != notebookKindText {
		t.Fatalf("future version recovery = %+v", doc)
	}

	doc, err = parseNotebookDoc(`{"version":1,"cells":[
		{"id":"","kind":"markdown","text":"one"},
		{"id":"dup","kind":"text","text":"two"},
		{"id":"dup","kind":"text","text":"three"}
	]}`)
	if err != nil {
		t.Fatalf("recoverable ids reported a fatal error: %v", err)
	}
	seen := map[string]bool{}
	for i, cell := range doc.Cells {
		if cell.ID == "" || seen[cell.ID] {
			t.Fatalf("cell %d id not recovered: %q", i, cell.ID)
		}
		seen[cell.ID] = true
	}
	if got := []string{doc.Cells[0].Text, doc.Cells[1].Text, doc.Cells[2].Text}; strings.Join(got, ",") != "one,two,three" {
		t.Fatalf("recovered cell order = %v", got)
	}

	metaDoc, damaged, err := notebookDocFromMeta(map[string]any{NotebookCellsMetaKey: 42})
	if !damaged || err == nil || len(metaDoc.Cells) != 0 {
		t.Fatalf("non-string metadata = %+v damaged=%v err=%v", metaDoc, damaged, err)
	}
	if _, damaged, err := notebookDocFromMeta(map[string]any{}); damaged || err != nil {
		t.Fatalf("missing metadata = damaged=%v err=%v", damaged, err)
	}
	if _, damaged, err := notebookDocFromMeta(map[string]any{NotebookCellsMetaKey: "{bad"}); damaged || err == nil {
		t.Fatalf("string metadata damage = damaged=%v err=%v", damaged, err)
	}
}

func TestNotebookBoundsStayWithinMetadataLimit(t *testing.T) {
	huge := strings.Repeat("x", notebookMaxCellBytes*2)
	rawCell, err := json.Marshal(notebookDoc{Version: notebookFormatVersion, Cells: []notebookCell{
		{ID: "a", Kind: notebookKindText, Text: huge},
	}})
	if err != nil {
		t.Fatal(err)
	}
	doc, err := parseNotebookDoc(string(rawCell))
	if err == nil {
		t.Fatal("oversized cell did not report a recoverable trim")
	}
	if len(doc.Cells) != 1 || len(doc.Cells[0].Text) > notebookMaxCellBytes {
		t.Fatalf("cell bound = %d bytes", len(doc.Cells[0].Text))
	}

	many := notebookDoc{Version: notebookFormatVersion}
	for i := range 10 {
		many.Cells = append(many.Cells, notebookCell{
			ID:   fmt.Sprintf("cell-%d", i),
			Kind: notebookKindText,
			Text: strings.Repeat("y", notebookMaxCellBytes),
		})
	}
	raw, err := json.Marshal(many)
	if err != nil {
		t.Fatal(err)
	}
	if len(raw) <= notebookMaxMetaBytes {
		t.Fatalf("test setup is not oversized: %d bytes", len(raw))
	}
	bounded := marshalNotebookDoc(many)
	if len(bounded) > notebookMaxMetaBytes {
		t.Fatalf("bounded notebook = %d bytes, limit %d", len(bounded), notebookMaxMetaBytes)
	}
	parsed, err := parseNotebookDoc(bounded)
	if err != nil || len(parsed.Cells) == 0 {
		t.Fatalf("bounded notebook does not parse: cells=%d err=%v", len(parsed.Cells), err)
	}

	full := emptyNotebookDoc()
	for range notebookMaxCells {
		full, _ = notebookAddCell(full, notebookKindText)
	}
	if len(full.Cells) != notebookMaxCells {
		t.Fatalf("filled cells = %d", len(full.Cells))
	}
	if _, id := notebookAddCell(full, notebookKindText); id != "" {
		t.Fatal("cell limit did not reject another cell")
	}
}

func TestNotebookStateKeepsCellListStableWhileTyping(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	state := app.notebookState("block-1")
	state.observe(1, "{bad", false)
	if !state.damagedFlag() || state.cellCount() != 0 {
		t.Fatalf("malformed notebook = damaged=%v cells=%d", state.damagedFlag(), state.cellCount())
	}

	state.addCell(notebookKindMarkdown)
	state.addCell(notebookKindText)
	if state.damagedFlag() {
		t.Fatal("adding a cell did not clear the damaged flag")
	}
	doc := state.docSnapshot()
	if len(doc.Cells) != 2 {
		t.Fatalf("cells after add = %d", len(doc.Cells))
	}
	listRev := state.listRev.Peek()
	state.setCellText(doc.Cells[0].ID, "# hi")
	state.setCellText(doc.Cells[1].ID, "body")
	if got := state.listRev.Peek(); got != listRev {
		t.Fatalf("text edit rebuilt the cell list: listRev %d -> %d", listRev, got)
	}
	if state.draft.state().Status != metaSavePending {
		t.Fatalf("text edit did not mark the notebook pending: %q", state.draft.state().Status)
	}
	if got := state.docSnapshot().Cells[0].Text; got != "# hi" {
		t.Fatalf("cell text = %q", got)
	}

	// A dirty draft ignores incoming snapshots, including malformed ones.
	state.observe(2, "{still bad", false)
	if got := state.docSnapshot().Cells[0].Text; got != "# hi" {
		t.Fatalf("dirty notebook lost local text: %q", got)
	}

	state.moveCell(doc.Cells[0].ID, 1)
	if got := state.docSnapshot().Cells[0].ID; got != doc.Cells[1].ID {
		t.Fatal("move cell did not reorder the document")
	}
}

func TestNotebookPersistenceAndRecoveryRoundTrip(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotebookViewID, nil)
	app.Snapshot.Set(snap)
	state := app.notebookState("block-1")
	state.observe(1, "", false)

	state.addCell(notebookKindMarkdown)
	state.addCell(notebookKindText)
	doc := state.docSnapshot()
	state.setCellText(doc.Cells[0].ID, "# heading")
	state.setCellText(doc.Cells[1].ID, "body")
	state.flush()

	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 {
		t.Fatalf("setmeta calls = %v, want one coalesced write", calls)
	}
	if calls[0].ORef != "block:block-1" {
		t.Fatalf("oref = %q", calls[0].ORef)
	}
	raw, ok := calls[0].Meta[NotebookCellsMetaKey].(string)
	if !ok {
		t.Fatalf("notebook:cells = %T, want string", calls[0].Meta[NotebookCellsMetaKey])
	}
	if len(raw) > notebookMaxMetaBytes {
		t.Fatalf("saved notebook = %d bytes", len(raw))
	}

	// A fresh window/state rebuild reads the persisted document back.
	app2 := NewApp(nil)
	defer app2.Close()
	recovered := app2.notebookState("block-1")
	recovered.observe(2, raw, false)
	doc = recovered.docSnapshot()
	if len(doc.Cells) != 2 || doc.Cells[0].Text != "# heading" || doc.Cells[1].Text != "body" {
		t.Fatalf("recovered notebook = %+v", doc.Cells)
	}
	if recovered.damagedFlag() {
		t.Fatal("valid persisted notebook reported damage")
	}
}

func TestNotebookTesterRenderAddEditDeleteAndLocale(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	snap := testSnapshot(NotebookViewID, nil)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	state := app.notebookState("block-1")

	tt := ui.NewTester(func() {
		ui.Dynamic(func() {
			_ = app.locale.Get()
			app.renderNotebookBlock(snap, block)
		})
	}, 1100, 800)
	defer tt.Close()
	tt.Frame()
	for _, want := range []string{"Notebook", "No cells yet", "Add Markdown cell", "Add text cell", "Cells: 0"} {
		if !tt.HasText(want) {
			t.Errorf("notebook view missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Add Markdown cell"); err != nil {
		t.Fatalf("click add markdown: %v", err)
	}
	tt.Frame()
	if state.cellCount() != 1 {
		t.Fatalf("cells after add = %d", state.cellCount())
	}
	for _, want := range []string{"Markdown", "Cell 1", "Cells: 1"} {
		if !tt.HasText(want) {
			t.Errorf("notebook after add missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Focus("Cell 1 editor"); err != nil {
		t.Fatalf("focus cell editor: %v", err)
	}
	tt.Type("# hi")
	if got := state.docSnapshot().Cells[0].Text; got != "# hi" {
		t.Fatalf("typed cell = %q", got)
	}
	if err := tt.Click("Add text cell"); err != nil {
		t.Fatalf("click add text: %v", err)
	}
	tt.Frame()
	if state.cellCount() != 2 {
		t.Fatalf("cells after second add = %d", state.cellCount())
	}
	state.flush()
	tt.Frame()
	if !tt.HasText("Saved") {
		t.Fatalf("saved state missing; texts=%v", tt.Texts())
	}
	calls := testSetMetaCalls(t, fake.callsOf("setmeta"))
	if len(calls) != 1 {
		t.Fatalf("setmeta calls = %v", calls)
	}
	savedRaw, _ := calls[0].Meta[NotebookCellsMetaKey].(string)
	saved, err := parseNotebookDoc(savedRaw)
	if err != nil || len(saved.Cells) != 2 || saved.Cells[0].Text != "# hi" {
		t.Fatalf("saved notebook = %+v err=%v", saved.Cells, err)
	}

	doc := state.docSnapshot()
	for _, cell := range doc.Cells {
		state.deleteCell(cell.ID)
	}
	tt.Frame()
	if !tt.HasText("No cells yet") {
		t.Fatalf("empty state did not return; texts=%v", tt.Texts())
	}

	app.applyFullConfig(map[string]any{"app:language": i18n.LocaleChinese}, "", "")
	tt.Frame()
	for _, want := range []string{"笔记本", "暂无单元格", "添加 Markdown 单元格"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese notebook missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func TestDocumentBlockMetaHelpers(t *testing.T) {
	notes := NotesBlockMeta()
	if notes["view"] != NotesViewID {
		t.Fatalf("notes meta view = %v", notes["view"])
	}
	if text, ok := notes[NotesTextMetaKey].(string); !ok || text != "" {
		t.Fatalf("notes meta text = %#v", notes[NotesTextMetaKey])
	}
	notebook := NotebookBlockMeta()
	if notebook["view"] != NotebookViewID {
		t.Fatalf("notebook meta view = %v", notebook["view"])
	}
	raw, ok := notebook[NotebookCellsMetaKey].(string)
	if !ok {
		t.Fatalf("notebook meta cells = %T", notebook[NotebookCellsMetaKey])
	}
	doc, err := parseNotebookDoc(raw)
	if err != nil || len(doc.Cells) != 0 || doc.Version != notebookFormatVersion {
		t.Fatalf("notebook meta document = %+v err=%v", doc, err)
	}
}
