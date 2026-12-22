// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"
	"sync"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

// notesBlockState is the per-block editor state that must survive a view
// rebuild: the bound text, size/damage flags and the debounced saver. The
// registry is keyed by App pointer so two windows (or tests) never share a
// draft for the same block id, following resourceManagerStates.
type notesBlockState struct {
	blockID string
	text    *ui.Signal[string]
	damaged *ui.Signal[bool]
	trimmed *ui.Signal[bool]
	rev     *ui.Signal[int]
	bridge  uiBridge
	draft   *metaDraft
}

type notesBlockStateKey struct {
	app     *App
	blockID string
}

var notesBlockStates sync.Map // notesBlockStateKey -> *notesBlockState

func (a *App) notesState(blockID string) *notesBlockState {
	key := notesBlockStateKey{app: a, blockID: blockID}
	if value, ok := notesBlockStates.Load(key); ok {
		return value.(*notesBlockState)
	}
	state := &notesBlockState{
		blockID: blockID,
		text:    ui.NewSignal(""),
		damaged: ui.NewSignal(false),
		trimmed: ui.NewSignal(false),
		rev:     ui.NewSignal(0),
	}
	state.draft = newMetaDraft(notesSaveDelay, func(value string) error {
		return a.saveBlockMetaString(state.bridge.snapshot(), blockID, NotesTextMetaKey, value)
	}, func() {
		state.bridge.post(func() { state.rev.Set(state.rev.Peek() + 1) })
	})
	actual, _ := notesBlockStates.LoadOrStore(key, state)
	return actual.(*notesBlockState)
}

func (s *notesBlockState) bump() {
	s.rev.Set(s.rev.Peek() + 1)
}

// observe merges one block-meta snapshot. Only an accepted remote value
// touches the editor signal; a dirty or saving draft keeps its local text.
func (s *notesBlockState) observe(version int, text string, damaged, trimmed bool) {
	value, changed := s.draft.load(version, text)
	uiChanged := false
	if changed && s.text.Peek() != value {
		s.text.Set(value)
		uiChanged = true
	}
	if s.damaged.Peek() != damaged {
		s.damaged.Set(damaged)
		uiChanged = true
	}
	if trimmed && !s.trimmed.Peek() {
		s.trimmed.Set(true)
		uiChanged = true
	}
	if changed && !trimmed && s.trimmed.Peek() {
		s.trimmed.Set(false)
		uiChanged = true
	}
	if uiChanged {
		s.bump()
	}
}

// edit applies one user change after bounding it to the persisted size. The
// editor signal is only rewritten when truncation changed the text.
func (s *notesBlockState) edit(raw string) {
	text, trimmed := boundNotesText(raw)
	s.draft.edit(text)
	if s.text.Peek() != text {
		s.text.Set(text)
	}
	if trimmed && !s.trimmed.Peek() {
		s.trimmed.Set(true)
	}
	if s.damaged.Peek() {
		s.damaged.Set(false)
	}
	s.bump()
}

func (s *notesBlockState) flush() {
	s.draft.flush()
}

type notesMetaWatch struct {
	Version int
	Text    string
	Damaged bool
	Trimmed bool
}

// notesMetaWatchFor reads the note body without assuming well-formed
// metadata: non-string values recover to an empty, visibly damaged note.
func notesMetaWatchFor(block *wavesrv.Block) notesMetaWatch {
	if block == nil {
		return notesMetaWatch{}
	}
	observation := notesMetaWatch{Version: block.Version}
	raw, ok := block.Meta[NotesTextMetaKey]
	if !ok || raw == nil {
		return observation
	}
	text, ok := raw.(string)
	if !ok {
		observation.Damaged = true
		return observation
	}
	observation.Text, observation.Trimmed = boundNotesText(text)
	return observation
}

// notesTextFromMeta recovers the note body from a metadata map. Anything but
// a string is treated as an empty, damaged note rather than a crash.
func notesTextFromMeta(meta map[string]any) (string, bool) {
	raw, ok := meta[NotesTextMetaKey]
	if !ok || raw == nil {
		return "", false
	}
	text, ok := raw.(string)
	if !ok {
		return "", true
	}
	bound, _ := boundNotesText(text)
	return bound, false
}

// renderNotesBlock is the Notes ("note") block view. Main dispatches this for
// NotesViewID.
func (a *App) renderNotesBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if block == nil {
		return
	}
	state := a.notesState(block.OID)
	state.bridge.bind(ui.Current(), snap)
	ui.Watch(func() notesMetaWatch {
		return notesMetaWatchFor(block)
	}, func(current, _ notesMetaWatch) {
		state.observe(current.Version, current.Text, current.Damaged, current.Trimmed)
	})

	title := a.blockTitleText(snap, block.OID)
	if strings.TrimSpace(title) == "" || title == NotesViewID {
		title = a.t(i18n.BlockNotes)
	}

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.NotesSubtitle))
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Padding(theme.SpaceMD, theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
			).Children(func() {
				a.renderMetaSaveStatus(func() metaSaveState {
					_ = state.rev.Get()
					return state.draft.state()
				}, state.draft.retry)
				ui.Box().Style(s.Grow(1))
				ui.Dynamic(func() {
					_ = a.locale.Get()
					text := state.text.Get()
					ui.Text(a.tf(i18n.NotesSizeFormat, len(text), notesMaxBytes)).Style(
						s.FontSize(theme.FontXS), muted, s.SingleLine(true),
					)
				})
			})
			ui.Dynamic(func() {
				_ = state.rev.Get()
				_ = a.locale.Get()
				if state.damaged.Get() {
					a.blockNotice(a.t(i18n.NotesDamaged), theme.ToneWarning)
				}
				if state.trimmed.Get() {
					a.blockNotice(a.t(i18n.NotesTrimmed), theme.ToneWarning)
				}
			})
			ui.TextArea(state.text).
				Placeholder(a.t(i18n.NotesPlaceholder)).
				MaxLength(notesMaxBytes).
				OnChange(func() { state.edit(state.text.Peek()) }).
				Style(
					s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)),
					s.Padding(theme.SpaceMD), s.FontSize(theme.FontSM),
					s.Radius(theme.RadiusMD), s.Background(s.Palette.Surface),
					s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
				).
				Label(a.t(i18n.NotesEditorLabel))
		})
	})
}
