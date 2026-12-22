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
	// CanvasView is the block view id for the built-in Canvas document.
	CanvasView = "canvas"
	// CanvasMetaKey is the block metadata key holding the versioned scene.
	CanvasMetaKey = "canvas:state"
	// CanvasSchemaVersion is the only scene schema this host reads or writes.
	CanvasSchemaVersion = 1

	canvasMaxItems      = 48
	canvasMaxTextRunes  = 280
	canvasMaxStateBytes = 128 << 10

	canvasWidth      = 1600.0
	canvasHeight     = 1000.0
	canvasItemWidth  = 160.0
	canvasItemHeight = 100.0
	canvasMargin     = 12.0
	canvasGap        = 12.0
)

var (
	errCanvasInvalid  = errors.New("canvas data is invalid")
	errCanvasVersion  = errors.New("canvas data version is unsupported")
	errCanvasTooLarge = errors.New("canvas data is too large")
	errCanvasLimit    = errors.New("canvas limit reached")
	errCanvasMissing  = errors.New("canvas item not found")
)

const (
	canvasKindNote  = "note"
	canvasKindShape = "shape"
)

type canvasItem struct {
	ID   string  `json:"id"`
	Kind string  `json:"kind"`
	Text string  `json:"text"`
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
}

type canvasScene struct {
	Version int          `json:"version"`
	Items   []canvasItem `json:"items"`
}

func (sc canvasScene) clone() canvasScene {
	out := canvasScene{Version: sc.Version, Items: append([]canvasItem(nil), sc.Items...)}
	return out
}

// CanvasBlockTitle is the localized tab and page title for a Canvas block.
func CanvasBlockTitle(locale string) string {
	return i18n.T(i18n.Resolve(locale), i18n.BlockCanvas)
}

// CanvasBlockSubtitle is the localized one-line description.
func CanvasBlockSubtitle(locale string) string {
	loc := i18n.Resolve(locale)
	return i18n.T(loc, i18n.CanvasSubtitle) + " " + i18n.T(loc, i18n.CanvasHint)
}

// CanvasBlockMeta returns the metadata for a new Canvas block. The scene
// starts empty so the user chooses the first note or shape.
func CanvasBlockMeta(locale string) map[string]any {
	encoded, err := encodeCanvasScene(canvasScene{Version: CanvasSchemaVersion})
	if err != nil {
		encoded = `{"version":1,"items":[]}`
	}
	return map[string]any{
		"view":        CanvasView,
		CanvasMetaKey: encoded,
	}
}

// NewCanvasBlockMeta is CanvasBlockMeta in the window's current language.
func (a *App) NewCanvasBlockMeta() map[string]any {
	return CanvasBlockMeta(a.currentLocale())
}

func canvasNormalizeKind(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case canvasKindShape:
		return canvasKindShape
	default:
		return canvasKindNote
	}
}

func canvasItemKindLabel(locale, kind string) string {
	if canvasNormalizeKind(kind) == canvasKindShape {
		return i18n.T(i18n.Resolve(locale), i18n.CanvasKindShape)
	}
	return i18n.T(i18n.Resolve(locale), i18n.CanvasKindNote)
}

// canvasClampPosition keeps an item fully inside the finite scene.
func canvasClampPosition(x, y float64) (float64, float64) {
	maxX := canvasWidth - canvasItemWidth
	maxY := canvasHeight - canvasItemHeight
	if x != x || x < 0 {
		x = 0
	}
	if y != y || y < 0 {
		y = 0
	}
	if x > maxX {
		x = maxX
	}
	if y > maxY {
		y = maxY
	}
	return x, y
}

// canvasDraggedPosition is the pure drag/nudge helper: start plus delta,
// clamped so the item never leaves the finite canvas.
func canvasDraggedPosition(startX, startY, dx, dy float64) (float64, float64) {
	return canvasClampPosition(startX+dx, startY+dy)
}

func canvasFindItem(scene canvasScene, itemID string) int {
	for i, item := range scene.Items {
		if item.ID == itemID {
			return i
		}
	}
	return -1
}

func canvasNextID(used map[string]bool) string {
	for n := 1; ; n++ {
		id := fmt.Sprintf("item-%d", n)
		if !used[id] {
			used[id] = true
			return id
		}
	}
}

