// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	// NotesViewID is the block view id for the Markdown notes editor. The
	// plural "notes" stays a generic placeholder used by older tests and
	// unknown blocks, so it is deliberately not claimed here.
	NotesViewID = "note"
	// NotesTextMetaKey stores the note body in block metadata.
	NotesTextMetaKey = "notes:text"

	// NotebookViewID is the block view id for the ordered cell notebook.
	NotebookViewID = "notebook"
	// NotebookCellsMetaKey stores the versioned notebook JSON in block metadata.
	NotebookCellsMetaKey = "notebook:cells"

	notesMaxBytes        = 256 * 1024
	notesSaveDelay       = 600 * time.Millisecond
	notebookMaxCells     = 200
	notebookMaxCellBytes = 64 * 1024
	notebookMaxMetaBytes = 512 * 1024
	notebookSaveDelay    = 500 * time.Millisecond
	metaSaveTimeout      = 8 * time.Second
)

// metaSaveStatus is the explicit persistence state a Notes/Notebook block
// shows: clean, waiting on the debounce, in flight, or failed.
type metaSaveStatus string

const (
	metaSaveSaved   metaSaveStatus = "saved"
	metaSavePending metaSaveStatus = "pending"
	metaSaveSaving  metaSaveStatus = "saving"
	metaSaveError   metaSaveStatus = "error"
)

type metaSaveState struct {
	Status metaSaveStatus
	Err    string
}

// metaDraft coalesces rapid edits into one debounced block-meta write. It is
// safe for use from the UI thread, timer callbacks and tests. The newest local
// text always wins while a write is pending or in flight; stale metadata
// versions never replace it. A version newer than the last observed one is
// accepted only once the local draft is clean.
type metaDraft struct {
	mu       sync.Mutex
	debounce time.Duration
	timer    *time.Timer
	gen      uint64

	loaded    bool
	value     string
	persisted string
	version   int
	editSeq   uint64
	pending   func() string

	dirty        bool
	saving       bool
	awaitingEcho bool
	errMsg       string

	save   func(string) error
	notify func()
}

func newMetaDraft(debounce time.Duration, save func(string) error, notify func()) *metaDraft {
	if debounce <= 0 {
		debounce = time.Millisecond
	}
	return &metaDraft{debounce: debounce, save: save, notify: notify}
}

// uiBridge marshals per-block signal updates onto the UI thread and captures
// the view's snapshot for off-thread saves. A debounce timer firing after a
// rebuild (or in a Tester) then never writes a signal or reads App.Snapshot
// from the wrong goroutine.
type uiBridge struct {
	ctx  atomic.Pointer[ui.Context]
	snap atomic.Pointer[wavesrv.Snapshot]
}

func (b *uiBridge) bind(ctx *ui.Context, snap *wavesrv.Snapshot) {
	if ctx != nil {
		b.ctx.Store(ctx)
	}
	if snap != nil {
		b.snap.Store(snap)
	}
}

func (b *uiBridge) snapshot() *wavesrv.Snapshot {
	return b.snap.Load()
}

func (b *uiBridge) post(fn func()) {
	ctx := b.ctx.Load()
	if ctx == nil {
		// Headless tests have no UI thread; the draft state stays
		// authoritative and there is nothing to repaint. Writing a MyGo
		// signal from a timer goroutine would race the reactive graph.
		return
	}
	ctx.Post(fn)
}

func (d *metaDraft) changed() {
	if d != nil && d.notify != nil {
		d.notify()
	}
}

func (d *metaDraft) stopTimerLocked() {
	d.gen++
	if d.timer != nil {
		d.timer.Stop()
		d.timer = nil
	}
}

func (d *metaDraft) scheduleLocked() {
	d.gen++
	gen := d.gen
	if d.timer != nil {
		d.timer.Stop()
	}
	d.timer = time.AfterFunc(d.debounce, func() { d.runScheduled(gen) })
}

