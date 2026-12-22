// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	// KanbanView is the block view id for the built-in Kanban document.
	KanbanView = "kanban"
	// KanbanMetaKey is the block metadata key holding the versioned board.
	KanbanMetaKey = "kanban:state"
	// KanbanSchemaVersion is the only board schema this host reads or writes.
	KanbanSchemaVersion = 1

	kanbanMaxColumns         = 8
	kanbanMaxCardsPerColumn  = 50
	kanbanMaxCards           = 200
	kanbanMaxColumnNameRunes = 60
	kanbanMaxCardTextRunes   = 280
	kanbanMaxStateBytes      = 256 << 10
)

var (
	errKanbanInvalid  = errors.New("kanban data is invalid")
	errKanbanVersion  = errors.New("kanban data version is unsupported")
	errKanbanTooLarge = errors.New("kanban data is too large")
	errKanbanLimit    = errors.New("kanban limit reached")
	errKanbanMissing  = errors.New("kanban item not found")
)

type kanbanCard struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

type kanbanColumn struct {
	ID    string       `json:"id"`
	Name  string       `json:"name"`
	Cards []kanbanCard `json:"cards"`
}

type kanbanBoard struct {
	Version int            `json:"version"`
	Columns []kanbanColumn `json:"columns"`
}

func (b kanbanBoard) clone() kanbanBoard {
	out := kanbanBoard{Version: b.Version, Columns: make([]kanbanColumn, len(b.Columns))}
	for i, col := range b.Columns {
		out.Columns[i] = kanbanColumn{
			ID:    col.ID,
			Name:  col.Name,
			Cards: append([]kanbanCard(nil), col.Cards...),
		}
	}
	return out
}

func (b kanbanBoard) cardCount() int {
	total := 0
	for _, col := range b.Columns {
		total += len(col.Cards)
	}
	return total
}

// KanbanBlockTitle is the localized tab and page title for a Kanban block.
func KanbanBlockTitle(locale string) string {
	return i18n.T(i18n.Resolve(locale), i18n.BlockKanban)
}

// KanbanBlockSubtitle is the localized one-line description.
func KanbanBlockSubtitle(locale string) string {
	return i18n.T(i18n.Resolve(locale), i18n.KanbanSubtitle)
}

// KanbanBlockMeta returns the metadata for a new Kanban block, including a
// localized starter board. Main uses it when creating the block.
func KanbanBlockMeta(locale string) map[string]any {
	encoded, err := encodeKanbanBoard(kanbanDefaultBoard(locale))
	if err != nil {
		encoded = `{"version":1,"columns":[]}`
	}
	return map[string]any{
		"view":        KanbanView,
		KanbanMetaKey: encoded,
	}
}

// NewKanbanBlockMeta is KanbanBlockMeta in the window's current language.
func (a *App) NewKanbanBlockMeta() map[string]any {
	return KanbanBlockMeta(a.currentLocale())
}

func kanbanDefaultBoard(locale string) kanbanBoard {
	loc := i18n.Resolve(locale)
	return kanbanBoard{Version: KanbanSchemaVersion, Columns: []kanbanColumn{
		{ID: "col-1", Name: i18n.T(loc, i18n.KanbanDefaultToDo)},
		{ID: "col-2", Name: i18n.T(loc, i18n.KanbanDefaultInProgress)},
		{ID: "col-3", Name: i18n.T(loc, i18n.KanbanDefaultDone)},
	}}
}

// clipViewRunes trims text and cuts it to max runes without splitting a
// multi-byte character. It is shared by the document views.
func clipViewRunes(text string, maxRunes int) string {
	text = strings.TrimSpace(text)
	if maxRunes <= 0 {
		return ""
	}
	runes := []rune(text)
	if len(runes) <= maxRunes {
		return text
	}
	return strings.TrimSpace(string(runes[:maxRunes]))
}

func nextKanbanID(prefix string, used map[string]bool) string {
	for n := 1; ; n++ {
		id := fmt.Sprintf("%s-%d", prefix, n)
		if !used[id] {
			used[id] = true
			return id
		}
	}
}

