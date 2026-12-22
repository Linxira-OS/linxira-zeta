// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func canvasTestScene() canvasScene {
	return canvasScene{Version: CanvasSchemaVersion, Items: []canvasItem{
		{ID: "item-1", Kind: canvasKindNote, Text: "Hello", X: 100, Y: 100},
		{ID: "item-2", Kind: canvasKindShape, Text: "Box", X: 400, Y: 200},
	}}
}

func TestCanvasStateRoundTripAndMeta(t *testing.T) {
	scene := canvasTestScene()
	raw, err := encodeCanvasScene(scene)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	var stored map[string]any
	if err := json.Unmarshal([]byte(raw), &stored); err != nil {
		t.Fatalf("stored JSON: %v", err)
	}
	if stored["version"] != float64(CanvasSchemaVersion) {
		t.Fatalf("version = %v", stored["version"])
	}
	decoded, err := decodeCanvasScene(raw)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !reflect.DeepEqual(decoded, normalizeCanvasScene(scene)) {
		t.Fatalf("round trip changed scene:\n got %+v\nwant %+v", decoded, scene)
	}

	meta := CanvasBlockMeta("en")
	if meta["view"] != CanvasView {
		t.Fatalf("view = %v", meta["view"])
	}
	empty, err := decodeCanvasScene(meta[CanvasMetaKey].(string))
	if err != nil {
		t.Fatalf("starter scene: %v", err)
	}
	if len(empty.Items) != 0 {
		t.Fatalf("new canvas should start empty: %+v", empty)
	}
	if CanvasBlockTitle("zh-CN") != "画布" || CanvasBlockTitle("fr") != "Canvas" {
		t.Fatal("localized title mismatch")
	}
}

func TestCanvasMalformedRecoveryAndLimits(t *testing.T) {
	for _, raw := range []string{"{", `{"version":2,"items":[]}`, `{"version":1,"items":`, `{"version":1,"items":[]} trailing`} {
		if _, err := decodeCanvasScene(raw); err == nil {
			t.Errorf("decode(%q) accepted malformed data", raw)
		}
	}
	if _, err := decodeCanvasScene(strings.Repeat("x", canvasMaxStateBytes+1)); err == nil {
		t.Fatal("oversized scene was accepted")
	}

	// Unknown kinds become notes; ids are unique; positions are clamped.
	scene, err := decodeCanvasScene(`{"version":1,"items":[{"id":"","kind":"script","text":"one","x":-500,"y":99999},{"id":"x","kind":"shape","text":"two","x":99999,"y":-20},{"id":"x","kind":"note","text":"three","x":10,"y":10}]}`)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, item := range scene.Items {
		if item.ID == "" || seen[item.ID] {
			t.Fatalf("item id %q missing or duplicated", item.ID)
		}
		seen[item.ID] = true
		if item.X < 0 || item.X > canvasWidth-canvasItemWidth || item.Y < 0 || item.Y > canvasHeight-canvasItemHeight {
			t.Fatalf("position outside bounds: %+v", item)
		}
		if item.Kind != canvasKindNote && item.Kind != canvasKindShape {
			t.Fatalf("unknown kind survived: %q", item.Kind)
		}
	}
	if scene.Items[0].Kind != canvasKindNote || scene.Items[1].Kind != canvasKindShape {
		t.Fatalf("kinds = %q, %q", scene.Items[0].Kind, scene.Items[1].Kind)
	}

	// Item count is capped.
	var items []canvasItem
	for i := range canvasMaxItems + 5 {
		items = append(items, canvasItem{ID: "item-" + string(rune('a'+i)), Kind: canvasKindNote, Text: "x", X: float64(i), Y: float64(i)})
	}
	raw, _ := json.Marshal(canvasScene{Version: CanvasSchemaVersion, Items: items})
	bounded, err := decodeCanvasScene(string(raw))
	if err != nil {
		t.Fatal(err)
	}
	if len(bounded.Items) != canvasMaxItems {
		t.Fatalf("items = %d, want %d", len(bounded.Items), canvasMaxItems)
	}
}