// normalizeCanvasScene bounds item count, ids, text, kinds and positions.
func normalizeCanvasScene(scene canvasScene) canvasScene {
	scene.Version = CanvasSchemaVersion
	if scene.Items == nil {
		scene.Items = []canvasItem{}
	}
	if len(scene.Items) > canvasMaxItems {
		scene.Items = scene.Items[:canvasMaxItems]
	}
	used := make(map[string]bool, canvasMaxItems)
	for i := range scene.Items {
		item := &scene.Items[i]
		item.ID = strings.TrimSpace(item.ID)
		if item.ID == "" || used[item.ID] {
			item.ID = canvasNextID(used)
		} else {
			used[item.ID] = true
		}
		item.Kind = canvasNormalizeKind(item.Kind)
		item.Text = clipViewRunes(item.Text, canvasMaxTextRunes)
		item.X, item.Y = canvasClampPosition(item.X, item.Y)
	}
	return scene
}

func decodeCanvasScene(raw string) (canvasScene, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return canvasScene{Version: CanvasSchemaVersion}, nil
	}
	if len(raw) > canvasMaxStateBytes {
		return canvasScene{Version: CanvasSchemaVersion}, errCanvasTooLarge
	}
	var scene canvasScene
	if err := json.Unmarshal([]byte(raw), &scene); err != nil {
		return canvasScene{Version: CanvasSchemaVersion}, errCanvasInvalid
	}
	if scene.Version != CanvasSchemaVersion {
		return canvasScene{Version: CanvasSchemaVersion}, errCanvasVersion
	}
	return normalizeCanvasScene(scene), nil
}

func encodeCanvasScene(scene canvasScene) (string, error) {
	if len(scene.Items) > canvasMaxItems {
		return "", errCanvasLimit
	}
	scene = normalizeCanvasScene(scene.clone())
	raw, err := json.Marshal(scene)
	if err != nil {
		return "", err
	}
	if len(raw) > canvasMaxStateBytes {
		return "", errCanvasTooLarge
	}
	return string(raw), nil
}