// normalizeKanbanBoard makes a decoded or edited board safe to render and
// bounded in columns, cards, text and ids. It never returns an error: a
// caller that needs to refuse instead validates before encoding.
func normalizeKanbanBoard(board kanbanBoard) kanbanBoard {
	board.Version = KanbanSchemaVersion
	if board.Columns == nil {
		board.Columns = []kanbanColumn{}
	}
	if len(board.Columns) > kanbanMaxColumns {
		board.Columns = board.Columns[:kanbanMaxColumns]
	}
	used := make(map[string]bool, kanbanMaxColumns+kanbanMaxCards)
	seenID := func(id string) bool {
		if strings.TrimSpace(id) == "" || used[id] {
			return false
		}
		used[id] = true
		return true
	}
	total := 0
	for ci := range board.Columns {
		col := &board.Columns[ci]
		col.ID = strings.TrimSpace(col.ID)
		if !seenID(col.ID) {
			col.ID = nextKanbanID("col", used)
		}
		col.Name = clipViewRunes(col.Name, kanbanMaxColumnNameRunes)
		if len(col.Cards) > kanbanMaxCardsPerColumn {
			col.Cards = col.Cards[:kanbanMaxCardsPerColumn]
		}
		cards := make([]kanbanCard, 0, len(col.Cards))
		for _, card := range col.Cards {
			if total >= kanbanMaxCards {
				break
			}
			card.ID = strings.TrimSpace(card.ID)
			if !seenID(card.ID) {
				card.ID = nextKanbanID("card", used)
			}
			card.Text = clipViewRunes(card.Text, kanbanMaxCardTextRunes)
			cards = append(cards, card)
			total++
		}
		col.Cards = cards
	}
	return board
}

func decodeKanbanBoard(raw string) (kanbanBoard, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return kanbanBoard{Version: KanbanSchemaVersion}, nil
	}
	if len(raw) > kanbanMaxStateBytes {
		return kanbanBoard{Version: KanbanSchemaVersion}, errKanbanTooLarge
	}
	var board kanbanBoard
	if err := json.Unmarshal([]byte(raw), &board); err != nil {
		return kanbanBoard{Version: KanbanSchemaVersion}, errKanbanInvalid
	}
	if board.Version != KanbanSchemaVersion {
		return kanbanBoard{Version: KanbanSchemaVersion}, errKanbanVersion
	}
	return normalizeKanbanBoard(board), nil
}

// encodeKanbanBoard validates limits and returns the compact JSON stored in
// block meta. Oversized boards are refused instead of silently truncated.
func encodeKanbanBoard(board kanbanBoard) (string, error) {
	if len(board.Columns) > kanbanMaxColumns || board.cardCount() > kanbanMaxCards {
		return "", errKanbanLimit
	}
	for _, col := range board.Columns {
		if len(col.Cards) > kanbanMaxCardsPerColumn {
			return "", errKanbanLimit
		}
	}
	board = normalizeKanbanBoard(board.clone())
	raw, err := json.Marshal(board)
	if err != nil {
		return "", err
	}
	if len(raw) > kanbanMaxStateBytes {
		return "", errKanbanTooLarge
	}
	return string(raw), nil
}

// kanbanRawMeta reads the stored board text, preserving the original string
// when it is malformed. Object values are accepted for forward compatibility
// with a backend that decoded the metadata for us.
func kanbanRawMeta(meta map[string]any) string {
	if meta == nil {
		return ""
	}
	switch value := meta[KanbanMetaKey].(type) {
	case string:
		return value
	case json.RawMessage:
		return string(value)
	case map[string]any, []any:
		raw, err := json.Marshal(value)
		if err != nil {
			return ""
		}
		return string(raw)
	default:
		return ""
	}
}

func kanbanFindColumn(board kanbanBoard, columnID string) int {
	for i, col := range board.Columns {
		if col.ID == columnID {
			return i
		}
	}
	return -1
}

func kanbanFindCard(board kanbanBoard, cardID string) (int, int) {
	for ci, col := range board.Columns {
		for ri, card := range col.Cards {
			if card.ID == cardID {
				return ci, ri
			}
		}
	}
	return -1, -1
}

