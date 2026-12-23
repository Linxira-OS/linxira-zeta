// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"strings"
	"testing"

	s "github.com/egoist/mygo/style"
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
// image node draws the ZETA lockup, not the placeholder blob.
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
	if zetaMark == nil {
		t.Fatal("zeta mark failed to parse")
	}
	if left := zetaMark.Unsupported(); len(left) != 0 {
		t.Fatalf("zeta mark uses unsupported SVG features: %v", left)
	}
}