func TestCanvasClampDragAndFit(t *testing.T) {
	cases := []struct {
		startX, startY, dx, dy float64
		wantX, wantY           float64
	}{
		{100, 100, 0, 0, 100, 100},
		{100, 100, -500, -500, 0, 0},
		{100, 100, 5000, 5000, canvasWidth - canvasItemWidth, canvasHeight - canvasItemHeight},
		{100, 100, 12, -20, 112, 80},
	}
	for _, tc := range cases {
		gotX, gotY := canvasDraggedPosition(tc.startX, tc.startY, tc.dx, tc.dy)
		if gotX != tc.wantX || gotY != tc.wantY {
			t.Errorf("drag(%v,%v + %v,%v) = %v,%v want %v,%v",
				tc.startX, tc.startY, tc.dx, tc.dy, gotX, gotY, tc.wantX, tc.wantY)
		}
	}

	// A move keeps the scene otherwise unchanged. Out-of-bounds moves clamp.
	moved, err := canvasMoveItem(canvasTestScene(), "item-1", -999, 5000)
	if err != nil {
		t.Fatal(err)
	}
	if moved.Items[0].X != 0 || moved.Items[0].Y != canvasHeight-canvasItemHeight {
		t.Fatalf("move clamp = %v,%v", moved.Items[0].X, moved.Items[0].Y)
	}
	if moved.Items[1].X != 400 || moved.Items[1].Y != 200 {
		t.Fatal("move changed another item")
	}

	// Fit arranges every item inside the canvas without losing any.
	overlapping := canvasScene{Version: CanvasSchemaVersion}
	for i := range canvasMaxItems {
		overlapping.Items = append(overlapping.Items, canvasItem{
			ID: "item-" + string(rune('a'+i)), Kind: canvasKindNote,
			Text: "x", X: 1500, Y: 900,
		})
	}
	fitted := canvasFitScene(overlapping)
	if len(fitted.Items) != canvasMaxItems {
		t.Fatalf("fit dropped items: %d", len(fitted.Items))
	}
	positions := map[[2]float64]bool{}
	for _, item := range fitted.Items {
		if item.X < 0 || item.X > canvasWidth-canvasItemWidth || item.Y < 0 || item.Y > canvasHeight-canvasItemHeight {
			t.Fatalf("fit left item outside: %+v", item)
		}
		key := [2]float64{item.X, item.Y}
		if positions[key] {
			t.Fatalf("fit put two items at %v", key)
		}
		positions[key] = true
	}
}

func TestCanvasAddDeleteAndText(t *testing.T) {
	scene, err := canvasAddItem(canvasScene{Version: CanvasSchemaVersion}, canvasKindNote, "")
	if err != nil || len(scene.Items) != 1 {
		t.Fatalf("add note = %+v, %v", scene, err)
	}
	if scene.Items[0].Kind != canvasKindNote || scene.Items[0].ID == "" {
		t.Fatalf("added item = %+v", scene.Items[0])
	}
	// New items do not overlap an existing one.
	second, err := canvasAddItem(scene, canvasKindShape, "")
	if err != nil {
		t.Fatal(err)
	}
	a, b := second.Items[0], second.Items[1]
	if canvasRectsOverlap(a.X, a.Y, canvasItemWidth, canvasItemHeight, b.X, b.Y, canvasItemWidth, canvasItemHeight) {
		t.Fatalf("new items overlap: %+v %+v", a, b)
	}
	edited, err := canvasEditItem(second, b.ID, strings.Repeat("图", canvasMaxTextRunes+20))
	if err != nil {
		t.Fatal(err)
	}
	if got := len([]rune(edited.Items[1].Text)); got != canvasMaxTextRunes {
		t.Fatalf("clamped text runes = %d", got)
	}
	deleted, err := canvasDeleteItem(edited, b.ID)
	if err != nil || len(deleted.Items) != 1 || deleted.Items[0].ID != a.ID {
		t.Fatalf("delete = %+v, %v", deleted, err)
	}
	if _, err := canvasDeleteItem(deleted, "missing"); err == nil {
		t.Fatal("delete of missing item was accepted")
	}

	full := canvasScene{Version: CanvasSchemaVersion}
	for range canvasMaxItems {
		full.Items = append(full.Items, canvasItem{ID: "item", Kind: canvasKindNote})
	}
	full = normalizeCanvasScene(full)
	if _, err := canvasAddItem(full, canvasKindNote, ""); err != errCanvasLimit {
		t.Fatalf("item limit err = %v", err)
	}
	if _, err := encodeCanvasScene(full); err != nil {
		t.Fatalf("bounded full scene should encode: %v", err)
	}
	full.Items = append(full.Items, canvasItem{ID: "extra", Kind: canvasKindNote})
	if _, err := encodeCanvasScene(full); err != errCanvasLimit {
		t.Fatalf("encode over-limit items err = %v", err)
	}
}

