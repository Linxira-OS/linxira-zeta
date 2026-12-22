// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"crypto/rand"
	"encoding/hex"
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
	notebookFormatVersion = 1
	notebookMaxCellIDLen  = 64

	notebookKindMarkdown = "markdown"
	notebookKindText     = "text"
)

var (
	errNotebookMalformed = errors.New("notebook metadata is not valid JSON")
	errNotebookVersion   = errors.New("unsupported notebook metadata version")
)

// notebookCell is one ordered, editable cell. Text is never executed or sent
// over the network; it is stored verbatim in the block's metadata document.
type notebookCell struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	Text string `json:"text"`
}

// notebookDoc is the versioned JSON shape persisted under
// NotebookCellsMetaKey.
type notebookDoc struct {
	Version int            `json:"version"`
	Cells   []notebookCell `json:"cells"`
}

func emptyNotebookDoc() notebookDoc {
	return notebookDoc{Version: notebookFormatVersion, Cells: []notebookCell{}}
}

func normalizeNotebookKind(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case notebookKindMarkdown, "md":
		return notebookKindMarkdown
	default:
		// Unknown kinds still carry user text; recover them as plain text
		// instead of dropping the cell.
		return notebookKindText
	}
}

func notebookKindKey(kind string) i18n.Key {
	if normalizeNotebookKind(kind) == notebookKindMarkdown {
		return i18n.NotebookKindMarkdown
	}
	return i18n.NotebookKindText
}

func boundNotebookCellText(text string) (string, bool) {
	text = strings.ToValidUTF8(text, "")
	if len(text) <= notebookMaxCellBytes {
		return text, false
	}
	return truncateUTF8(text, notebookMaxCellBytes), true
}

func notebookRecoveredCellID(index int, seen map[string]bool) string {
	for n := index + 1; ; n++ {
		id := fmt.Sprintf("cell-%d", n)
		if !seen[id] {
			return id
		}
	}
}

// newNotebookCellID returns a fresh stable id. crypto/rand keeps ids unique
// across blocks/windows without a process-wide counter.
func newNotebookCellID() string {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err == nil {
		return "cell-" + hex.EncodeToString(buf[:])
	}
	return fmt.Sprintf("cell-%d", time.Now().UnixNano())
}

// normalizeNotebookDoc repairs recoverable damage (missing/duplicate ids,
// unknown kinds, oversized cells) and bounds the document before persistence.
func normalizeNotebookDoc(doc notebookDoc) notebookDoc {
	out := emptyNotebookDoc()
	count := len(doc.Cells)
	if count > notebookMaxCells {
		count = notebookMaxCells
	}
	seen := make(map[string]bool, count)
	for i := range count {
		cell := doc.Cells[i]
		cell.Kind = normalizeNotebookKind(cell.Kind)
		cell.Text, _ = boundNotebookCellText(cell.Text)
		id := strings.TrimSpace(cell.ID)
		if id == "" || len(id) > notebookMaxCellIDLen || seen[id] {
			id = notebookRecoveredCellID(i, seen)
		}
		seen[id] = true
		cell.ID = id
		out.Cells = append(out.Cells, cell)
	}
	return out
}

func notebookJSON(doc notebookDoc) string {
	raw, err := json.Marshal(doc)
	if err != nil {
		return `{"version":1,"cells":[]}`
	}
	return string(raw)
}

// marshalNotebookDoc bounds the complete serialized document, trimming cell
// text (never splitting a rune) until it fits the metadata limit.
func marshalNotebookDoc(doc notebookDoc) string {
	doc = normalizeNotebookDoc(doc)
	raw := notebookJSON(doc)
	for len(raw) > notebookMaxMetaBytes {
		changed := false
		for i := range doc.Cells {
			length := len(doc.Cells[i].Text)
			if length == 0 {
				continue
			}
			next := length * 3 / 4
			if next >= length {
				next = length - 1
			}
			doc.Cells[i].Text = truncateUTF8(doc.Cells[i].Text, next)
			changed = true
		}
		if !changed {
			break
		}
		raw = notebookJSON(doc)
	}
	for len(raw) > notebookMaxMetaBytes && len(doc.Cells) > 0 {
		doc.Cells = doc.Cells[:len(doc.Cells)-1]
		raw = notebookJSON(doc)
	}
	if len(raw) > notebookMaxMetaBytes {
		return notebookJSON(emptyNotebookDoc())
	}
	return raw
}

