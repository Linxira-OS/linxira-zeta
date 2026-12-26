// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"strconv"
	"strings"
	"testing"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// TestComposerFrameIsVisible covers the start screen's nearly invisible input
// row: the composer column carries a surface, a border and padding instead of
// blending into the page.
func TestComposerFrameIsVisible(t *testing.T) {
	if composerFrameStyle("zeta.editor") == (s.Attr{}) {
		t.Fatal("composer frame style is empty")
	}
	if composerFrameStyle("zeta.editor.agent") == (s.Attr{}) {
		t.Fatal("shell composer role has no frame")
	}
	if composerFrameStyle("zeta.not-a-composer") != (s.Attr{}) {
		t.Fatal("composer frame applied to an unrelated role")
	}
	doc := tdoc(tnode("root", "col", nil,
		tnode("composer", "col", map[string]any{"role": "zeta.editor"},
			tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt"}),
		),
	))
	tt := renderTester(t, doc, RenderOptions{}, 520, 200)
	defer tt.Close()
	if _, ok := tt.Find("Prompt"); !ok {
		t.Fatalf("composer editor missing: %v", tt.Texts())
	}
}

// TestNonModalOverlayFloats covers the picker and working-directory panels:
// a non-modal overlay floats centred over the surface instead of rendering
// inline and landing at the window's bottom edge.
func TestNonModalOverlayFloats(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("before", "text", map[string]any{"text": "page body"}),
		tnode("sheet", "overlay", map[string]any{
			"role": "zeta.overlay.workdir", "head": "Working directory",
			"anchor": "center", "size": "md",
		},
			tnode("body", "text", map[string]any{"text": "Pick a directory"}),
		),
		tnode("after", "text", map[string]any{"text": "page footer"}),
	))
	tt := renderTester(t, doc, RenderOptions{}, 720, 420)
	defer tt.Close()
	panel, ok := tt.Find("Pick a directory")
	if !ok {
		t.Fatalf("overlay body not rendered: %v", tt.Texts())
	}
	if panel.Y+panel.H > 420.5 || panel.Y < 0 {
		t.Fatalf("overlay panel outside the surface: %+v", panel)
	}
	centre := panel.Y + panel.H/2
	if centre < 140 || centre > 280 {
		t.Fatalf("overlay parked at the surface edge: %+v (centre %v)", panel, centre)
	}
	body, _ := tt.Find("page body")
	if panel.Y < body.Y {
		t.Fatalf("overlay did not float over the page: overlay %+v, body %+v", panel, body)
	}
}

// TestBuiltinZetaImageIsWordmark covers the start screen branding: the builtin
// image node draws the ZETA lockup, not the placeholder blob, and it draws it
// still — the start surface keeps the wordmark and no decorative backdrop.
func TestBuiltinZetaImageIsWordmark(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("logo", "image", map[string]any{"builtin": "zeta", "alt": "Zeta", "w": 28}),
	))
	tt := renderTester(t, doc, RenderOptions{}, 640, 240)
	defer tt.Close()
	if !tt.HasText("ZETA") {
		t.Fatalf("builtin image did not draw a ZETA wordmark: %v", tt.Texts())
	}
	if strings.Contains(strings.Join(tt.Texts(), " "), "▧") {
		t.Fatalf("builtin image fell back to a placeholder: %v", tt.Texts())
	}
	if tt.Animating() {
		t.Fatal("the builtin lockup animates; the start surface keeps it still")
	}
	if zetaMark == nil {
		t.Fatal("zeta mark failed to parse")
	}
	if left := zetaMark.Unsupported(); len(left) != 0 {
		t.Fatalf("zeta mark uses unsupported SVG features: %v", left)
	}
}

// TestStartSurfaceBrandingHasNoAquarium guards the retired aquarium easter
// egg: the native start surface draws the ZETA lockup only, with no fish,
// tank or ambient backdrop behind it.
func TestStartSurfaceBrandingHasNoAquarium(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil,
			tnode("logo", "image", map[string]any{"builtin": "zeta", "alt": "Zeta", "w": 28}),
			tnode("title", "text", map[string]any{"text": "Open a terminal to start working."}),
		),
		tnode("dock", "col", nil,
			tnode("composer", "col", map[string]any{"role": "zeta.editor"},
				tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt"}),
			),
		),
	))
	tt := renderTester(t, doc, RenderOptions{Conversation: true}, 640, 480)
	defer tt.Close()
	joined := strings.Join(tt.Texts(), " ")
	for _, banned := range []string{"🐟", "🐠", "🐡", "🦈", "kelp", "aquarium"} {
		if strings.Contains(joined, banned) {
			t.Fatalf("start surface drew %q: %v", banned, tt.Texts())
		}
	}
	if tt.Animating() {
		t.Fatal("start surface runs a decorative animation")
	}
	if !tt.HasText("ZETA") {
		t.Fatalf("start surface dropped the ZETA wordmark: %v", tt.Texts())
	}
}