func kanbanAddColumn(board kanbanBoard, name string) (kanbanBoard, error) {
	board = board.clone()
	if len(board.Columns) >= kanbanMaxColumns {
		return board, errKanbanLimit
	}
	name = clipViewRunes(name, kanbanMaxColumnNameRunes)
	if name == "" {
		return board, errKanbanInvalid
	}
	used := make(map[string]bool)
	for _, col := range board.Columns {
		used[col.ID] = true
		for _, card := range col.Cards {
			used[card.ID] = true
		}
	}
	board.Columns = append(board.Columns, kanbanColumn{ID: nextKanbanID("col", used), Name: name})
	return board, nil
}

func kanbanRenameColumn(board kanbanBoard, columnID, name string) (kanbanBoard, error) {
	board = board.clone()
	idx := kanbanFindColumn(board, columnID)
	if idx < 0 {
		return board, errKanbanMissing
	}
	name = clipViewRunes(name, kanbanMaxColumnNameRunes)
	if name == "" {
		return board, errKanbanInvalid
	}
	board.Columns[idx].Name = name
	return board, nil
}

func kanbanAddCard(board kanbanBoard, columnID, text string) (kanbanBoard, error) {
	board = board.clone()
	idx := kanbanFindColumn(board, columnID)
	if idx < 0 {
		return board, errKanbanMissing
	}
	if len(board.Columns[idx].Cards) >= kanbanMaxCardsPerColumn || board.cardCount() >= kanbanMaxCards {
		return board, errKanbanLimit
	}
	text = clipViewRunes(text, kanbanMaxCardTextRunes)
	if text == "" {
		return board, errKanbanInvalid
	}
	used := make(map[string]bool)
	for _, col := range board.Columns {
		used[col.ID] = true
		for _, card := range col.Cards {
			used[card.ID] = true
		}
	}
	board.Columns[idx].Cards = append(board.Columns[idx].Cards, kanbanCard{ID: nextKanbanID("card", used), Text: text})
	return board, nil
}

func kanbanEditCard(board kanbanBoard, cardID, text string) (kanbanBoard, error) {
	board = board.clone()
	ci, ri := kanbanFindCard(board, cardID)
	if ci < 0 {
		return board, errKanbanMissing
	}
	text = clipViewRunes(text, kanbanMaxCardTextRunes)
	if text == "" {
		return board, errKanbanInvalid
	}
	board.Columns[ci].Cards[ri].Text = text
	return board, nil
}

func kanbanDeleteCard(board kanbanBoard, cardID string) (kanbanBoard, error) {
	board = board.clone()
	ci, ri := kanbanFindCard(board, cardID)
	if ci < 0 {
		return board, errKanbanMissing
	}
	board.Columns[ci].Cards = append(board.Columns[ci].Cards[:ri], board.Columns[ci].Cards[ri+1:]...)
	return board, nil
}

func kanbanDeleteColumn(board kanbanBoard, columnID string) (kanbanBoard, error) {
	board = board.clone()
	idx := kanbanFindColumn(board, columnID)
	if idx < 0 {
		return board, errKanbanMissing
	}
	board.Columns = append(board.Columns[:idx], board.Columns[idx+1:]...)
	return board, nil
}

// kanbanMoveCard moves one card to the end of another column. The card
// exists exactly once afterwards; moving to its own column is a no-op.
func kanbanMoveCard(board kanbanBoard, cardID, targetColumnID string) (kanbanBoard, error) {
	board = board.clone()
	ci, ri := kanbanFindCard(board, cardID)
	if ci < 0 {
		return board, errKanbanMissing
	}
	ti := kanbanFindColumn(board, targetColumnID)
	if ti < 0 {
		return board, errKanbanMissing
	}
	if ci == ti {
		return board, nil
	}
	if len(board.Columns[ti].Cards) >= kanbanMaxCardsPerColumn {
		return board, errKanbanLimit
	}
	card := board.Columns[ci].Cards[ri]
	board.Columns[ci].Cards = append(board.Columns[ci].Cards[:ri], board.Columns[ci].Cards[ri+1:]...)
	board.Columns[ti].Cards = append(board.Columns[ti].Cards, card)
	return board, nil
}