// parseNotebookDoc reads the versioned document. Malformed JSON returns an
// empty document; recoverable cells and unsupported versions return the
// readable cells plus an error so the view can warn and stay usable.
func parseNotebookDoc(raw string) (notebookDoc, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return emptyNotebookDoc(), nil
	}
	if len(raw) > notebookMaxMetaBytes {
		return emptyNotebookDoc(), fmt.Errorf("%w: document too large", errNotebookMalformed)
	}
	var doc notebookDoc
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return emptyNotebookDoc(), fmt.Errorf("%w: %v", errNotebookMalformed, err)
	}
	var problem error
	if doc.Version <= 0 || doc.Version > notebookFormatVersion {
		problem = fmt.Errorf("%w: %d", errNotebookVersion, doc.Version)
	}
	if problem == nil && len(doc.Cells) > notebookMaxCells {
		problem = fmt.Errorf("%w: cell count trimmed", errNotebookMalformed)
	}
	if problem == nil {
		for _, cell := range doc.Cells {
			if len(cell.Text) > notebookMaxCellBytes {
				problem = fmt.Errorf("%w: cell text trimmed", errNotebookMalformed)
				break
			}
		}
	}
	return normalizeNotebookDoc(doc), problem
}

// notebookDocFromMeta recovers a document from a block metadata map. A
// non-string value is damaged metadata and yields the safe empty document.
func notebookDocFromMeta(meta map[string]any) (notebookDoc, bool, error) {
	raw, ok := meta[NotebookCellsMetaKey]
	if !ok || raw == nil {
		return emptyNotebookDoc(), false, nil
	}
	text, ok := raw.(string)
	if !ok {
		return emptyNotebookDoc(), true, errNotebookMalformed
	}
	doc, err := parseNotebookDoc(text)
	return doc, false, err
}

func notebookCellIndex(doc notebookDoc, id string) int {
	for i := range doc.Cells {
		if doc.Cells[i].ID == id {
			return i
		}
	}
	return -1
}

// notebookAddCell appends one cell. An empty returned id means the notebook
// reached its cell limit.
func notebookAddCell(doc notebookDoc, kind string) (notebookDoc, string) {
	doc = normalizeNotebookDoc(doc)
	if len(doc.Cells) >= notebookMaxCells {
		return doc, ""
	}
	cell := notebookCell{ID: newNotebookCellID(), Kind: normalizeNotebookKind(kind)}
	doc.Cells = append(doc.Cells, cell)
	return doc, cell.ID
}

func notebookDeleteCell(doc notebookDoc, id string) (notebookDoc, bool) {
	doc = normalizeNotebookDoc(doc)
	index := notebookCellIndex(doc, id)
	if index < 0 {
		return doc, false
	}
	doc.Cells = append(doc.Cells[:index], doc.Cells[index+1:]...)
	return doc, true
}

// notebookMoveCell moves one cell by delta (negative is up), clamping to the
// document bounds.
func notebookMoveCell(doc notebookDoc, id string, delta int) (notebookDoc, bool) {
	doc = normalizeNotebookDoc(doc)
	index := notebookCellIndex(doc, id)
	if index < 0 || delta == 0 {
		return doc, false
	}
	target := index + delta
	if target < 0 || target >= len(doc.Cells) {
		return doc, false
	}
	cell := doc.Cells[index]
	out := make([]notebookCell, 0, len(doc.Cells))
	for i, current := range doc.Cells {
		if i == index {
			continue
		}
		if len(out) == target {
			out = append(out, cell)
		}
		out = append(out, current)
	}
	if len(out) == target {
		out = append(out, cell)
	}
	doc.Cells = out
	return doc, true
}

func notebookSetCellKind(doc notebookDoc, id, kind string) (notebookDoc, bool) {
	doc = normalizeNotebookDoc(doc)
	index := notebookCellIndex(doc, id)
	if index < 0 {
		return doc, false
	}
	normalized := normalizeNotebookKind(kind)
	if doc.Cells[index].Kind == normalized {
		return doc, false
	}
	doc.Cells[index].Kind = normalized
	return doc, true
}

func notebookSetCellText(doc notebookDoc, id, text string) (notebookDoc, bool) {
	doc = normalizeNotebookDoc(doc)
	index := notebookCellIndex(doc, id)
	if index < 0 {
		return doc, false
	}
	text, _ = boundNotebookCellText(text)
	if doc.Cells[index].Text == text {
		return doc, false
	}
	doc.Cells[index].Text = text
	return doc, true
}

// notebookBlockState keeps the document, per-cell signals and debounced
// writer across view rebuilds. Text edits only bump saveRev, so the cell list
// is not rebuilt (and the caret is not lost) on every keystroke.
type notebookBlockState struct {
	blockID string
	mu      sync.Mutex
	doc     notebookDoc
	damaged bool
	trimmed bool
	cells   map[string]*ui.Signal[string]

	listRev *ui.Signal[int]
	saveRev *ui.Signal[int]
	bridge  uiBridge
	draft   *metaDraft
}