// regionSurfaceDoc builds the guest's real shape: a tall transcript in `main`,
// the composer in `dock`, and an optional `layer` holding the model picker or
// the working-directory dialog.
func regionSurfaceDoc(lines int, overlay *Node) *Document {
	main := tnode("main", "col", map[string]any{"gap": "sm"})
	for i := range lines {
		main.Children = append(main.Children, tnode("line-"+strconv.Itoa(i), "text", map[string]any{"text": "transcript line"}))
	}
	dock := tnode("dock", "col", nil,
		tnode("composer", "col", map[string]any{"role": "zeta.editor"},
			tnode("input", "editor", map[string]any{"text": "", "aria": "Prompt", "maxLines": 3}),
		),
	)
	children := []*Node{main, dock}
	if overlay != nil {
		children = append(children, tnode("layer", "col", nil, overlay))
	}
	return tdoc(tnode("root", "col", nil, children...))
}

// regionSurfaceView renders a region document the way the shell mounts one:
// in a column that owns the pane's height.
func regionSurfaceView(doc *Document) func() {
	return func() {
		ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
			Render(doc, RenderOptions{Conversation: true})
		})
	}
}

// TestRegionSurfaceKeepsTallTranscriptInside is the acceptance case for a long
// session: a transcript far taller than the pane must not stretch the surface,
// and the composer must stay visible at the bottom of the pane.
func TestRegionSurfaceKeepsTallTranscriptInside(t *testing.T) {
	const height = 420
	tt := ui.NewTester(regionSurfaceView(regionSurfaceDoc(80, nil)), 720, height)
	defer tt.Close()
	tt.Frame()
	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing from the surface: %v", tt.Texts())
	}
	if prompt.Y < 0 || prompt.Y+prompt.H > height+0.5 {
		t.Fatalf("composer outside the pane: %+v (bottom %v > %d)", prompt, prompt.Y+prompt.H, height)
	}
	// The transcript is taller than the pane, so it scrolls inside `main`
	// instead of growing the surface: its first row sits above the viewport.
	first, ok := tt.Find("transcript line")
	if !ok {
		t.Fatalf("transcript missing: %v", tt.Texts())
	}
	if first.Y >= 0 {
		t.Fatalf("transcript did not scroll inside main: first row at %v", first.Y)
	}
}

// TestRegionSurfaceCentresPickersAndWorkdirSheet keeps the model picker and
// the working-directory dialog off the window's bottom edge and inside the
// pane, whichever anchor the guest sends.
func TestRegionSurfaceCentresPickersAndWorkdirSheet(t *testing.T) {
	cases := []struct {
		name   string
		anchor any
		modal  bool
	}{
		{name: "workdir", anchor: "center"},
		{name: "workdir modal", anchor: "center", modal: true},
		{name: "model picker", anchor: nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			props := map[string]any{
				"role": "zeta.overlay.workdir", "head": "Working directory",
				"size": "md",
			}
			if tc.anchor != nil {
				props["anchor"] = tc.anchor
			}
			if tc.modal {
				props["modal"] = true
			}
			overlay := tnode("sheet", "overlay", props,
				tnode("body", "text", map[string]any{"text": "Pick a directory"}),
			)
			tt := ui.NewTester(regionSurfaceView(regionSurfaceDoc(80, overlay)), 720, 420)
			defer tt.Close()
			tt.Frame()
			panel, ok := tt.Find("Pick a directory")
			if !ok {
				t.Fatalf("layer child not rendered: %v", tt.Texts())
			}
			if panel.Y < 0 || panel.Y+panel.H > 420.5 {
				t.Fatalf("%s panel outside the pane: %+v", tc.name, panel)
			}
			centre := panel.Y + panel.H/2
			if centre < 150 || centre > 270 {
				t.Fatalf("%s panel parked at the edge: %+v (centre %v)", tc.name, panel, centre)
			}
			if _, ok := tt.Find("Prompt"); !ok {
				t.Fatalf("%s: composer disappeared under the layer: %v", tc.name, tt.Texts())
			}
		})
	}
}

// TestRegionSurfaceScrollStaysInsideMain proves the page's own scrolling does
// not move the shell: a wheel over the transcript scrolls `main`, and the
// pinned composer keeps its place.
func TestRegionSurfaceScrollStaysInsideMain(t *testing.T) {
	tt := ui.NewTester(regionSurfaceView(regionSurfaceDoc(80, nil)), 720, 420)
	defer tt.Close()
	tt.Frame()
	before, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", tt.Texts())
	}
	tt.Scroll(ui.Point{X: 200, Y: 150}, 0, -120)
	tt.Frame()
	after, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer gone after scrolling: %v", tt.Texts())
	}
	if after.Y != before.Y {
		t.Fatalf("scrolling the transcript moved the pinned composer: %v -> %v", before.Y, after.Y)
	}
	if after.Y+after.H > 420.5 {
		t.Fatalf("composer left the pane after scrolling: %+v", after)
	}
}