func kanbanMoveColumn(board kanbanBoard, columnID string, delta int) (kanbanBoard, error) {
	board = board.clone()
	idx := kanbanFindColumn(board, columnID)
	if idx < 0 {
		return board, errKanbanMissing
	}
	next := idx + delta
	if next < 0 || next >= len(board.Columns) {
		return board, errKanbanMissing
	}
	board.Columns[idx], board.Columns[next] = board.Columns[next], board.Columns[idx]
	return board, nil
}

type kanbanEditorKind int

const (
	kanbanEditNone kanbanEditorKind = iota
	kanbanEditNewColumn
	kanbanEditRenameColumn
	kanbanEditNewCard
	kanbanEditCardText
)

type kanbanEditor struct {
	Kind     kanbanEditorKind
	ColumnID string
	CardID   string
}

type kanbanViewState struct {
	board   kanbanBoard
	rev     *ui.Signal[int]
	status  *ui.Signal[string]
	invalid *ui.Signal[bool]
	editor  *ui.Signal[kanbanEditor]
	draft   *ui.Signal[string]

	loaded     bool
	localOnly  bool
	syncedRaw  string
	pendingRaw string
	lastAck    kanbanBoard
	writeGen   int
}

type kanbanStateKey struct {
	app     *App
	blockID string
}

var kanbanStates sync.Map // kanbanStateKey -> *kanbanViewState

func (a *App) kanbanState(block *wavesrv.Block) *kanbanViewState {
	key := kanbanStateKey{app: a, blockID: block.OID}
	if value, ok := kanbanStates.Load(key); ok {
		return value.(*kanbanViewState)
	}
	st := &kanbanViewState{
		board:   kanbanBoard{Version: KanbanSchemaVersion},
		rev:     ui.NewSignal(0),
		status:  ui.NewSignal(""),
		invalid: ui.NewSignal(false),
		editor:  ui.NewSignal(kanbanEditor{}),
		draft:   ui.NewSignal(""),
	}
	st.lastAck = st.board
	actual, _ := kanbanStates.LoadOrStore(key, st)
	return actual.(*kanbanViewState)
}

func (a *App) syncKanbanState(block *wavesrv.Block, st *kanbanViewState) {
	raw := kanbanRawMeta(block.Meta)
	if !st.loaded {
		st.loaded = true
		st.syncedRaw = raw
		a.applyKanbanRaw(st, raw)
		return
	}
	if st.localOnly && a.Client == nil {
		return
	}
	if st.pendingRaw != "" {
		if raw == st.pendingRaw {
			st.pendingRaw = ""
			st.syncedRaw = raw
		}
		return
	}
	if raw == st.syncedRaw {
		return
	}
	st.syncedRaw = raw
	a.applyKanbanRaw(st, raw)
}

func (a *App) applyKanbanRaw(st *kanbanViewState, raw string) {
	board, err := decodeKanbanBoard(raw)
	if err != nil {
		st.board = kanbanBoard{Version: KanbanSchemaVersion}
		st.lastAck = st.board
		st.invalid.Set(true)
		st.status.Set("")
		st.rev.Set(st.rev.Peek() + 1)
		return
	}
	st.invalid.Set(false)
	st.board = board
	st.lastAck = board.clone()
	st.rev.Set(st.rev.Peek() + 1)
}

func (a *App) bumpKanban(st *kanbanViewState) {
	st.rev.Set(st.rev.Peek() + 1)
}

// applyKanbanBoard applies an edited board locally and persists it. It is
// optimistic only while the write is in flight: the status says saving, and a
// failure restores the last acknowledged board.
func (a *App) applyKanbanBoard(block *wavesrv.Block, st *kanbanViewState, next kanbanBoard) bool {
	if block == nil {
		return false
	}
	encoded, err := encodeKanbanBoard(next)
	if err != nil {
		st.status.Set(a.t(i18n.KanbanLimitReached))
		return false
	}
	st.board = normalizeKanbanBoard(next.clone())
	st.invalid.Set(false)
	st.status.Set(a.t(i18n.CommonSaving))
	a.bumpKanban(st)
	a.persistKanban(block.OID, st, st.board, encoded)
	return true
}