type notebookBlockStateKey struct {
	app     *App
	blockID string
}

var notebookBlockStates sync.Map // notebookBlockStateKey -> *notebookBlockState

func (a *App) notebookState(blockID string) *notebookBlockState {
	key := notebookBlockStateKey{app: a, blockID: blockID}
	if value, ok := notebookBlockStates.Load(key); ok {
		return value.(*notebookBlockState)
	}
	state := &notebookBlockState{
		blockID: blockID,
		doc:     emptyNotebookDoc(),
		cells:   make(map[string]*ui.Signal[string]),
		listRev: ui.NewSignal(0),
		saveRev: ui.NewSignal(0),
	}
	state.draft = newMetaDraft(notebookSaveDelay, func(value string) error {
		return a.saveBlockMetaString(state.bridge.snapshot(), blockID, NotebookCellsMetaKey, value)
	}, func() {
		state.bridge.post(func() { state.saveRev.Set(state.saveRev.Peek() + 1) })
	})
	actual, _ := notebookBlockStates.LoadOrStore(key, state)
	return actual.(*notebookBlockState)
}

func (s *notebookBlockState) bumpList() {
	s.listRev.Set(s.listRev.Peek() + 1)
}

type notebookCellUpdate struct {
	signal *ui.Signal[string]
	text   string
}

// applyDoc replaces the document and returns signal updates to apply after
// releasing the lock; setting a signal inside the lock could re-enter here.
func (s *notebookBlockState) applyDoc(doc notebookDoc, damaged bool) []notebookCellUpdate {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.doc = doc
	s.damaged = damaged
	s.trimmed = false
	live := make(map[string]bool, len(doc.Cells))
	updates := make([]notebookCellUpdate, 0, len(doc.Cells))
	for _, cell := range doc.Cells {
		live[cell.ID] = true
		signal := s.cells[cell.ID]
		if signal == nil {
			signal = ui.NewSignal(cell.Text)
			s.cells[cell.ID] = signal
			continue
		}
		if signal.Peek() != cell.Text {
			updates = append(updates, notebookCellUpdate{signal: signal, text: cell.Text})
		}
	}
	for id := range s.cells {
		if !live[id] {
			delete(s.cells, id)
		}
	}
	return updates
}

// observe merges one block-meta snapshot. A dirty or saving draft wins over
// any incoming value; only a clean draft accepts a newer document.
func (s *notebookBlockState) observe(version int, raw string, damagedMetadata bool) {
	value, changed := s.draft.load(version, raw)
	if !changed {
		return
	}
	doc, err := parseNotebookDoc(value)
	updates := s.applyDoc(doc, damagedMetadata || err != nil)
	for _, update := range updates {
		if update.signal.Peek() != update.text {
			update.signal.Set(update.text)
		}
	}
	s.bumpList()
}

func (s *notebookBlockState) docSnapshot() notebookDoc {
	s.mu.Lock()
	defer s.mu.Unlock()
	doc := s.doc
	doc.Cells = append([]notebookCell(nil), s.doc.Cells...)
	return doc
}

func (s *notebookBlockState) cellSignal(id string) *ui.Signal[string] {
	s.mu.Lock()
	defer s.mu.Unlock()
	if signal := s.cells[id]; signal != nil {
		return signal
	}
	text := ""
	if index := notebookCellIndex(s.doc, id); index >= 0 {
		text = s.doc.Cells[index].Text
	}
	signal := ui.NewSignal(text)
	s.cells[id] = signal
	return signal
}

func (s *notebookBlockState) cellCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.doc.Cells)
}

func (s *notebookBlockState) atCellLimit() bool {
	return s.cellCount() >= notebookMaxCells
}

func (s *notebookBlockState) damagedFlag() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.damaged
}

func (s *notebookBlockState) trimmedFlag() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.trimmed
}

func (s *notebookBlockState) commitLocked() string {
	s.doc = normalizeNotebookDoc(s.doc)
	return marshalNotebookDoc(s.doc)
}

// snapshotJSON materializes the document for the debounced writer. It runs
// in the timer/flush path, not on every cell keystroke.
func (s *notebookBlockState) snapshotJSON() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.commitLocked()
}