func TestCanvasReducedMotionPreference(t *testing.T) {
	app := NewApp(nil)
	t.Cleanup(func() { app.Close() })
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	if app.blockReducedMotion() {
		t.Fatal("reduced motion should default off")
	}
	app.applyFullConfig(map[string]any{"app:language": "en", "window:reducedmotion": true}, "1.0.0", "")
	if !app.blockReducedMotion() {
		t.Fatal("window:reducedmotion was not honored")
	}
}

func canvasTestApp(t *testing.T, meta map[string]any) (*App, *wavesrv.Snapshot, *wavesrv.Block) {
	t.Helper()
	app := NewApp(nil)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	snap := testSnapshot(CanvasView, meta)
	block := snap.Blocks["block-1"]
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	t.Cleanup(func() { app.Close() })
	return app, snap, block
}

func canvasTestMeta(t *testing.T, scene canvasScene) map[string]any {
	t.Helper()
	raw, err := encodeCanvasScene(scene)
	if err != nil {
		t.Fatal(err)
	}
	meta := CanvasBlockMeta("en")
	meta[CanvasMetaKey] = raw
	return meta
}

func TestCanvasRenderKeyboardNudgeAndDelete(t *testing.T) {
	app, snap, block := canvasTestApp(t, canvasTestMeta(t, canvasTestScene()))
	tt := ui.NewTester(func() { app.RenderCanvasBlock(snap, block) }, 1200, 900)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{
		"Canvas", "Freeform notes and shapes saved in this block",
		"Hello", "Box", "Note", "Shape", "Items: 2",
		"Item actions for Hello", "Add note", "Add shape", "Fit to canvas", "Reset canvas",
	} {
		if !tt.HasText(want) {
			t.Errorf("Canvas render missing %q; texts=%v", want, tt.Texts())
		}
	}
	label := canvasItemLabel(app, app.canvasState(block), "item-1")
	if !tt.HasText(label) {
		t.Fatalf("item label %q missing; texts=%v", label, tt.Texts())
	}
	if err := tt.Focus(label); err != nil {
		t.Fatalf("focus item: %v", err)
	}
	tt.Key(0, ui.KeyRight)
	tt.Frame()
	st := app.canvasState(block)
	if got := canvasItemX(st, "item-1"); got != 108 {
		t.Fatalf("nudge right X = %v, want 108", got)
	}
	tt.Key(ui.Shift, ui.KeyDown)
	tt.Frame()
	if got := canvasItemY(st, "item-1"); got != 140 {
		t.Fatalf("shift nudge down Y = %v, want 140", got)
	}
	// Clamping through repeated large nudges never leaves the canvas.
	for range 40 {
		tt.Key(ui.Shift, ui.KeyRight)
	}
	tt.Frame()
	if got := canvasItemX(st, "item-1"); got != canvasWidth-canvasItemWidth {
		t.Fatalf("clamped X = %v", got)
	}
	tt.Key(0, ui.KeyDelete)
	tt.Frame()
	if canvasFindItem(st.scene, "item-1") >= 0 {
		t.Fatal("Delete did not remove the focused item")
	}
	if !tt.HasText("Box") || !tt.HasText("Items: 1") {
		t.Fatalf("delete broke the rest of the scene: %v", tt.Texts())
	}
}