// load merges a block-meta observation. It reports the authoritative local
// value and whether it changed. Initial data and newer clean snapshots are
// accepted; dirty or in-flight drafts keep their local value.
func (d *metaDraft) load(version int, raw string) (string, bool) {
	d.mu.Lock()
	if !d.loaded {
		d.loaded = true
		d.value = raw
		d.persisted = raw
		d.version = version
		d.dirty = false
		d.mu.Unlock()
		return raw, true
	}
	if version > 0 && d.version > 0 && version < d.version {
		value := d.value
		d.mu.Unlock()
		return value, false
	}
	if version > d.version {
		d.version = version
	}
	if d.dirty || d.saving {
		value := d.value
		d.mu.Unlock()
		return value, false
	}
	if d.awaitingEcho {
		if raw == d.value {
			d.awaitingEcho = false
			d.persisted = raw
		}
		value := d.value
		d.mu.Unlock()
		return value, false
	}
	if raw != d.value {
		d.value = raw
		d.persisted = raw
		d.mu.Unlock()
		return raw, true
	}
	d.persisted = raw
	value := d.value
	d.mu.Unlock()
	return value, false
}

func (d *metaDraft) edit(value string) {
	d.mu.Lock()
	if value == d.value {
		d.mu.Unlock()
		return
	}
	d.editSeq++
	d.pending = nil
	d.value = value
	d.dirty = value != d.persisted
	d.awaitingEcho = false
	d.errMsg = ""
	if d.dirty {
		d.scheduleLocked()
	} else {
		d.stopTimerLocked()
	}
	d.mu.Unlock()
	d.changed()
}

// editDeferred marks a draft dirty without materializing its value. The
// snapshot function runs once, in the debounce timer or flush caller, so a
// large notebook is not serialized on every keystroke.
func (d *metaDraft) editDeferred(snapshot func() string) {
	if snapshot == nil {
		return
	}
	d.mu.Lock()
	d.editSeq++
	d.pending = snapshot
	d.dirty = true
	d.awaitingEcho = false
	d.errMsg = ""
	d.scheduleLocked()
	d.mu.Unlock()
	d.changed()
}

func (d *metaDraft) runScheduled(gen uint64) {
	d.mu.Lock()
	if gen != d.gen || !d.dirty || d.saving {
		d.mu.Unlock()
		return
	}
	d.timer = nil
	d.mu.Unlock()
	d.saveNow()
}

// flush writes the latest draft now. The debounce timer is cancelled first so
// a timed write cannot race the explicit one.
func (d *metaDraft) flush() {
	d.mu.Lock()
	d.stopTimerLocked()
	d.mu.Unlock()
	d.saveNow()
}

func (d *metaDraft) retry() {
	d.mu.Lock()
	d.errMsg = ""
	d.mu.Unlock()
	d.changed()
	go d.flush()
}

func (d *metaDraft) saveNow() {
	d.mu.Lock()
	if !d.dirty || d.saving || d.save == nil {
		d.mu.Unlock()
		return
	}
	d.saving = true
	d.errMsg = ""
	pending := d.pending
	seq := d.editSeq
	value := d.value
	d.mu.Unlock()
	d.changed()

	if pending != nil {
		value = pending()
	}

	d.mu.Lock()
	if d.editSeq != seq {
		// An edit landed while the snapshot was materialized. Discard this
		// stale value; the edit's own debounce write will send the new one.
		d.saving = false
		d.dirty = true
		d.mu.Unlock()
		d.changed()
		return
	}
	d.pending = nil
	d.value = value
	d.dirty = false
	if value == d.persisted {
		d.saving = false
		d.errMsg = ""
		d.mu.Unlock()
		d.changed()
		return
	}
	d.mu.Unlock()

	err := d.save(value)

	d.mu.Lock()
	d.saving = false
	if err != nil {
		d.dirty = true
		d.errMsg = err.Error()
	} else {
		d.persisted = value
		d.dirty = d.editSeq != seq
		d.awaitingEcho = true
		d.errMsg = ""
		if d.dirty {
			d.scheduleLocked()
		}
	}
	d.mu.Unlock()
	d.changed()
}

func (d *metaDraft) state() metaSaveState {
	d.mu.Lock()
	defer d.mu.Unlock()
	state := metaSaveState{Status: metaSaveSaved}
	switch {
	case d.saving:
		state.Status = metaSaveSaving
	case d.errMsg != "":
		state.Status = metaSaveError
		state.Err = d.errMsg
	case d.dirty:
		state.Status = metaSavePending
	}
	return state
}