func (s *notebookBlockState) setCellText(id, raw string) {
	text, trimmed := boundNotebookCellText(raw)
	signal := s.cellSignal(id)
	s.mu.Lock()
	index := notebookCellIndex(s.doc, id)
	if index < 0 {
		s.mu.Unlock()
		return
	}
	if trimmed {
		s.trimmed = true
	}
	if s.doc.Cells[index].Text == text {
		s.mu.Unlock()
		if trimmed && signal.Peek() != text {
			signal.Set(text)
		}
		if trimmed {
			s.draft.editDeferred(s.snapshotJSON)
		}
		return
	}
	s.doc.Cells[index].Text = text
	s.damaged = false
	s.mu.Unlock()
	if trimmed && signal.Peek() != text {
		signal.Set(text)
	}
	s.draft.editDeferred(s.snapshotJSON)
}

func (s *notebookBlockState) addCell(kind string) {
	s.mu.Lock()
	doc, id := notebookAddCell(s.doc, kind)
	if id == "" {
		s.mu.Unlock()
		return
	}
	s.doc = doc
	s.damaged = false
	s.mu.Unlock()
	s.draft.editDeferred(s.snapshotJSON)
	s.bumpList()
}

func (s *notebookBlockState) deleteCell(id string) {
	s.mu.Lock()
	doc, changed := notebookDeleteCell(s.doc, id)
	if !changed {
		s.mu.Unlock()
		return
	}
	s.doc = doc
	delete(s.cells, id)
	s.damaged = false
	s.mu.Unlock()
	s.draft.editDeferred(s.snapshotJSON)
	s.bumpList()
}

func (s *notebookBlockState) moveCell(id string, delta int) {
	s.mu.Lock()
	doc, changed := notebookMoveCell(s.doc, id, delta)
	if !changed {
		s.mu.Unlock()
		return
	}
	s.doc = doc
	s.damaged = false
	s.mu.Unlock()
	s.draft.editDeferred(s.snapshotJSON)
	s.bumpList()
}

func (s *notebookBlockState) setCellKind(id, kind string) {
	s.mu.Lock()
	doc, changed := notebookSetCellKind(s.doc, id, kind)
	if !changed {
		s.mu.Unlock()
		return
	}
	s.doc = doc
	s.damaged = false
	s.mu.Unlock()
	s.draft.editDeferred(s.snapshotJSON)
	s.bumpList()
}

func (s *notebookBlockState) flush() {
	s.draft.flush()
}

type notebookMetaWatch struct {
	Version int
	Raw     string
	Damaged bool
}

func notebookMetaWatchFor(block *wavesrv.Block) notebookMetaWatch {
	if block == nil {
		return notebookMetaWatch{}
	}
	watch := notebookMetaWatch{Version: block.Version}
	raw, ok := block.Meta[NotebookCellsMetaKey]
	if !ok || raw == nil {
		return watch
	}
	text, ok := raw.(string)
	if !ok {
		watch.Damaged = true
		return watch
	}
	watch.Raw = text
	return watch
}

// renderNotebookBlock is the Notebook ("notebook") block view. Main
// dispatches this for NotebookViewID.
func (a *App) renderNotebookBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if block == nil {
		return
	}
	state := a.notebookState(block.OID)
	state.bridge.bind(ui.Current(), snap)
	ui.Watch(func() notebookMetaWatch {
		return notebookMetaWatchFor(block)
	}, func(current, _ notebookMetaWatch) {
		state.observe(current.Version, current.Raw, current.Damaged)
	})

	title := a.blockTitleText(snap, block.OID)
	if strings.TrimSpace(title) == "" || title == NotebookViewID {
		title = a.t(i18n.BlockNotebook)
	}

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.NotebookSubtitle))
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Padding(theme.SpaceMD, theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			ui.Dynamic(func() {
				_ = state.saveRev.Get()
				_ = state.listRev.Get()
				_ = a.locale.Get()
				if state.damagedFlag() {
					a.blockNotice(a.t(i18n.NotebookDamaged), theme.ToneWarning)
				}
				if state.trimmedFlag() {
					a.blockNotice(a.t(i18n.NotebookTrimmed), theme.ToneWarning)
				}
				if state.atCellLimit() {
					a.blockNotice(a.tf(i18n.NotebookCellLimitFormat, notebookMaxCells), theme.ToneInfo)
				}
			})
			ui.Dynamic(func() {
				_ = state.listRev.Get()
				_ = a.locale.Get()
				a.renderNotebookToolbar(state)
			})
			ui.Dynamic(func() {
				_ = state.listRev.Get()
				_ = a.locale.Get()
				a.renderNotebookCells(state)
			})
		})
	})
}