func canvasRawMeta(meta map[string]any) string {
	if meta == nil {
		return ""
	}
	switch value := meta[CanvasMetaKey].(type) {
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

func canvasRectsOverlap(ax, ay, aw, ah, bx, by, bw, bh float64) bool {
	return ax < bx+bw && bx < ax+aw && ay < by+bh && by < ay+ah
}

// canvasNextFreePosition finds the first grid cell that does not overlap an
// existing item, so a new note is visible immediately.
func canvasNextFreePosition(scene canvasScene) (float64, float64) {
	for row := 0; ; row++ {
		y := canvasMargin + float64(row)*(canvasItemHeight+canvasGap)
		if y+canvasItemHeight > canvasHeight {
			break
		}
		for col := 0; ; col++ {
			x := canvasMargin + float64(col)*(canvasItemWidth+canvasGap)
			if x+canvasItemWidth > canvasWidth {
				break
			}
			free := true
			for _, item := range scene.Items {
				if canvasRectsOverlap(x, y, canvasItemWidth, canvasItemHeight, item.X, item.Y, canvasItemWidth, canvasItemHeight) {
					free = false
					break
				}
			}
			if free {
				return x, y
			}
		}
	}
	return canvasClampPosition(canvasMargin, canvasMargin)
}

func canvasAddItem(scene canvasScene, kind, text string) (canvasScene, error) {
	scene = scene.clone()
	if len(scene.Items) >= canvasMaxItems {
		return scene, errCanvasLimit
	}
	used := make(map[string]bool, len(scene.Items)+1)
	for _, item := range scene.Items {
		used[item.ID] = true
	}
	x, y := canvasNextFreePosition(scene)
	scene.Items = append(scene.Items, canvasItem{
		ID:   canvasNextID(used),
		Kind: canvasNormalizeKind(kind),
		Text: clipViewRunes(text, canvasMaxTextRunes),
		X:    x,
		Y:    y,
	})
	return normalizeCanvasScene(scene), nil
}

func canvasEditItem(scene canvasScene, itemID, text string) (canvasScene, error) {
	scene = scene.clone()
	idx := canvasFindItem(scene, itemID)
	if idx < 0 {
		return scene, errCanvasMissing
	}
	scene.Items[idx].Text = clipViewRunes(text, canvasMaxTextRunes)
	return scene, nil
}

func canvasDeleteItem(scene canvasScene, itemID string) (canvasScene, error) {
	scene = scene.clone()
	idx := canvasFindItem(scene, itemID)
	if idx < 0 {
		return scene, errCanvasMissing
	}
	scene.Items = append(scene.Items[:idx], scene.Items[idx+1:]...)
	return scene, nil
}

func canvasMoveItem(scene canvasScene, itemID string, x, y float64) (canvasScene, error) {
	scene = scene.clone()
	idx := canvasFindItem(scene, itemID)
	if idx < 0 {
		return scene, errCanvasMissing
	}
	scene.Items[idx].X, scene.Items[idx].Y = canvasClampPosition(x, y)
	return scene, nil
}

// canvasFitScene arranges every item in a tidy grid inside the finite canvas.
func canvasFitScene(scene canvasScene) canvasScene {
	scene = scene.clone()
	x, y := canvasMargin, canvasMargin
	rowHeight := 0.0
	for i := range scene.Items {
		item := &scene.Items[i]
		if x+canvasItemWidth+canvasMargin > canvasWidth {
			x = canvasMargin
			y += rowHeight + canvasGap
			rowHeight = 0
		}
		if y+canvasItemHeight+canvasMargin > canvasHeight {
			item.X = canvasWidth - canvasItemWidth - canvasMargin
			item.Y = canvasHeight - canvasItemHeight - canvasMargin
			continue
		}
		item.X, item.Y = canvasClampPosition(x, y)
		x += canvasItemWidth + canvasGap
		if canvasItemHeight > rowHeight {
			rowHeight = canvasItemHeight
		}
	}
	return scene
}

type canvasEditorKind int

const (
	canvasEditNone canvasEditorKind = iota
	canvasEditText
	canvasEditReset
	canvasEditNewNote
	canvasEditNewShape
)

type canvasEditor struct {
	Kind   canvasEditorKind
	ItemID string
}

type canvasDragState struct {
	ItemID   string
	StartX   float64
	StartY   float64
	PointerX float32
	PointerY float32
	Moved    bool
}

type canvasViewState struct {
	scene     canvasScene
	rev       *ui.Signal[int]
	structure *ui.Signal[int]
	status    *ui.Signal[string]
	invalid   *ui.Signal[bool]
	editor    *ui.Signal[canvasEditor]
	draft     *ui.Signal[string]
	drag      canvasDragState

	loaded       bool
	localOnly    bool
	syncedRaw    string
	pendingRaw   string
	lastAck      canvasScene
	writeGen     int
	persistTimer *time.Timer
}

type canvasStateKey struct {
	app     *App
	blockID string
}

var canvasStates sync.Map // canvasStateKey -> *canvasViewState

func (a *App) canvasState(block *wavesrv.Block) *canvasViewState {
	key := canvasStateKey{app: a, blockID: block.OID}
	if value, ok := canvasStates.Load(key); ok {
		return value.(*canvasViewState)
	}
	st := &canvasViewState{
		scene:     canvasScene{Version: CanvasSchemaVersion},
		rev:       ui.NewSignal(0),
		structure: ui.NewSignal(0),
		status:    ui.NewSignal(""),
		invalid:   ui.NewSignal(false),
		editor:    ui.NewSignal(canvasEditor{}),
		draft:     ui.NewSignal(""),
	}
	st.lastAck = st.scene
	actual, _ := canvasStates.LoadOrStore(key, st)
	return actual.(*canvasViewState)
}

func (a *App) syncCanvasState(block *wavesrv.Block, st *canvasViewState) {
	raw := canvasRawMeta(block.Meta)
	if !st.loaded {
		st.loaded = true
		st.syncedRaw = raw
		a.applyCanvasRaw(st, raw)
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
	a.applyCanvasRaw(st, raw)
}

func (a *App) applyCanvasRaw(st *canvasViewState, raw string) {
	scene, err := decodeCanvasScene(raw)
	if err != nil {
		st.scene = canvasScene{Version: CanvasSchemaVersion}
		st.lastAck = st.scene
		st.invalid.Set(true)
		st.status.Set("")
		st.structure.Set(st.structure.Peek() + 1)
		st.rev.Set(st.rev.Peek() + 1)
		return
	}
	st.invalid.Set(false)
	st.scene = scene
	st.lastAck = scene.clone()
	st.structure.Set(st.structure.Peek() + 1)
	st.rev.Set(st.rev.Peek() + 1)
}

func bumpCanvas(st *canvasViewState) {
	st.rev.Set(st.rev.Peek() + 1)
}

// commitCanvasScene applies a scene change locally and schedules the save.
// immediate skips the keyboard-nudge debounce for add/delete/edit/fit/reset.
func (a *App) commitCanvasScene(blockID string, st *canvasViewState, next canvasScene, immediate bool) bool {
	if blockID == "" {
		return false
	}
	encoded, err := encodeCanvasScene(next)
	if err != nil {
		st.status.Set(a.t(i18n.CanvasLimitReached))
		return false
	}
	st.scene = normalizeCanvasScene(next.clone())
	st.invalid.Set(false)
	st.status.Set(a.t(i18n.CommonSaving))
	// Remember the exact JSON we intend to save before any snapshot can
	// arrive, so a stale snapshot cannot undo an unsaved nudge or drag.
	st.syncedRaw = encoded
	st.pendingRaw = encoded
	bumpCanvas(st)

	if a.Client == nil {
		st.localOnly = true
		st.lastAck = st.scene.clone()
		st.syncedRaw = encoded
		st.pendingRaw = ""
		st.status.Set("")
		return true
	}
	st.localOnly = false
	if immediate {
		if st.persistTimer != nil {
			st.persistTimer.Stop()
			st.persistTimer = nil
		}
		a.persistCanvasNow(blockID, st)
		return true
	}
	if st.persistTimer != nil {
		st.persistTimer.Stop()
	}
	st.persistTimer = time.AfterFunc(300*time.Millisecond, func() {
		a.post(func() {
			st.persistTimer = nil
			a.persistCanvasNow(blockID, st)
		})
	})
	return true
}

func (a *App) persistCanvasNow(blockID string, st *canvasViewState) {
	encoded, err := encodeCanvasScene(st.scene)
	if err != nil {
		st.status.Set(a.t(i18n.CanvasLimitReached))
		return
	}
	next := st.scene.clone()
	snap := a.currentSnapshot()
	st.pendingRaw = encoded
	st.writeGen++
	gen := st.writeGen
	a.persistCanvasScene(blockID, snap, st, next, encoded, gen)
}

func (a *App) persistCanvasScene(blockID string, snap *wavesrv.Snapshot, st *canvasViewState, next canvasScene, encoded string, gen int) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := a.setBlockMeta(ctx, snap, blockID, map[string]any{CanvasMetaKey: encoded})
		a.post(func() {
			if gen != st.writeGen {
				return
			}
			if err != nil {
				st.scene = st.lastAck.clone()
				st.pendingRaw = ""
				st.syncedRaw = ""
				st.status.Set(a.t(i18n.CanvasSaveFailed))
				st.structure.Set(st.structure.Peek() + 1)
				bumpCanvas(st)
				return
			}
			st.lastAck = next.clone()
			st.syncedRaw = encoded
			st.status.Set("")
			a.requestRefresh()
		})
	}()
}

func canvasItemDisplayText(a *App, st *canvasViewState, itemID string) string {
	idx := canvasFindItem(st.scene, itemID)
	if idx < 0 {
		return ""
	}
	text := strings.TrimSpace(st.scene.Items[idx].Text)
	if text == "" {
		return a.t(i18n.CanvasUntitled)
	}
	return text
}

func canvasItemLabel(a *App, st *canvasViewState, itemID string) string {
	idx := canvasFindItem(st.scene, itemID)
	if idx < 0 {
		return ""
	}
	item := st.scene.Items[idx]
	kind := canvasItemKindLabel(a.currentLocale(), item.Kind)
	return a.tf(i18n.CanvasItemLabelFormat, kind, canvasItemDisplayText(a, st, itemID), int(item.X), int(item.Y))
}

// blockReducedMotion combines the desktop preference with the shell setting
// used by the terminal. The document views keep direct manipulation but drop
// hover movement when motion is reduced.
func (a *App) blockReducedMotion() bool {
	return desktopReduceMotion() || a.configBool("window:reducedmotion")
}

// RenderCanvasBlock draws the built-in Canvas document for one block. Main's
// renderBlock dispatch calls it for view id "canvas".
func (a *App) RenderCanvasBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if a == nil || block == nil || block.OID == "" {
		return
	}
	st := a.canvasState(block)
	a.syncCanvasState(block, st)
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = CanvasBlockTitle(a.currentLocale())
	}
	reduceMotion := a.blockReducedMotion()

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, CanvasBlockSubtitle(a.currentLocale()))
		a.renderCanvasToolbar(block, st)
		ui.Text(func() string { return st.status.Get() }).Style(
			s.Width(s.Fill), s.Padding(0, theme.SpaceLG), s.Height(s.Px(18)),
			s.FontSize(theme.FontXS), muted, s.SingleLine(true),
		)
		ui.Dynamic(func() {
			_ = st.structure.Get()
			if st.invalid.Get() {
				a.renderCanvasError(block, st)
				return
			}
			if len(st.scene.Items) == 0 {
				ui.Column().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Align(s.Stretch), s.Background(s.Palette.Background),
				).Children(func() {
					widgets.EmptyState(a.t(i18n.CanvasEmptyTitle), a.t(i18n.CanvasEmptyBody))
				})
				return
			}
			a.renderCanvasScene(block, st, reduceMotion)
		})
	})
	a.renderCanvasDialog(block, st)
}

