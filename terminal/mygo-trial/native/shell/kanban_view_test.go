// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func kanbanTestBoard() kanbanBoard {
	return kanbanBoard{Version: KanbanSchemaVersion, Columns: []kanbanColumn{
		{ID: "col-1", Name: "To do", Cards: []kanbanCard{
			{ID: "card-1", Text: "First"},
			{ID: "card-2", Text: "Second"},
		}},
		{ID: "col-2", Name: "Doing"},
	}}
}

func kanbanTestCardIDs(board kanbanBoard) map[string]int {
	out := make(map[string]int)
	for _, col := range board.Columns {
		for _, card := range col.Cards {
			out[card.ID]++
		}
	}
	return out
}

func TestKanbanStateRoundTripAndMeta(t *testing.T) {
	board := kanbanTestBoard()
	raw, err := encodeKanbanBoard(board)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	var decodedJSON map[string]any
	if err := json.Unmarshal([]byte(raw), &decodedJSON); err != nil {
		t.Fatalf("stored JSON: %v", err)
	}
	if decodedJSON["version"] != float64(KanbanSchemaVersion) {
		t.Fatalf("version = %v, want %d", decodedJSON["version"], KanbanSchemaVersion)
	}
	decoded, err := decodeKanbanBoard(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !reflect.DeepEqual(decoded, normalizeKanbanBoard(board)) {
		t.Fatalf("round trip changed board:\n got %+v\nwant %+v", decoded, board)
	}

	meta := KanbanBlockMeta("en")
	if meta["view"] != KanbanView {
		t.Fatalf("view = %v", meta["view"])
	}
	if _, ok := meta[KanbanMetaKey].(string); !ok {
		t.Fatalf("meta key %q is not a string: %v", KanbanMetaKey, meta[KanbanMetaKey])
	}
	starter, err := decodeKanbanBoard(meta[KanbanMetaKey].(string))
	if err != nil {
		t.Fatalf("starter board: %v", err)
	}
	if len(starter.Columns) != 3 || starter.Columns[0].Name != "To do" {
		t.Fatalf("starter board = %+v", starter)
	}
	zh := KanbanBlockMeta("zh-CN")
	starterZh, err := decodeKanbanBoard(zh[KanbanMetaKey].(string))
	if err != nil {
		t.Fatalf("zh starter board: %v", err)
	}
	if starterZh.Columns[0].Name != "待办" {
		t.Fatalf("zh starter column = %q", starterZh.Columns[0].Name)
	}
	if KanbanBlockTitle("zh-CN") != "看板" || KanbanBlockTitle("fr") != "Kanban" {
		t.Fatal("localized title mismatch")
	}
}

func TestKanbanMalformedAndBoundedRecovery(t *testing.T) {
	bad := []string{
		"{",
		`{"version":2,"columns":[]}`,
		`{"version":1,"columns":[{"id":"col-1","name":"A","cards":[]}],"extra":`,
		`{"version":1,"columns":[]} trailing`,
	}
	for _, raw := range bad {
		if _, err := decodeKanbanBoard(raw); err == nil {
			t.Errorf("decode(%q) accepted malformed data", raw)
		}
	}
	if _, err := decodeKanbanBoard(strings.Repeat("x", kanbanMaxStateBytes+1)); err == nil {
		t.Fatal("oversized board was accepted")
	}

	// Valid but over the caps: normalize keeps only what can render.
	var columns []kanbanColumn
	for range kanbanMaxColumns + 4 {
		cards := make([]kanbanCard, 0, kanbanMaxCardsPerColumn+5)
		for range kanbanMaxCardsPerColumn + 5 {
			cards = append(cards, kanbanCard{Text: strings.Repeat("x", kanbanMaxCardTextRunes+20)})
		}
		columns = append(columns, kanbanColumn{Name: "Column", Cards: cards})
	}
	raw, err := json.Marshal(kanbanBoard{Version: KanbanSchemaVersion, Columns: columns})
	if err != nil {
		t.Fatal(err)
	}
	board, err := decodeKanbanBoard(string(raw))
	if err != nil {
		t.Fatalf("bounded decode: %v", err)
	}
	if len(board.Columns) != kanbanMaxColumns {
		t.Fatalf("columns = %d, want %d", len(board.Columns), kanbanMaxColumns)
	}
	for _, col := range board.Columns {
		if len(col.Cards) > kanbanMaxCardsPerColumn {
			t.Fatalf("cards in column = %d", len(col.Cards))
		}
		for _, card := range col.Cards {
			if len([]rune(card.Text)) > kanbanMaxCardTextRunes {
				t.Fatalf("card text runes = %d", len([]rune(card.Text)))
			}
		}
	}
	if board.cardCount() > kanbanMaxCards {
		t.Fatalf("total cards = %d", board.cardCount())
	}

	// Missing and duplicate ids are made unique, so every action resolves.
	recovered, err := decodeKanbanBoard(`{"version":1,"columns":[{"id":"","name":"A","cards":[{"id":"","text":"one"},{"id":"x","text":"two"}]},{"id":"x","name":"B","cards":[{"id":"x","text":"three"}]}]}`)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, col := range recovered.Columns {
		if col.ID == "" || seen[col.ID] {
			t.Fatalf("column id %q is missing or duplicated", col.ID)
		}
		seen[col.ID] = true
		for _, card := range col.Cards {
			if card.ID == "" || seen[card.ID] {
				t.Fatalf("card id %q is missing or duplicated", card.ID)
			}
			seen[card.ID] = true
		}
	}
}

func TestKanbanMoveAndColumnDeleteInvariants(t *testing.T) {
	board := kanbanTestBoard()
	moved, err := kanbanMoveCard(board, "card-1", "col-2")
	if err != nil {
		t.Fatalf("move: %v", err)
	}
	counts := kanbanTestCardIDs(moved)
	if counts["card-1"] != 1 || counts["card-2"] != 1 || moved.cardCount() != 2 {
		t.Fatalf("card occurrences after move: %v", counts)
	}
	if idx := kanbanFindColumn(moved, "col-1"); len(moved.Columns[idx].Cards) != 1 || moved.Columns[idx].Cards[0].ID != "card-2" {
		t.Fatalf("source column after move: %+v", moved.Columns[idx])
	}
	if idx := kanbanFindColumn(moved, "col-2"); len(moved.Columns[idx].Cards) != 1 || moved.Columns[idx].Cards[0].ID != "card-1" {
		t.Fatalf("target column after move: %+v", moved.Columns[idx])
	}
	// Moving to the same column is a no-op.
	same, err := kanbanMoveCard(moved, "card-1", "col-2")
	if err != nil || !reflect.DeepEqual(same, moved) {
		t.Fatalf("self move changed board: %v", err)
	}
	// Unknown targets/cards fail without changing the board.
	if _, err := kanbanMoveCard(moved, "card-1", "missing"); err == nil {
		t.Fatal("move to missing column was accepted")
	}
	if _, err := kanbanMoveCard(moved, "missing", "col-2"); err == nil {
		t.Fatal("move of missing card was accepted")
	}
	removed, err := kanbanDeleteCard(moved, "card-2")
	if err != nil {
		t.Fatalf("delete card: %v", err)
	}
	if ids := kanbanTestCardIDs(removed); len(ids) != 1 || ids["card-1"] != 1 {
		t.Fatalf("cards after delete: %v", ids)
	}

	// Deleting a column deletes its cards and leaves no orphans.
	without, err := kanbanDeleteColumn(moved, "col-1")
	if err != nil {
		t.Fatalf("delete column: %v", err)
	}
	if len(without.Columns) != 1 || without.Columns[0].ID != "col-2" {
		t.Fatalf("columns after delete: %+v", without.Columns)
	}
	if ids := kanbanTestCardIDs(without); len(ids) != 1 || ids["card-1"] != 1 {
		t.Fatalf("cards after column delete: %v", ids)
	}
	empty, err := kanbanDeleteColumn(without, "col-2")
	if err != nil || len(empty.Columns) != 0 || empty.cardCount() != 0 {
		t.Fatalf("delete last column = %+v, %v", empty, err)
	}
}

func TestKanbanAddLimitsAndTextClamp(t *testing.T) {
	board := kanbanBoard{Version: KanbanSchemaVersion}
	for range kanbanMaxColumns {
		board, _ = kanbanAddColumn(board, "Column")
	}
	if _, err := kanbanAddColumn(board, "Overflow"); err != errKanbanLimit {
		t.Fatalf("column limit err = %v", err)
	}

	board = kanbanBoard{Version: KanbanSchemaVersion, Columns: []kanbanColumn{{ID: "col-1", Name: "A"}}}
	for range kanbanMaxCardsPerColumn {
		board, _ = kanbanAddCard(board, "col-1", "card")
	}
	if _, err := kanbanAddCard(board, "col-1", "one too many"); err != errKanbanLimit {
		t.Fatalf("card limit err = %v", err)
	}
	long, err := kanbanAddCard(kanbanTestBoard(), "col-2", strings.Repeat("长", kanbanMaxCardTextRunes+50))
	if err != nil {
		t.Fatal(err)
	}
	if got := len([]rune(long.Columns[1].Cards[0].Text)); got != kanbanMaxCardTextRunes {
		t.Fatalf("clamped text runes = %d", got)
	}
	if _, err := kanbanEditCard(kanbanTestBoard(), "card-1", "  "); err == nil {
		t.Fatal("empty card text was accepted")
	}

	over := kanbanBoard{Version: KanbanSchemaVersion}
	for range kanbanMaxColumns + 1 {
		over.Columns = append(over.Columns, kanbanColumn{Name: "Column"})
	}
	if _, err := encodeKanbanBoard(over); err != errKanbanLimit {
		t.Fatalf("encode over-limit columns err = %v", err)
	}
}

func kanbanTestApp(t *testing.T, meta map[string]any) (*App, *wavesrv.Snapshot, *wavesrv.Block) {
	t.Helper()
	app := NewApp(nil)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	snap := testSnapshot(KanbanView, meta)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	t.Cleanup(func() { app.Close() })
	return app, snap, block
}

func kanbanTestMeta(t *testing.T, board kanbanBoard) map[string]any {
	t.Helper()
	raw, err := encodeKanbanBoard(board)
	if err != nil {
		t.Fatal(err)
	}
	meta := KanbanBlockMeta("en")
	meta[KanbanMetaKey] = raw
	return meta
}

func TestKanbanRenderAddCardAndLocalRecovery(t *testing.T) {
	board, err := kanbanAddCard(kanbanDefaultBoard("en"), "col-1", "Ship it")
	if err != nil {
		t.Fatal(err)
	}
	app, snap, block := kanbanTestApp(t, kanbanTestMeta(t, board))
	tt := ui.NewTester(func() { app.RenderKanbanBlock(snap, block) }, 1400, 900)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"Kanban", "Columns and cards saved in this block",
		"To do", "Ship it", "Columns: 3 · Cards: 1",
		"Add card to To do", "Column actions for To do", "Card actions for Ship it",
	} {
		if !tt.HasText(want) {
			t.Errorf("Kanban render missing %q; texts=%v", want, tt.Texts())
		}
	}
	if err := tt.Click("Add card to To do"); err != nil {
		t.Fatalf("open add card: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Add card") {
		t.Fatalf("add card dialog missing: %v", tt.Texts())
	}
	tt.Type("New task")
	tt.Key(0, ui.KeyEnter)
	tt.Frame()
	st := app.kanbanState(block)
	if got := st.board.cardCount(); got != 2 {
		t.Fatalf("cards after add = %d; texts=%v", got, tt.Texts())
	}
	if !tt.HasText("New task") {
		t.Fatalf("new card did not render: %v", tt.Texts())
	}
	if !tt.HasText("Columns: 3 · Cards: 2") {
		t.Fatalf("summary did not update: %v", tt.Texts())
	}
	if block.Meta[KanbanMetaKey] != kanbanTestMeta(t, board)[KanbanMetaKey] {
		t.Fatal("meta changed without a backend acknowledgement")
	}
}

func TestKanbanMenuMovesCardBetweenColumns(t *testing.T) {
	board, err := kanbanAddCard(kanbanDefaultBoard("en"), "col-1", "Move me")
	if err != nil {
		t.Fatal(err)
	}
	app, snap, block := kanbanTestApp(t, kanbanTestMeta(t, board))
	tt := ui.NewTester(func() { app.RenderKanbanBlock(snap, block) }, 1400, 900)
	t.Cleanup(tt.Close)
	tt.Frame()
	if err := tt.Click("Card actions for Move me"); err != nil {
		t.Fatalf("open card menu: %v", err)
	}
	tt.Frame()
	if err := tt.Click("Move right"); err != nil {
		t.Fatalf("move right: %v", err)
	}
	tt.Frame()
	st := app.kanbanState(block)
	ci, _ := kanbanFindCard(st.board, board.Columns[0].Cards[0].ID)
	if ci != 1 {
		t.Fatalf("card column = %d, want 1; board=%+v", ci, st.board)
	}
	if len(st.board.Columns[0].Cards) != 0 || len(st.board.Columns[1].Cards) != 1 {
		t.Fatalf("columns after move: %+v", st.board.Columns)
	}
}

func TestKanbanRenderEmptyAndMalformedKeepOriginal(t *testing.T) {
	empty, err := encodeKanbanBoard(kanbanBoard{Version: KanbanSchemaVersion})
	if err != nil {
		t.Fatal(err)
	}
	meta := map[string]any{"view": KanbanView, KanbanMetaKey: empty}
	app, snap, block := kanbanTestApp(t, meta)
	tt := ui.NewTester(func() { app.RenderKanbanBlock(snap, block) }, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	if !tt.HasText("No columns yet") || !tt.HasText("Add column") {
		t.Fatalf("empty state missing: %v", tt.Texts())
	}

	bad := `{"version":1,"columns":[`
	block.Meta[KanbanMetaKey] = bad
	app2, snap2, block2 := kanbanTestApp(t, map[string]any{"view": KanbanView, KanbanMetaKey: bad})
	tt2 := ui.NewTester(func() { app2.RenderKanbanBlock(snap2, block2) }, 1200, 800)
	t.Cleanup(tt2.Close)
	tt2.Frame()
	if !tt2.HasText("Kanban data could not be read") {
		t.Fatalf("malformed error state missing: %v", tt2.Texts())
	}
	if block2.Meta[KanbanMetaKey] != bad {
		t.Fatalf("malformed original was overwritten: %v", block2.Meta[KanbanMetaKey])
	}
	if err := tt2.Click("Reset board"); err != nil {
		t.Fatalf("reset board: %v", err)
	}
	tt2.Frame()
	st := app2.kanbanState(block2)
	if st.invalid.Peek() || len(st.board.Columns) != 3 {
		t.Fatalf("reset state invalid=%v columns=%d", st.invalid.Peek(), len(st.board.Columns))
	}
	if st.localOnly != true {
		t.Fatal("local reset without a backend should stay local-only")
	}
	if !tt2.HasText("To do") {
		t.Fatalf("reset board did not render: %v", tt2.Texts())
	}
}

func TestKanbanRenderChinese(t *testing.T) {
	board := kanbanDefaultBoard("zh-CN")
	raw, err := encodeKanbanBoard(board)
	if err != nil {
		t.Fatal(err)
	}
	app, snap, block := kanbanTestApp(t, map[string]any{"view": KanbanView, KanbanMetaKey: raw})
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	tt := ui.NewTester(func() { app.RenderKanbanBlock(snap, block) }, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{"看板", "待办", "进行中", "已完成", "添加列", "向 待办 添加卡片"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese Kanban missing %q; texts=%v", want, tt.Texts())
		}
	}
	if i18n.T("zh-CN", i18n.KanbanBoardSummaryFormat) == "" {
		t.Fatal("summary key is empty")
	}
}