func (a *App) persistKanban(blockID string, st *kanbanViewState, next kanbanBoard, encoded string) {
	if a.Client == nil {
		st.localOnly = true
		st.lastAck = next.clone()
		st.syncedRaw = encoded
		st.pendingRaw = ""
		st.status.Set("")
		return
	}
	st.localOnly = false
	snap := a.currentSnapshot()
	st.pendingRaw = encoded
	st.writeGen++
	gen := st.writeGen
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := a.setBlockMeta(ctx, snap, blockID, map[string]any{KanbanMetaKey: encoded})
		a.post(func() {
			if gen != st.writeGen {
				return
			}
			if err != nil {
				st.board = st.lastAck.clone()
				st.pendingRaw = ""
				st.syncedRaw = ""
				st.status.Set(a.t(i18n.KanbanSaveFailed))
				a.bumpKanban(st)
				return
			}
			st.lastAck = next.clone()
			st.syncedRaw = encoded
			st.status.Set("")
			// Keep pendingRaw until the snapshot echoes this exact JSON, so
			// a stale snapshot cannot overwrite the acknowledged board.
			a.requestRefresh()
		})
	}()
}

func kanbanColumnName(st *kanbanViewState, columnID string) string {
	if idx := kanbanFindColumn(st.board, columnID); idx >= 0 {
		return st.board.Columns[idx].Name
	}
	return ""
}

func (a *App) openKanbanEditor(st *kanbanViewState, editor kanbanEditor, draft string) {
	st.draft.Set(draft)
	st.editor.Set(editor)
}

func (a *App) commitKanbanEditor(block *wavesrv.Block, st *kanbanViewState) bool {
	ed := st.editor.Peek()
	if ed.Kind == kanbanEditNone {
		return false
	}
	draft := strings.TrimSpace(st.draft.Peek())
	if draft == "" {
		return false
	}
	var next kanbanBoard
	var err error
	switch ed.Kind {
	case kanbanEditNewColumn:
		next, err = kanbanAddColumn(st.board, draft)
	case kanbanEditRenameColumn:
		next, err = kanbanRenameColumn(st.board, ed.ColumnID, draft)
	case kanbanEditNewCard:
		next, err = kanbanAddCard(st.board, ed.ColumnID, draft)
	case kanbanEditCardText:
		next, err = kanbanEditCard(st.board, ed.CardID, draft)
	default:
		return false
	}
	if err != nil {
		st.status.Set(a.t(i18n.KanbanLimitReached))
		return false
	}
	if !a.applyKanbanBoard(block, st, next) {
		return false
	}
	st.editor.Set(kanbanEditor{})
	return true
}

// RenderKanbanBlock draws the built-in Kanban document for one block. Main's
// renderBlock dispatch calls it for view id "kanban".
func (a *App) RenderKanbanBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if a == nil || block == nil || block.OID == "" {
		return
	}
	st := a.kanbanState(block)
	a.syncKanbanState(block, st)
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = KanbanBlockTitle(a.currentLocale())
	}

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, KanbanBlockSubtitle(a.currentLocale()))
		a.renderKanbanToolbar(st)
		ui.Dynamic(func() {
			_ = st.rev.Get()
			if st.invalid.Get() {
				a.renderKanbanError(block, st)
				return
			}
			if len(st.board.Columns) == 0 {
				ui.Column().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Align(s.Stretch), s.Background(s.Palette.Background),
				).Children(func() {
					widgets.EmptyState(a.t(i18n.KanbanEmptyTitle), a.t(i18n.KanbanEmptyBody))
				})
				return
			}
			a.renderKanbanBoard(block, st)
		})
	})
	a.renderKanbanDialog(block, st)
}