func (a *App) renderCanvasToolbar(block *wavesrv.Block, st *canvasViewState) {
	ui.Row().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Height(theme.ToolbarHeight),
		s.Padding(0, theme.SpaceLG), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Gap(theme.SpaceSM), s.Background(theme.ToolbarBg),
		s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
	).Children(func() {
		widgets.PrimaryButton(a.t(i18n.CanvasAddNote), func() {
			a.addCanvasItem(block, st, canvasKindNote)
		})
		widgets.PrimaryButton(a.t(i18n.CanvasAddShape), func() {
			a.addCanvasItem(block, st, canvasKindShape)
		})
		ui.ButtonBase().Role(ui.RoleButton).Label(a.t(i18n.CanvasFit)).
			OnClick(func() {
				a.commitCanvasScene(block.OID, st, canvasFitScene(st.scene), true)
			}).Children(func() {
			ui.Text(a.t(i18n.CanvasFit)).Style(s.FontSize(theme.FontXS), s.SingleLine(true))
		})
		ui.ButtonBase().Role(ui.RoleButton).Label(a.t(i18n.CanvasReset)).
			OnClick(func() {
				a.openCanvasEditor(st, canvasEditor{Kind: canvasEditReset}, "")
			}).Children(func() {
			ui.Text(a.t(i18n.CanvasReset)).Style(s.FontSize(theme.FontXS), s.SingleLine(true))
		})
		ui.Text(func() string {
			_ = st.rev.Get()
			return a.tf(i18n.CanvasItemCountFormat, len(st.scene.Items))
		}).Style(
			s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
			s.TextAlign(s.End), s.SingleLine(true), muted,
		)
	})
}