func TestCanvasPointerDragMovesAndClamps(t *testing.T) {
	app, snap, block := canvasTestApp(t, canvasTestMeta(t, canvasTestScene()))
	tt := ui.NewTester(func() { app.RenderCanvasBlock(snap, block) }, 1400, 1000)
	t.Cleanup(tt.Close)
	tt.Frame()
	st := app.canvasState(block)
	label := canvasItemLabel(app, st, "item-1")
	rect, ok := tt.Find(label)
	if !ok {
		t.Fatalf("drag handle %q missing", label)
	}
	from := ui.Point{X: rect.X + rect.W/2, Y: rect.Y + rect.H/2}
	tt.Drag(from, ui.Point{X: from.X + 50, Y: from.Y + 30})
	tt.Frame()
	if got := canvasItemX(st, "item-1"); got != 150 {
		t.Fatalf("drag X = %v, want 150", got)
	}
	if got := canvasItemY(st, "item-1"); got != 130 {
		t.Fatalf("drag Y = %v, want 130", got)
	}
	// A drag far past the edge clamps at the finite canvas bounds.
	rect, ok = tt.Find(canvasItemLabel(app, st, "item-1"))
	if !ok {
		t.Fatal("drag handle missing after move")
	}
	from = ui.Point{X: rect.X + rect.W/2, Y: rect.Y + rect.H/2}
	endX := from.X + float32(canvasWidth)
	endY := from.Y + float32(canvasHeight)
	if endX > 1390 || endY > 990 {
		endX, endY = 1390, 990
	}
	tt.Drag(from, ui.Point{X: endX, Y: endY})
	tt.Frame()
	if got := canvasItemX(st, "item-1"); got > canvasWidth-canvasItemWidth {
		t.Fatalf("drag X past canvas = %v", got)
	}
	if got := canvasItemY(st, "item-1"); got > canvasHeight-canvasItemHeight {
		t.Fatalf("drag Y past canvas = %v", got)
	}
}

func TestCanvasRenderEmptyAndMalformedKeepOriginal(t *testing.T) {
	emptyMeta := canvasTestMeta(t, canvasScene{Version: CanvasSchemaVersion})
	app, snap, block := canvasTestApp(t, emptyMeta)
	tt := ui.NewTester(func() { app.RenderCanvasBlock(snap, block) }, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	if !tt.HasText("Canvas is empty") || !tt.HasText("Add note") {
		t.Fatalf("empty state missing: %v", tt.Texts())
	}

	bad := `{"version":1,"items":[`
	app2, snap2, block2 := canvasTestApp(t, map[string]any{"view": CanvasView, CanvasMetaKey: bad})
	tt2 := ui.NewTester(func() { app2.RenderCanvasBlock(snap2, block2) }, 1200, 800)
	t.Cleanup(tt2.Close)
	tt2.Frame()
	if !tt2.HasText("Canvas data could not be read") {
		t.Fatalf("malformed error state missing: %v", tt2.Texts())
	}
	if block2.Meta[CanvasMetaKey] != bad {
		t.Fatal("malformed original was overwritten before the user edited")
	}
	if err := tt2.Click("Discard and reset"); err != nil {
		t.Fatalf("reset canvas: %v", err)
	}
	tt2.Frame()
	if !tt2.HasText("Canvas is empty") {
		t.Fatalf("reset did not produce an empty canvas: %v", tt2.Texts())
	}
	if block2.Meta[CanvasMetaKey] != bad {
		t.Fatal("local reset without a backend must not claim a save")
	}
}

func TestCanvasRenderChinese(t *testing.T) {
	app, snap, block := canvasTestApp(t, canvasTestMeta(t, canvasTestScene()))
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "1.0.0", "")
	tt := ui.NewTester(func() { app.RenderCanvasBlock(snap, block) }, 1200, 800)
	t.Cleanup(tt.Close)
	tt.Frame()
	for _, want := range []string{"画布", "添加便签", "添加形状", "适应画布", "重置画布", "便签", "图形", "项目：2"} {
		if !tt.HasText(want) {
			t.Errorf("Chinese Canvas missing %q; texts=%v", want, tt.Texts())
		}
	}
}