func (a *App) renderNotebookToolbar(state *notebookBlockState) {
	atLimit := state.atCellLimit()
	ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
	).Children(func() {
		addMarkdown := widgets.PrimaryButton(a.t(i18n.NotebookAddMarkdown), func() {
			state.addCell(notebookKindMarkdown)
		})
		addMarkdown.Disabled(atLimit)
		addText := ui.Button(a.t(i18n.NotebookAddText)).
			Style(
				s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM),
				s.FontSize(theme.FontSM), s.Radius(theme.RadiusSM),
			).
			OnClick(func() { state.addCell(notebookKindText) })
		addText.Disabled(atLimit)
		ui.Text(a.tf(i18n.NotebookCellCountFormat, state.cellCount())).Style(
			s.FontSize(theme.FontXS), muted, s.SingleLine(true),
		)
		ui.Box().Style(s.Grow(1))
		a.renderMetaSaveStatus(func() metaSaveState {
			_ = state.saveRev.Get()
			return state.draft.state()
		}, state.draft.retry)
	})
}

func (a *App) renderNotebookCells(state *notebookBlockState) {
	doc := state.docSnapshot()
	if len(doc.Cells) == 0 {
		widgets.EmptyState(a.t(i18n.NotebookEmptyTitle), a.t(i18n.NotebookEmptyHint))
		return
	}
	ui.ScrollView().Style(
		s.Width(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	).Children(func() {
		ui.Column().Style(
			s.Width(s.Fill), s.Padding(0, theme.SpaceTiny), s.Gap(theme.SpaceSM),
			s.Align(s.Stretch),
		).Children(func() {
			for index, cell := range doc.Cells {
				a.renderNotebookCell(state, index, cell)
			}
		})
	})
}

func (a *App) renderNotebookCell(state *notebookBlockState, index int, cell notebookCell) {
	kindLabel := a.t(notebookKindKey(cell.Kind))
	placeholder := a.t(i18n.NotebookPlaceholderText)
	if normalizeNotebookKind(cell.Kind) == notebookKindMarkdown {
		placeholder = a.t(i18n.NotebookPlaceholderMarkdown)
	}
	signal := state.cellSignal(cell.ID)

	ui.Column().Style(
		s.Width(s.Fill), s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Gap(theme.SpaceXS), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Background(theme.PanelBg), s.Radius(theme.RadiusMD),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Text(a.tf(i18n.NotebookCellLabelFormat, index+1)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				muted, s.SingleLine(true),
			)
			kindButton := ui.ButtonBase().Style(
				s.Height(theme.ControlXS), s.Padding(0, theme.SpaceSM),
				s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.TextMuted),
				s.Cursor(s.CursorPointer),
			).Label(a.tf(i18n.NotebookCellFormatMenu, index+1)).Children(func() {
				ui.Text(kindLabel).Style(s.SingleLine(true))
				ui.Icon(widgets.Icons.ChevronDown).Style(
					s.Width(theme.IconXS), s.Height(theme.IconXS),
				)
			})
			kindButton = kindButton.PopoverMenu(func(m *ui.Menu) {
				widgets.StyleMenu(m)
				m.Item(a.t(i18n.NotebookKindMarkdown)).
					Checked(normalizeNotebookKind(cell.Kind) == notebookKindMarkdown).
					OnClick(func() { state.setCellKind(cell.ID, notebookKindMarkdown) })
				m.Item(a.t(i18n.NotebookKindText)).
					Checked(normalizeNotebookKind(cell.Kind) == notebookKindText).
					OnClick(func() { state.setCellKind(cell.ID, notebookKindText) })
			})
			ui.Box().Style(s.Grow(1))
			moveUp := widgets.CompactIconButton(widgets.Icons.ArrowUp, a.t(i18n.NotebookMoveUp), func() {
				state.moveCell(cell.ID, -1)
			})
			moveUp.Disabled(index == 0)
			moveDown := widgets.CompactIconButton(widgets.Icons.ArrowDown, a.t(i18n.NotebookMoveDown), func() {
				state.moveCell(cell.ID, 1)
			})
			moveDown.Disabled(index >= state.cellCount()-1)
			widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.NotebookDeleteCell), func() {
				state.deleteCell(cell.ID)
			})
		})
		ui.TextArea(signal).
			Placeholder(placeholder).
			MaxLength(notebookMaxCellBytes).
			Lines(2, 16).
			OnChange(func() { state.setCellText(cell.ID, signal.Peek()) }).
			Style(
				s.Width(s.Fill), s.MinWidth(s.Px(0)),
				s.Padding(theme.SpaceSM), s.FontSize(theme.FontSM),
				s.Radius(theme.RadiusSM), s.Background(s.Palette.Surface),
				s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			).
			Label(a.tf(i18n.NotebookCellEditorLabelFormat, index+1))
	})
}