func (a *App) renderCanvasError(block *wavesrv.Block, st *canvasViewState) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Center),
		s.Justify(s.Center), s.Background(s.Palette.Background),
	).Role(ui.RoleStatus).Children(func() {
		ui.Text(a.t(i18n.CanvasErrorTitle)).Style(
			s.FontSize(theme.FontLG), s.FontWeight(s.Semibold),
			s.TextAlign(s.Center), s.Wrap(true),
		)
		ui.Text(a.t(i18n.CanvasErrorBody)).Style(
			s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center),
			s.Wrap(true), s.MaxWidth(s.Px(520)),
		)
		widgets.PrimaryButton(a.t(i18n.CanvasErrorReset), func() {
			a.commitCanvasScene(block.OID, st, canvasScene{Version: CanvasSchemaVersion}, true)
		})
	})
}

func (a *App) renderCanvasScene(block *wavesrv.Block, st *canvasViewState, reduceMotion bool) {
	ui.Box().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Overflow(s.ScrollBoth), s.Background(s.Palette.Background),
	).Role(ui.RoleScroll).Label(a.t(i18n.BlockCanvas)).Children(func() {
		ui.Box().Style(
			s.Width(s.Px(canvasWidth)), s.Height(s.Px(canvasHeight)),
			s.MinWidth(s.Px(canvasWidth)), s.MinHeight(s.Px(canvasHeight)),
			s.Position(s.Relative), s.Overflow(s.Clip),
			s.Background(theme.InsetBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			for i := range st.scene.Items {
				a.renderCanvasItem(block, st, st.scene.Items[i].ID, reduceMotion)
			}
		})
	})
}