func (a *App) renderKanbanToolbar(st *kanbanViewState) {
	ui.Row().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Height(theme.ToolbarHeight),
		s.Padding(0, theme.SpaceLG), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		widgets.PrimaryButton(a.t(i18n.KanbanAddColumn), func() {
			a.openKanbanEditor(st, kanbanEditor{Kind: kanbanEditNewColumn}, "")
		})
		ui.Text(func() string {
			_ = st.rev.Get()
			return a.tf(i18n.KanbanBoardSummaryFormat, len(st.board.Columns), st.board.cardCount())
		}).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.MinWidth(s.Px(0)))
		ui.Text(func() string { return st.status.Get() }).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
			s.TextAlign(s.End), s.SingleLine(true), muted,
		)
	})
}

func (a *App) renderKanbanError(block *wavesrv.Block, st *kanbanViewState) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Center),
		s.Justify(s.Center), s.Background(s.Palette.Background),
	).Role(ui.RoleStatus).Children(func() {
		ui.Text(a.t(i18n.KanbanErrorTitle)).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold),
			s.TextAlign(s.Center), s.Wrap(true),
		)
		ui.Text(a.t(i18n.KanbanErrorBody)).Style(
			s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center),
			s.Wrap(true), s.MaxWidth(s.Px(520)),
		)
		widgets.PrimaryButton(a.t(i18n.KanbanReset), func() {
			a.applyKanbanBoard(block, st, kanbanDefaultBoard(a.currentLocale()))
		})
	})
}

func kanbanColumnStyle() s.Attr {
	return s.Of(
		s.Width(s.Px(280)), s.Height(s.Fill), s.MinHeight(s.Px(0)),
		s.NoShrink(true), s.Padding(theme.SpaceSM), s.Gap(theme.SpaceSM),
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(theme.PanelBg), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.Radius(theme.RadiusLG),
	)
}

func kanbanCardStyle() s.Attr {
	return s.Of(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Gap(theme.SpaceXS), s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(theme.CardBg), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.Radius(theme.RadiusMD),
	)
}

func (a *App) renderKanbanBoard(block *wavesrv.Block, st *kanbanViewState) {
	ui.Box().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Overflow(s.ScrollX), s.Background(s.Palette.Background),
	).Label(a.t(i18n.BlockKanban)).Children(func() {
		ui.Row().Style(
			s.Height(s.Fill), s.MinHeight(s.Px(0)), s.Padding(theme.SpaceMD, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceMD),
		).Children(func() {
			for i := range st.board.Columns {
				a.renderKanbanColumn(block, st, st.board.Columns[i], i)
			}
		})
	})
}

func (a *App) renderKanbanColumn(block *wavesrv.Block, st *kanbanViewState, col kanbanColumn, index int) {
	name := col.Name
	if strings.TrimSpace(name) == "" {
		name = a.t(i18n.KanbanUntitledColumn)
	}
	ui.Column().Style(kanbanColumnStyle()).Role(ui.RoleGroup).
		Label(a.tf(i18n.KanbanColumnLabelFormat, name)).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
			s.Align(s.Center), s.Gap(theme.SpaceXS),
		).Children(func() {
			ui.Text(name).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
				s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			ui.Text(a.tf(i18n.KanbanCardCountFormat, len(col.Cards))).Style(
				s.FontSize(theme.FontXS), muted, s.NoShrink(true),
			)
			a.kanbanColumnMenu(block, st, col, index, name)
		})
		ui.ScrollView().Style(
			s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)),
		).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch),
			).Children(func() {
				for _, card := range col.Cards {
					a.renderKanbanCard(block, st, col, card)
				}
				a.kanbanAddCardButton(st, col, name)
			})
		})
	})
}

