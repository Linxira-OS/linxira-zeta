// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package widgets_test

import (
	"image"
	"image/color"
	"math"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// closeTabIndicator checks the marker's interpolation against want.
func closeTabIndicator(t *testing.T, ind *widgets.TabIndicator, what string, wantX, wantW float32) {
	t.Helper()
	x, w, _ := ind.Offset()
	if math.Abs(float64(x-wantX)) > 0.01 || math.Abs(float64(w-wantW)) > 0.01 {
		t.Fatalf("%s: marker at %.2f width %.2f, want %.2f width %.2f", what, x, w, wantX, wantW)
	}
}

// tabIndicatorView makes a strip of three tabs of 60, 80 and 100 DIPs in a
// window padded 24 DIPs on the left, its marker following the active
// signal through a DynamicOn, which rebuilds the strip alone.
func tabIndicatorView(active *ui.Signal[int], ind **widgets.TabIndicator) func() {
	return func() {
		if *ind == nil {
			*ind = widgets.NewTabIndicator(widgets.TabIndicatorOptions{
				Animation: ui.Animation{Duration: 100 * time.Millisecond, Ease: ui.Linear},
			})
		}
		ui.DynamicOn(func() int { return active.Get() }, func(idx int) {
			var tabs []ui.Element
			ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Padding(0, 24)).Children(func() {
				row := ui.Row().Style(s.Width(s.Fill), s.Height(40), s.Direction(s.Horizontal))
				row.Children(func() {
					for _, width := range []float32{60, 80, 100} {
						tabs = append(tabs, ui.Box().Style(s.Width(width), s.Height(40)))
					}
				})
				(*ind).Show(row, tabs, idx)
			})
		})
	}
}

// The marker measures the strip after each frame, so it follows the active
// tab's place without bounds handed in, slides between tabs on its
// animation, and retargets when the active tab changes on the way.
func TestTabIndicatorFollowsTheActiveTab(t *testing.T) {
	active := ui.NewSignal(0)
	var ind *widgets.TabIndicator
	tt := ui.NewTester(tabIndicatorView(active, &ind), 480, 100)
	defer tt.Close()

	// The strip is padded 24 DIPs from the window, and Offset is in the
	// strip's box: the first tab starts at 0, not 24.
	closeTabIndicator(t, ind, "first tab", 0, 60)
	tt.Advance(200 * time.Millisecond)
	if _, _, opacity := ind.Offset(); opacity != 1 {
		t.Fatalf("marker opacity = %v, want 1", opacity)
	}

	// Switching to the third tab heads the marker 140 DIPs on, its width
	// growing with the tab, without jumping.
	active.Set(2)
	tt.Frame()
	closeTabIndicator(t, ind, "after the switch", 0, 60)
	tt.Advance(34 * time.Millisecond)
	closeTabIndicator(t, ind, "halfway", 70, 80)
	tt.Advance(300 * time.Millisecond)
	closeTabIndicator(t, ind, "at the third tab", 140, 100)

	// Changing the target on the way retargets from where the marker is.
	active.Set(0)
	tt.Frame()
	tt.Advance(34 * time.Millisecond)
	closeTabIndicator(t, ind, "retargeted halfway", 70, 80)
	active.Set(1)
	tt.Frame()
	tt.Advance(300 * time.Millisecond)
	closeTabIndicator(t, ind, "at the retargeted tab", 60, 80)

	// No active tab fades the marker out and leaves it where it was.
	active.Set(-1)
	tt.Frame()
	tt.Advance(300 * time.Millisecond)
	if _, _, opacity := ind.Offset(); opacity != 0 {
		t.Fatalf("opacity without an active tab = %v, want 0", opacity)
	}
	closeTabIndicator(t, ind, "hidden marker", 60, 80)
}

// The marker is painted into the frame on the active tab's bottom edge, in
// the strip's own coordinates, and moves with the active tab.
func TestTabIndicatorPaintsUnderTheActiveTab(t *testing.T) {
	active := ui.NewSignal(0)
	var ind *widgets.TabIndicator
	tt := ui.NewTester(func() {
		if ind == nil {
			ind = widgets.NewTabIndicator(widgets.TabIndicatorOptions{
				Animation: ui.Animation{Duration: 100 * time.Millisecond, Ease: ui.Linear},
				Color:     s.RGB(255, 0, 0),
				Thickness: 4,
			})
		}
		ui.DynamicOn(func() int { return active.Get() }, func(idx int) {
			var tabs []ui.Element
			ui.Column().Style(s.Width(s.Fill), s.Height(s.Fill), s.Padding(0, 24)).Children(func() {
				row := ui.Row().Style(s.Width(s.Fill), s.Height(40), s.Direction(s.Horizontal))
				row.Children(func() {
					for _, width := range []float32{60, 80, 100} {
						tabs = append(tabs, ui.Box().Style(s.Width(width), s.Height(40)))
					}
				})
				(*ind).Show(row, tabs, idx)
			})
		})
	}, 480, 100)
	defer tt.Close()

	// The strip is 24 DIPs in, and the marker's last rows are under the
	// tabs' bottom: the first tab spans 24 to 84.
	const y = 37
	red := color.RGBA{R: 255, A: 255}
	marked := func(img *image.RGBA, x int) bool { return img.RGBAAt(x, y) == red }
	tt.Advance(300 * time.Millisecond)
	img := tt.Image()
	if !marked(img, 24+30) {
		t.Fatalf("no marker under the first tab: %v", img.RGBAAt(24+30, y))
	}
	if marked(img, 24+60+40+30) {
		t.Fatal("the marker shows under a tab that is not active")
	}

	// The third tab spans 164 to 264 from the window's left.
	active.Set(2)
	tt.Advance(300 * time.Millisecond)
	img = tt.Image()
	if marked(img, 24+30) {
		t.Fatal("the marker did not leave the first tab")
	}
	if !marked(img, 24+140+30) {
		t.Fatalf("no marker under the third tab: %v", img.RGBAAt(24+140+30, y))
	}
}

// Under Reduce Motion the marker lands under the active tab at once; its
// fade still runs, as a fade moves nothing.
func TestTabIndicatorReduceMotion(t *testing.T) {
	active := ui.NewSignal(0)
	var ind *widgets.TabIndicator
	tt := ui.NewTesterWith(tabIndicatorView(active, &ind), 480, 100,
		ui.TesterOptions{ReduceMotion: true})
	defer tt.Close()

	closeTabIndicator(t, ind, "first tab", 0, 60)
	tt.Advance(200 * time.Millisecond)
	if _, _, opacity := ind.Offset(); opacity != 1 {
		t.Fatalf("marker opacity = %v, want 1", opacity)
	}

	active.Set(2)
	tt.Frame()
	closeTabIndicator(t, ind, "landed at once", 140, 100)

	active.Set(-1)
	tt.Frame()
	if _, _, opacity := ind.Offset(); opacity <= 0 {
		t.Fatalf("opacity hiding = %v, want a fade above 0", opacity)
	}
	tt.Advance(300 * time.Millisecond)
	if _, _, opacity := ind.Offset(); opacity != 0 {
		t.Fatalf("opacity hidden = %v, want 0", opacity)
	}
	closeTabIndicator(t, ind, "after hiding", 140, 100)
}