func (a *App) canvasItemStyle(st *canvasViewState, itemID string, reduceMotion bool) s.Attr {
	base := s.Of(
		s.Position(s.Absolute),
		s.Width(s.Px(canvasItemWidth)), s.Height(s.Px(canvasItemHeight)),
		s.Left(func() float64 { _ = st.rev.Get(); return canvasItemX(st, itemID) }),
		s.Top(func() float64 { _ = st.rev.Get(); return canvasItemY(st, itemID) }),
		s.Padding(theme.SpaceSM), s.Gap(theme.SpaceXS), s.Direction(s.Vertical),
		s.Background(theme.CardBg), s.BorderWidth(theme.Hairline),
		s.Radius(theme.RadiusMD), s.Overflow(s.Clip),
		s.Shadow(theme.CardShadow),
	)
	if reduceMotion {
		return base
	}
	return s.Of(base, s.Hover(s.Translate(0, -2), s.Shadow(theme.OverlayShadow)))
}

func canvasItemX(st *canvasViewState, itemID string) float64 {
	if idx := canvasFindItem(st.scene, itemID); idx >= 0 {
		return st.scene.Items[idx].X
	}
	return 0
}

func canvasItemY(st *canvasViewState, itemID string) float64 {
	if idx := canvasFindItem(st.scene, itemID); idx >= 0 {
		return st.scene.Items[idx].Y
	}
	return 0
}

func canvasItemKindOf(st *canvasViewState, itemID string) string {
	if idx := canvasFindItem(st.scene, itemID); idx >= 0 {
		return st.scene.Items[idx].Kind
	}
	return canvasKindNote
}

func (a *App) renderCanvasItem(block *wavesrv.Block, st *canvasViewState, itemID string, reduceMotion bool) {
	kind := canvasItemKindOf(st, itemID)
	background := theme.BgWarning
	border := s.Palette.Border
	if kind == canvasKindShape {
		background = theme.CardBg
		border = s.Palette.Accent
	}
	itemStyle := a.canvasItemStyle(st, itemID, reduceMotion)
	itemStyle = s.Of(itemStyle, s.Background(background), s.BorderColor(border))
	actions := a.tf(i18n.CanvasItemActionsFormat, canvasItemDisplayText(a, st, itemID))
	ui.Column().Style(itemStyle).Children(func() {
		ui.Box().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Cursor(s.CursorGrab), s.Overflow(s.Clip),
		).Focusable().Role(ui.RoleGroup).
			Label(func() string {
				_ = st.rev.Get()
				_ = a.locale.Get()
				return canvasItemLabel(a, st, itemID)
			}).
			OnPointer(func(ev ui.PointerEvent) { a.handleCanvasPointer(block, st, itemID, ev) }).
			OnKey(func(ev ui.KeyEvent) bool { return a.handleCanvasKey(block, st, itemID, ev) }).
			Children(func() {
				ui.Text(func() string {
					_ = st.rev.Get()
					return canvasItemDisplayText(a, st, itemID)
				}).Style(
					s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
					s.Wrap(true), s.MaxHeight(s.Px(48)),
				)
			})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS),
		).Children(func() {
			ui.Text(canvasItemKindLabel(a.currentLocale(), kind)).Style(
				s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
			ui.Text(func() string {
				_ = st.rev.Get()
				return fmt.Sprintf("%d, %d", int(canvasItemX(st, itemID)), int(canvasItemY(st, itemID)))
			}).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			ui.Box().Style(s.Grow(1))
			widgets.MenuIconButton(widgets.Icons.More, actions, func(m *ui.Menu) {
				widgets.StyleMenu(m)
				m.Item(a.t(i18n.CanvasEditText)).Icon(widgets.MenuIconFor(widgets.Icons.Keyboard)).OnClick(func() {
					draft := ""
					if idx := canvasFindItem(st.scene, itemID); idx >= 0 {
						draft = st.scene.Items[idx].Text
					}
					a.openCanvasEditor(st, canvasEditor{Kind: canvasEditText, ItemID: itemID}, draft)
				})
				m.Separator()
				m.Item(a.t(i18n.CanvasDeleteItem)).Icon(widgets.MenuIconFor(widgets.Icons.Close)).Danger().OnClick(func() {
					next, err := canvasDeleteItem(st.scene, itemID)
					if err == nil {
						a.commitCanvasScene(block.OID, st, next, true)
					}
				})
			})
		})
	})
}