// TestSideRailResolvesItsCellWidth covers the rail's 36-column request: the
// guest marks the rail with `basis: 36` inside the side region, and the region
// must be 36 cells (288px at the renderer's 8px cell), not the 280px default
// that clipped the last column.
func TestSideRailResolvesItsCellWidth(t *testing.T) {
	if got := sideRailCells(tnode("side", "col", nil,
		tnode("rail", "col", map[string]any{"role": "zeta.sidebar.rail", "basis": 36}),
	)); got != 36 {
		t.Fatalf("sideRailCells = %d, want 36", got)
	}
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("main-text", "text", map[string]any{"text": "transcript"})),
		tnode("side", "col", nil,
			tnode("rail", "col", map[string]any{"role": "zeta.sidebar.rail", "basis": 36},
				tnode("rail-text", "text", map[string]any{"text": "RAIL-36"}),
			),
		),
	))
	tt := renderTester(t, doc, RenderOptions{}, 900, 200)
	defer tt.Close()
	rail, ok := tt.Find("RAIL-36")
	if !ok {
		t.Fatalf("rail text missing: %v", tt.Texts())
	}
	// The surface pads 8px, the rail is 36 cells plus its 1px edge border,
	// and the content starts one border pixel in: 900 - 8 - (288+1) + 1 = 604.
	// The old 280px default started the rail at 613 and clipped its last column.
	if rail.X < 600 || rail.X >= 610 {
		t.Fatalf("rail starts at %v, want the 36-cell position 604", rail.X)
	}
	// A real 9×18 cell resolves the same request to 324px, proving the rail
	// no longer assumes the old 8px cell: 900 - 8 - (324+1) + 1 = 568.
	wide := renderTester(t, doc, RenderOptions{Cell: CellSize{W: 9, H: 18}}, 900, 200)
	defer wide.Close()
	rail9, ok := wide.Find("RAIL-36")
	if !ok {
		t.Fatalf("9x18 rail text missing: %v", wide.Texts())
	}
	if rail9.X < 565 || rail9.X >= 571 {
		t.Fatalf("rail starts at %v with a 9px cell, want 568", rail9.X)
	}
}

// TestSideRailClampsToThePane covers the missing max-width clamp: a wide
// rail request on a narrow pane leaves the transcript room and the rail's
// text stays inside the window instead of being clipped.
func TestSideRailClampsToThePane(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("main-text", "text", map[string]any{"text": "transcript"})),
		tnode("side", "col", nil,
			tnode("rail", "col", map[string]any{"role": "zeta.sidebar.rail", "basis": 36},
				tnode("rail-text", "text", map[string]any{"text": "RAIL-36"}),
			),
		),
	))
	tt := renderTester(t, doc, RenderOptions{}, 400, 200)
	defer tt.Close()
	rail, ok := tt.Find("RAIL-36")
	if !ok {
		t.Fatalf("rail text missing: %v", tt.Texts())
	}
	if rail.X < 200 {
		t.Fatalf("rail starts at %v on a 400px pane, the 42%% clamp did not apply", rail.X)
	}
	if rail.X+rail.W > 400 {
		t.Fatalf("rail text ends at %v, clipped by the pane", rail.X+rail.W)
	}
}

// TestSidebarDividerUsesOneCell covers the hosted rail's one-cell divider:
// with `basis: 1` inside the side region it must take a single cell, not a
// full-width basis that pushes the body out of the rail.
func TestSidebarDividerUsesOneCell(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("main", "col", nil, tnode("main-text", "text", map[string]any{"text": "transcript"})),
		tnode("side", "col", nil,
			tnode("rail", "row", map[string]any{"role": "zeta.sidebar.rail", "basis": 36},
				tnode("divider", "col", map[string]any{"role": "zeta.sidebar.divider", "basis": 1}),
				tnode("body", "col", map[string]any{"grow": 1},
					tnode("rail-text", "text", map[string]any{"text": "RAIL-36"}),
				),
			),
		),
	))
	tt := renderTester(t, doc, RenderOptions{Cell: CellSize{W: 9, H: 18}}, 900, 200)
	defer tt.Close()
	rail, ok := tt.Find("RAIL-36")
	if !ok {
		t.Fatalf("rail text missing: %v", tt.Texts())
	}
	// Region content starts at 568; the divider takes one 9px cell, so the
	// body text starts at 577.
	if rail.X < 575 || rail.X >= 581 {
		t.Fatalf("rail body starts at %v, want 577 after a one-cell divider", rail.X)
	}
	// The divider paints a border-coloured column over its whole height
	// instead of staying transparent.
	img := tt.Image()
	x := int(rail.X) - 4
	y0 := int(rail.Y) + 1
	y1 := int(rail.Y+rail.H) - 2
	divider := img.RGBAAt(x, y0)
	if bottom := img.RGBAAt(x, y1); bottom != divider {
		t.Fatalf("divider column is not uniform: %v vs %v", divider, bottom)
	}
	if body := img.RGBAAt(int(rail.X+rail.W)+20, y0); body == divider {
		t.Fatalf("divider column is indistinguishable from the rail body: %v", divider)
	}
}