func (a *App) kanbanColumnMenu(block *wavesrv.Block, st *kanbanViewState, col kanbanColumn, index int, name string) {
	label := a.tf(i18n.KanbanColumnActionsFormat, name)
	widgets.MenuIconButton(widgets.Icons.More, label, func(m *ui.Menu) {
		widgets.StyleMenu(m)
		atCap := len(col.Cards) >= kanbanMaxCardsPerColumn || st.board.cardCount() >= kanbanMaxCards
		m.Item(a.t(i18n.KanbanAddCardTitle)).Icon(widgets.MenuIconFor(widgets.Icons.Plus)).
			Disabled(atCap).OnClick(func() {
			a.openKanbanEditor(st, kanbanEditor{Kind: kanbanEditNewCard, ColumnID: col.ID}, "")
		})
		m.Item(a.t(i18n.KanbanRenameColumn)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).OnClick(func() {
			a.openKanbanEditor(st, kanbanEditor{Kind: kanbanEditRenameColumn, ColumnID: col.ID}, col.Name)
		})
		m.Separator()
		left := m.Item(a.t(i18n.KanbanMoveLeft)).Icon(widgets.MenuIconFor(widgets.Icons.ArrowLeft)).Disabled(index == 0)
		left.OnClick(func() {
			next, err := kanbanMoveColumn(st.board, col.ID, -1)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
		right := m.Item(a.t(i18n.KanbanMoveRight)).Icon(widgets.MenuIconFor(widgets.Icons.ArrowRight)).Disabled(index >= len(st.board.Columns)-1)
		right.OnClick(func() {
			next, err := kanbanMoveColumn(st.board, col.ID, 1)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
		m.Separator()
		m.Item(a.t(i18n.KanbanDeleteColumn)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Danger().OnClick(func() {
			next, err := kanbanDeleteColumn(st.board, col.ID)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
	})
}

func (a *App) kanbanAddCardButton(st *kanbanViewState, col kanbanColumn, name string) {
	label := a.tf(i18n.KanbanAddCardFormat, name)
	atCap := len(col.Cards) >= kanbanMaxCardsPerColumn || st.board.cardCount() >= kanbanMaxCards
	btn := ui.ButtonBase().Role(ui.RoleButton).Label(label).Tooltip(label).
		OnClick(func() {
			if atCap {
				st.status.Set(a.t(i18n.KanbanLimitReached))
				return
			}
			a.openKanbanEditor(st, kanbanEditor{Kind: kanbanEditNewCard, ColumnID: col.ID}, "")
		}).Style(
		s.Width(s.Fill), s.Height(theme.ControlSM), s.Direction(s.Horizontal),
		s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.SpaceXS),
		s.Radius(theme.RadiusSM), s.Cursor(s.CursorPointer),
		s.Background(theme.BgAdd), s.TextColor(theme.TextAdd),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Hover(s.Background(theme.PanelBg)),
	)
	if atCap {
		btn = btn.Disabled(true)
	}
	btn.Children(func() {
		ui.Icon(widgets.Icons.Plus).Style(s.Width(theme.IconXS), s.Height(theme.IconXS))
		ui.Text(label).Style(s.FontSize(theme.FontXS), s.SingleLine(true))
	})
}

func (a *App) renderKanbanCard(block *wavesrv.Block, st *kanbanViewState, col kanbanColumn, card kanbanCard) {
	text := card.Text
	if strings.TrimSpace(text) == "" {
		text = a.t(i18n.KanbanUntitledCard)
	}
	label := a.tf(i18n.KanbanCardLabelFormat, text)
	ui.Column().Style(kanbanCardStyle()).Role(ui.RoleGroup).Label(label).Children(func() {
		ui.Text(text).Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
			s.Wrap(true), s.MaxHeight(s.Px(64)),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS),
		).Children(func() {
			ui.Text("•").Style(s.FontSize(theme.FontXS), s.TextColor(s.Palette.Accent))
			ui.Box().Style(s.Grow(1))
			a.kanbanCardMenu(block, st, col, card, text)
		})
	})
}

func (a *App) kanbanCardMenu(block *wavesrv.Block, st *kanbanViewState, col kanbanColumn, card kanbanCard, text string) {
	actions := a.tf(i18n.KanbanCardActionsFormat, text)
	colIndex := kanbanFindColumn(st.board, col.ID)
	widgets.MenuIconButton(widgets.Icons.More, actions, func(m *ui.Menu) {
		widgets.StyleMenu(m)
		m.Item(a.t(i18n.KanbanEditCard)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).OnClick(func() {
			draft := ""
			if ci, ri := kanbanFindCard(st.board, card.ID); ci >= 0 {
				draft = st.board.Columns[ci].Cards[ri].Text
			}
			a.openKanbanEditor(st, kanbanEditor{Kind: kanbanEditCardText, ColumnID: col.ID, CardID: card.ID}, draft)
		})
		m.Separator()
		left := m.Item(a.t(i18n.KanbanMoveLeft)).Icon(widgets.MenuIconFor(widgets.Icons.ArrowLeft)).Disabled(colIndex <= 0)
		left.OnClick(func() {
			idx := kanbanFindColumn(st.board, col.ID)
			if idx <= 0 {
				return
			}
			next, err := kanbanMoveCard(st.board, card.ID, st.board.Columns[idx-1].ID)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
		right := m.Item(a.t(i18n.KanbanMoveRight)).Icon(widgets.MenuIconFor(widgets.Icons.ArrowRight)).Disabled(colIndex < 0 || colIndex >= len(st.board.Columns)-1)
		right.OnClick(func() {
			idx := kanbanFindColumn(st.board, col.ID)
			if idx < 0 || idx >= len(st.board.Columns)-1 {
				return
			}
			next, err := kanbanMoveCard(st.board, card.ID, st.board.Columns[idx+1].ID)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
		m.Separator()
		m.Item(a.t(i18n.KanbanDeleteCard)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Danger().OnClick(func() {
			next, err := kanbanDeleteCard(st.board, card.ID)
			if err == nil {
				a.applyKanbanBoard(block, st, next)
			}
		})
	})
}

func (a *App) renderKanbanDialog(block *wavesrv.Block, st *kanbanViewState) {
	ui.DialogFor(st.editor, func(ed kanbanEditor, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(440)), s.Padding(theme.SpaceLG), s.Gap(theme.SpaceSM),
			s.Direction(s.Vertical), s.Align(s.Stretch),
			s.Background(s.Palette.Background), s.Radius(theme.RadiusLG),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Shadow(theme.OverlayShadow),
		)
		title := ""
		label := ""
		switch ed.Kind {
		case kanbanEditNewColumn:
			title = a.t(i18n.KanbanNewColumnTitle)
			label = a.t(i18n.KanbanColumnName)
		case kanbanEditRenameColumn:
			title = a.t(i18n.KanbanRenameColumnTitle)
			label = a.t(i18n.KanbanColumnName)
		case kanbanEditNewCard:
			title = a.t(i18n.KanbanAddCardTitle)
			label = a.t(i18n.KanbanCardText)
		case kanbanEditCardText:
			title = a.t(i18n.KanbanEditCardTitle)
			label = a.t(i18n.KanbanCardText)
		default:
			return
		}
		ui.Text(title).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Wrap(true))
		if ed.Kind == kanbanEditNewCard || ed.Kind == kanbanEditRenameColumn {
			if name := kanbanColumnName(st, ed.ColumnID); name != "" {
				ui.Text(name).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			}
		}
		maxLen := kanbanMaxCardTextRunes
		if ed.Kind == kanbanEditNewColumn || ed.Kind == kanbanEditRenameColumn {
			maxLen = kanbanMaxColumnNameRunes
		}
		ui.TextInput(st.draft).MaxLength(maxLen).
			OnSubmit(func() { a.commitKanbanEditor(block, st) }).
			OnTextKey(func(k ui.TextKey) bool {
				if k.Key == ui.KeyEscape && k.Mods == 0 {
					st.editor.Set(kanbanEditor{})
					return true
				}
				return false
			}).Label(label).AutoFocus().
			Style(s.Height(theme.ControlMD), s.Padding(0, theme.SpaceSM), s.Radius(theme.RadiusSM))
		ui.Text(func() string { return st.status.Get() }).Style(
			s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Wrap(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
			s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.ButtonBase().Label(a.t(i18n.CommonCancel)).OnClick(func() {
				st.editor.Set(kanbanEditor{})
			}).Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
			ui.Dynamic(func() {
				empty := strings.TrimSpace(st.draft.Get()) == ""
				save := widgets.PrimaryButton(a.t(i18n.CommonSave), func() {
					a.commitKanbanEditor(block, st)
				})
				save.Disabled(empty)
			})
		})
	})
}