func (a *App) handleCanvasPointer(block *wavesrv.Block, st *canvasViewState, itemID string, ev ui.PointerEvent) {
	idx := canvasFindItem(st.scene, itemID)
	if idx < 0 {
		return
	}
	item := &st.scene.Items[idx]
	switch ev.Kind {
	case ui.PointerPress:
		if ev.Button != 0 {
			return
		}
		st.drag = canvasDragState{
			ItemID:   itemID,
			StartX:   item.X,
			StartY:   item.Y,
			PointerX: ev.Window.X,
			PointerY: ev.Window.Y,
		}
		st.status.Set("")
	case ui.PointerMove:
		if st.drag.ItemID != itemID || ev.Button != 0 {
			return
		}
		dx := float64(ev.Window.X - st.drag.PointerX)
		dy := float64(ev.Window.Y - st.drag.PointerY)
		x, y := canvasDraggedPosition(st.drag.StartX, st.drag.StartY, dx, dy)
		if x == item.X && y == item.Y {
			return
		}
		item.X, item.Y = x, y
		st.drag.Moved = true
		bumpCanvas(st)
	case ui.PointerRelease:
		if st.drag.ItemID != itemID {
			return
		}
		moved := st.drag.Moved
		st.drag = canvasDragState{}
		if moved {
			a.commitCanvasScene(block.OID, st, st.scene, true)
		}
	case ui.PointerCancel:
		if st.drag.ItemID == itemID {
			// The item already shows where the drag took it; save that and
			// drop the capture so later moves cannot follow a stale drag.
			moved := st.drag.Moved
			st.drag = canvasDragState{}
			if moved {
				a.commitCanvasScene(block.OID, st, st.scene, true)
			}
		}
	}
}

func (a *App) handleCanvasKey(block *wavesrv.Block, st *canvasViewState, itemID string, ev ui.KeyEvent) bool {
	if ev.Mods != 0 && ev.Mods != ui.Shift {
		return false
	}
	step := 8.0
	if ev.Mods == ui.Shift {
		step = 40
	}
	dx, dy := 0.0, 0.0
	switch ev.Key {
	case ui.KeyLeft:
		dx = -step
	case ui.KeyRight:
		dx = step
	case ui.KeyUp:
		dy = -step
	case ui.KeyDown:
		dy = step
	case ui.KeyDelete, ui.KeyBackspace:
		next, err := canvasDeleteItem(st.scene, itemID)
		if err != nil {
			return false
		}
		a.commitCanvasScene(block.OID, st, next, true)
		return true
	default:
		return false
	}
	idx := canvasFindItem(st.scene, itemID)
	if idx < 0 {
		return false
	}
	item := st.scene.Items[idx]
	x, y := canvasDraggedPosition(item.X, item.Y, dx, dy)
	next, err := canvasMoveItem(st.scene, itemID, x, y)
	if err != nil {
		return false
	}
	a.commitCanvasScene(block.OID, st, next, false)
	return true
}