func (d *metaDraft) current() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.value
}

func (d *metaDraft) isDirty() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.dirty || d.saving
}

// saveBlockMetaString writes one string metadata key through the same
// App.setBlockMeta path cwd and terminal state already use. Callers pass the
// snapshot captured by their view; reading App.Snapshot in a timer goroutine
// would race the UI thread.
func (a *App) saveBlockMetaString(snap *wavesrv.Snapshot, blockID, key, value string) error {
	if a == nil || blockID == "" {
		return errTermRPCUnavailable
	}
	if a.isClosed() {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), metaSaveTimeout)
	defer cancel()
	return a.setBlockMeta(ctx, snap, blockID, map[string]any{key: value})
}

// truncateUTF8 cuts text to at most limit bytes without splitting a rune.
func truncateUTF8(text string, limit int) string {
	if limit <= 0 {
		return ""
	}
	if len(text) <= limit {
		return text
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut]
}

// boundNotesText keeps a note within the persisted size limit. The bool
// reports that content was trimmed, so the view can say so explicitly.
func boundNotesText(text string) (string, bool) {
	text = strings.ToValidUTF8(text, "")
	if len(text) <= notesMaxBytes {
		return text, false
	}
	return truncateUTF8(text, notesMaxBytes), true
}

// NotesBlockMeta returns the metadata for a new Notes block. Main's
// blockMetaForView can return this map unchanged.
func NotesBlockMeta() map[string]any {
	return map[string]any{
		"view":           NotesViewID,
		NotesTextMetaKey: "",
	}
}

// NotebookBlockMeta returns the metadata for a new Notebook block with an
// explicit empty, versioned document.
func NotebookBlockMeta() map[string]any {
	return map[string]any{
		"view":               NotebookViewID,
		NotebookCellsMetaKey: marshalNotebookDoc(notebookDoc{}),
	}
}

// renderMetaSaveStatus draws the explicit save state and, on failure, the
// error detail plus Retry. read tracks the state signal in the caller.
func (a *App) renderMetaSaveStatus(read func() metaSaveState, retry func()) {
	if read == nil {
		return
	}
	ui.Dynamic(func() {
		_ = a.locale.Get()
		state := read()
		label := a.t(i18n.SaveStatusSaved)
		switch state.Status {
		case metaSavePending:
			label = a.t(i18n.SaveStatusPending)
		case metaSaveSaving:
			label = a.t(i18n.SaveStatusSaving)
		case metaSaveError:
			label = a.t(i18n.SaveStatusError)
		}
		tone := saveBadgeTone(state.Status)
		ui.Row().Style(
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			s.MinWidth(s.Px(0)),
		).Children(func() {
			widgets.StatusBadge(label, tone)
			if state.Status == metaSaveError && state.Err != "" {
				ui.Text(a.tf(i18n.SaveErrorFormat, state.Err)).Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Danger),
					s.SingleLine(true), s.MaxWidth(320),
				)
				if retry != nil {
					ui.Button(a.t(i18n.CommonRetry)).OnClick(retry)
				}
			}
		})
	})
}

// blockNotice is the inline warning strip shared by the document views.
func (a *App) blockNotice(text string, tone theme.Tone) ui.Element {
	return ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.Padding(theme.SpaceSM, theme.SpaceMD),
		s.Background(theme.ToneSoftBg(tone)), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.ToneBorder(tone)), s.Radius(theme.RadiusSM),
	).Children(func() {
		ui.Icon(widgets.Icons.Warning).Style(
			s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(theme.ToneText(tone)),
		)
		ui.Text(text).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
			s.TextColor(theme.ToneText(tone)), s.Wrap(true),
		)
	})
}

// saveBadgeTone maps a persistence status to its semantic badge tone.
func saveBadgeTone(status metaSaveStatus) theme.Tone {
	switch status {
	case metaSavePending:
		return theme.ToneWarning
	case metaSaveSaving:
		return theme.TonePending
	case metaSaveError:
		return theme.ToneError
	default:
		return theme.ToneSuccess
	}
}