func (a *App) addCanvasItem(block *wavesrv.Block, st *canvasViewState, kind string) {
	next, err := canvasAddItem(st.scene, kind, "")
	if err != nil {
		st.status.Set(a.t(i18n.CanvasLimitReached))
		return
	}
	if !a.commitCanvasScene(block.OID, st, next, true) {
		return
	}
	editorKind := canvasEditNewNote
	if canvasNormalizeKind(kind) == canvasKindShape {
		editorKind = canvasEditNewShape
	}
	a.openCanvasEditor(st, canvasEditor{Kind: editorKind}, "")
}

func (a *App) openCanvasEditor(st *canvasViewState, editor canvasEditor, draft string) {
	st.draft.Set(draft)
	st.editor.Set(editor)
}

func (a *App) commitCanvasEditor(block *wavesrv.Block, st *canvasViewState) bool {
	ed := st.editor.Peek()
	switch ed.Kind {
	case canvasEditReset:
		if a.commitCanvasScene(block.OID, st, canvasScene{Version: CanvasSchemaVersion}, true) {
			st.editor.Set(canvasEditor{})
			return true
		}
		return false
	case canvasEditText:
		draft := clipViewRunes(st.draft.Peek(), canvasMaxTextRunes)
		next, err := canvasEditItem(st.scene, ed.ItemID, draft)
		if err != nil {
			st.status.Set(a.t(i18n.CanvasLimitReached))
			return false
		}
		if !a.commitCanvasScene(block.OID, st, next, true) {
			return false
		}
		st.editor.Set(canvasEditor{})
		return true
	case canvasEditNewNote, canvasEditNewShape:
		draft := clipViewRunes(st.draft.Peek(), canvasMaxTextRunes)
		// The add already created the item; give it text when the user types.
		idx := len(st.scene.Items) - 1
		if idx >= 0 {
			next, err := canvasEditItem(st.scene, st.scene.Items[idx].ID, draft)
			if err == nil && draft != "" {
				a.commitCanvasScene(block.OID, st, next, true)
			}
		}
		st.editor.Set(canvasEditor{})
		return true
	default:
		return false
	}
}

func (a *App) renderCanvasDialog(block *wavesrv.Block, st *canvasViewState) {
	ui.DialogFor(st.editor, func(ed canvasEditor, panel ui.Element) {
		panel.Style(
			s.Width(s.Px(440)), s.Padding(theme.SpaceLG), s.Gap(theme.SpaceSM),
			s.Direction(s.Vertical), s.Align(s.Stretch),
			s.Background(s.Palette.Background), s.Radius(theme.RadiusLG),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Shadow(theme.OverlayShadow),
		)
		switch ed.Kind {
		case canvasEditReset:
			ui.Text(a.t(i18n.CanvasResetTitle)).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Wrap(true))
			ui.Text(a.t(i18n.CanvasResetBody)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Justify(s.End),
				s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.ButtonBase().Label(a.t(i18n.CommonCancel)).OnClick(func() {
					st.editor.Set(canvasEditor{})
				}).Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
				widgets.PrimaryButton(a.t(i18n.CanvasResetConfirm), func() {
					a.commitCanvasEditor(block, st)
				})
			})
		case canvasEditText, canvasEditNewNote, canvasEditNewShape:
			title := a.t(i18n.CanvasEditText)
			switch ed.Kind {
			case canvasEditNewNote:
				title = a.t(i18n.CanvasAddNote)
			case canvasEditNewShape:
				title = a.t(i18n.CanvasAddShape)
			}
			label := a.t(i18n.CanvasTextLabel)
			ui.Text(title).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Wrap(true))
			ui.TextInput(st.draft).MaxLength(canvasMaxTextRunes).
				OnSubmit(func() { a.commitCanvasEditor(block, st) }).
				OnTextKey(func(k ui.TextKey) bool {
					if k.Key == ui.KeyEscape && k.Mods == 0 {
						st.editor.Set(canvasEditor{})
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
					st.editor.Set(canvasEditor{})
				}).Children(func() { ui.Text(a.t(i18n.CommonCancel)) })
				widgets.PrimaryButton(a.t(i18n.CommonSave), func() {
					a.commitCanvasEditor(block, st)
				})
			})
		}
	})
}
