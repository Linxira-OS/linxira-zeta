// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package widgets

import (
	"math"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

func nearly(t *testing.T, what string, got, want float32) {
	t.Helper()
	if math.Abs(float64(got-want)) > 0.01 {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}

// tabMotionView builds two big tabs whose animations the view warms in its
// own scope, so they last the strip's rebuilds, and whose active tab
// follows the active signal through a Dynamic, which rebuilds only the
// strip.
func tabMotionView(anims **TabAnimations, work, other **TabAnimation, active *ui.Signal[string]) func() {
	return func() {
		if *anims == nil {
			*anims = NewTabAnimations()
		}
		*work = (*anims).Tab("work", TabBig)
		*other = (*anims).Tab("other", TabBig)
		ui.DynamicOn(func() string { return active.Get() }, func(activeID string) {
			ui.Row().Style(s.Direction(s.Horizontal)).Children(func() {
				for _, tab := range []struct{ id, label string }{{"work", "Work"}, {"other", "Other"}} {
					id, label := tab.id, tab.label
					TabFrom(TabSpec{
						Active:    activeID == id,
						Label:     label,
						Icon:      Icons.Terminal,
						Animation: (*anims).Tab(id, TabBig),
						OnClick:   func() { active.Set(id) },
					})
				}
			})
		})
	}
}

func TestTabAnimationHoverAndActiveTargets(t *testing.T) {
	var (
		anims       *TabAnimations
		work, other *TabAnimation
	)
	active := ui.NewSignal("work")
	tt := ui.NewTester(tabMotionView(&anims, &work, &other, active), 420, 160)
	defer tt.Close()

	if work == nil || other == nil {
		t.Fatal("tabs made no animation")
	}
	if work.bg.Target() != theme.TabActiveBg {
		t.Fatalf("active background target = %v, want the active fill", work.bg.Target())
	}
	if work.border.Target() != s.Palette.Accent {
		t.Fatalf("active border target = %v, want the accent", work.border.Target())
	}
	if other.bg.Target() != s.Transparent {
		t.Fatalf("inactive background target = %v, want transparent", other.bg.Target())
	}
	if other.border.Target() != s.Transparent {
		t.Fatalf("inactive border target = %v, want transparent", other.border.Target())
	}
	nearly(t, "idle close alpha", other.closeAlpha.Peek(), tabCloseIdleAlpha)
	nearly(t, "idle close scale", other.closeScale.Peek(), tabCloseIdleScale)
	nearly(t, "idle icon scale", other.iconScale.Peek(), tabIconIdleScale)

	if err := tt.Hover("Other"); err != nil {
		t.Fatalf("hover Other: %v", err)
	}
	if !other.hovered {
		t.Fatal("hovering the tab left it unhovered")
	}
	if other.bg.Target() != s.Palette.SurfaceHover {
		t.Fatalf("hover background target = %v, want the hover tint", other.bg.Target())
	}
	if other.border.Target() != theme.BorderSubtle {
		t.Fatalf("hover border target = %v, want the subtle border", other.border.Target())
	}
	tt.Advance(800 * time.Millisecond)
	nearly(t, "hover close alpha", other.closeAlpha.Peek(), tabCloseHoverAlpha)
	nearly(t, "hover close scale", other.closeScale.Peek(), tabCloseHoverScale)
	nearly(t, "hover icon scale", other.iconScale.Peek(), tabIconHoverScale)

	// Switching tabs animates the old selection out and the new one in,
	// and keeps each tab's animation across the strip's rebuild.
	if err := tt.Click("Other"); err != nil {
		t.Fatalf("click Other: %v", err)
	}
	if got := active.Peek(); got != "other" {
		t.Fatalf("active tab = %q, want other", got)
	}
	if anims.Tab("work", TabBig) != work || anims.Tab("other", TabBig) != other {
		t.Fatal("the strip's rebuild remade a tab's animation")
	}
	if work.bg.Target() != s.Transparent {
		t.Fatalf("old background target = %v, want transparent", work.bg.Target())
	}
	if other.bg.Target() != theme.TabActiveBg {
		t.Fatalf("new background target = %v, want the active fill", other.bg.Target())
	}
	if other.border.Target() != s.Palette.Accent {
		t.Fatalf("new border target = %v, want the accent", other.border.Target())
	}
	if other.bg.Peek() == other.bg.Target() {
		t.Fatal("the new selection jumped to its fill instead of mixing")
	}
	tt.Advance(800 * time.Millisecond)
	if got := other.bg.Peek(); got != theme.TabActiveBg {
		t.Fatalf("resting background = %v, want the active fill", got)
	}
	if got := other.border.Peek(); got != s.Palette.Accent {
		t.Fatalf("resting border = %v, want the accent", got)
	}
	if got := work.bg.Peek(); got != s.Transparent {
		t.Fatalf("the old tab's fill did not fade out: %v", got)
	}
	nearly(t, "active icon scale", other.iconScale.Peek(), tabIconActiveScale)

	// The tab tells its values their state from a watch's apply, not from
	// a view body: rebuilding the strip writes no signal where MyGo
	// reports one.
	if writes := tt.OwnedWrites(); len(writes) != 0 {
		t.Errorf("tab motion wrote signals in an owned scope: %v", writes)
	}
	if reads := tt.Untracked(); len(reads) != 0 {
		t.Errorf("tab motion read signals outside a binding: %v", reads)
	}
	if static := tt.StaticEffects(); len(static) != 0 {
		t.Errorf("tab motion made an effect reading no signal: %v", static)
	}
}

// Pane tabs move more lightly: the pill's fill animates, there is no
// border, and the icon and close icon still fade and scale.
func TestSmallTabAnimationUsesPaneMotion(t *testing.T) {
	var (
		anims *TabAnimations
		pane  *TabAnimation
	)
	tt := ui.NewTester(func() {
		if anims == nil {
			anims = NewTabAnimations()
		}
		pane = anims.Tab("pane", TabSmall)
		TabFrom(TabSpec{
			Active:    true,
			Label:     "Output",
			Variant:   TabSmall,
			Icon:      Icons.Terminal,
			Animation: pane,
			OnClose:   func() {},
		})
	}, 320, 120)
	defer tt.Close()

	if got := pane.bg.Target(); got != theme.SmallTabActiveBg {
		t.Fatalf("pane background target = %v, want the pane fill", got)
	}
	if got := pane.border.Target(); got != s.Transparent {
		t.Fatalf("pane border target = %v, want none", got)
	}
	if got := tabMotionRadius(TabSmall); got != theme.RadiusPill {
		t.Fatalf("pane radius = %v, want a pill", got)
	}
	tt.Advance(300 * time.Millisecond)
	if got := pane.bg.Peek(); got != theme.SmallTabActiveBg {
		t.Fatalf("pane fill = %v, want the pane fill", got)
	}
	nearly(t, "pane icon scale", pane.iconScale.Peek(), tabIconActiveScale)

	if err := tt.Hover("Output"); err != nil {
		t.Fatalf("hover pane tab: %v", err)
	}
	if !pane.hovered {
		t.Fatal("hovering the pane tab left it unhovered")
	}
	if got := pane.closeScale.Target(); got != tabCloseHoverScale {
		t.Fatalf("pane close scale target = %v, want %v", got, float32(tabCloseHoverScale))
	}
	tt.Advance(300 * time.Millisecond)
	nearly(t, "pane close scale", pane.closeScale.Peek(), tabCloseHoverScale)
	nearly(t, "pane close alpha", pane.closeAlpha.Peek(), tabCloseHoverAlpha)
}

func TestTabAnimationReduceMotionLandsAtOnce(t *testing.T) {
	var (
		anims       *TabAnimations
		work, other *TabAnimation
	)
	active := ui.NewSignal("work")
	tt := ui.NewTesterWith(tabMotionView(&anims, &work, &other, active), 420, 160,
		ui.TesterOptions{ReduceMotion: true})
	defer tt.Close()

	if err := tt.Hover("Other"); err != nil {
		t.Fatalf("hover Other: %v", err)
	}
	// Scales move, so they land at once; the fade moves nothing, so it
	// still runs (ui.Animation.NonMotion).
	nearly(t, "reduced-motion close scale", other.closeScale.Peek(), tabCloseHoverScale)
	nearly(t, "reduced-motion icon scale", other.iconScale.Peek(), tabIconHoverScale)
	if got, want := other.closeAlpha.Peek(), float32(tabCloseHoverAlpha); got >= want {
		t.Fatalf("reduced-motion close alpha jumped to %v, want a fade below %v", got, want)
	}
	tt.Advance(300 * time.Millisecond)
	nearly(t, "reduced-motion fade end", other.closeAlpha.Peek(), tabCloseHoverAlpha)

	if err := tt.Click("Other"); err != nil {
		t.Fatalf("click Other: %v", err)
	}
	nearly(t, "reduced-motion active icon", other.iconScale.Peek(), tabIconActiveScale)
	// A color still mixes under Reduce Motion: it moves nothing.
	if other.bg.Peek() == other.bg.Target() {
		t.Fatal("the selection color jumped instead of mixing")
	}
	tt.Advance(300 * time.Millisecond)
	if got := other.bg.Peek(); got != theme.TabActiveBg {
		t.Fatalf("reduced-motion selection = %v, want the active fill", got)
	}
	if got := other.border.Peek(); got != s.Palette.Accent {
		t.Fatalf("reduced-motion border = %v, want the accent", got)
	}
}

// Retain stops and forgets the animations of tabs that closed, and keeps
// each kept key's animation itself.
func TestTabAnimationsRetainKeepsKeys(t *testing.T) {
	var (
		anims                             *TabAnimations
		work, workAgain, closed, reopened *TabAnimation
	)
	tt := ui.NewTester(func() {
		if anims == nil {
			anims = NewTabAnimations()
		}
		work = anims.Tab("work", TabBig)
		work.SetActive(true)
		closed = anims.Tab("closed", TabSmall)
		anims.Retain([]string{"work"})
		workAgain = anims.Tab("work", TabBig)
		reopened = anims.Tab("closed", TabSmall)
	}, 220, 100)
	defer tt.Close()

	if workAgain != work {
		t.Fatal("Retain remade a kept tab's animation")
	}
	if reopened == closed {
		t.Fatal("Retain kept a closed tab's animation")
	}
	if got := work.bg.Target(); got != theme.TabActiveBg {
		t.Fatalf("kept background target = %v, want the active fill", got)
	}
	tt.Advance(300 * time.Millisecond)
	if got := work.bg.Peek(); got != theme.TabActiveBg {
		t.Fatalf("kept selection = %v, want the active fill", got)
	}
}

// An animation made by a part of the view made anew goes with it: the set
// tells it from a live one and makes one for the key, seeded with the
// state and values the last showed.
func TestTabAnimationsRemakeGoneAnimations(t *testing.T) {
	var (
		anims *TabAnimations
		seen  []*TabAnimation
	)
	step := ui.NewSignal(0)
	tt := ui.NewTester(func() {
		if anims == nil {
			anims = NewTabAnimations()
		}
		ui.DynamicOn(func() int { return step.Get() }, func(int) {
			tab := anims.Tab("work", TabBig)
			tab.SetActive(true)
			seen = append(seen, tab)
		})
	}, 220, 100)
	defer tt.Close()

	step.Set(1)
	tt.Frame()
	step.Set(2)
	tt.Frame()
	if len(seen) != 3 {
		t.Fatalf("three builds made %d animations", len(seen))
	}
	if seen[0] != seen[1] {
		t.Fatal("a live animation was remade")
	}
	if !seen[1].gone {
		t.Fatal("an animation outlived the component that made it")
	}
	if seen[2] == seen[1] {
		t.Fatal("the set kept a gone animation")
	}
	if seen[2].gone {
		t.Fatal("the remade animation is gone")
	}
	if !seen[2].active {
		t.Fatal("the remade animation lost the tab's active state")
	}
	if got := seen[2].bg.Target(); got != theme.TabActiveBg {
		t.Fatalf("remade background target = %v, want the active fill", got)
	}
}

// A remade animation starts where the last one showed, so a tab whose
// component went carries on rather than flashing back to nothing.
func TestTabAnimationSeedsFromItsPredecessor(t *testing.T) {
	var (
		first, next *TabAnimation
	)
	tt := ui.NewTester(func() {
		first = NewTabAnimation(TabBig)
		first.SetActive(true)
		next = newTabAnimation(TabBig, first)
	}, 220, 100)
	defer tt.Close()

	if !next.active {
		t.Fatal("the seeded animation lost the tab's active state")
	}
	if got, want := next.closeAlpha.Peek(), first.closeAlpha.Peek(); got != want {
		t.Fatalf("seeded close alpha = %v, want %v", got, want)
	}
	tt.Advance(300 * time.Millisecond)
	if got, want := next.bg.Peek(), first.bg.Peek(); got != want {
		t.Fatalf("seeded background = %v, want %v", got, want)
	}
}

// Animating a tab changes neither its handlers nor its hit targets: close,
// rename, the in-window menu and drag-and-drop still work.
func TestAnimatedTabKeepsInteractions(t *testing.T) {
	var (
		anims                   *TabAnimations
		clicks, closes, renames int
		dropped                 string
	)
	tt := ui.NewTester(func() {
		if anims == nil {
			anims = NewTabAnimations()
		}
		build := func(id, label string, active bool) {
			TabFrom(TabSpec{
				Active:     active,
				Label:      label,
				Icon:       Icons.Terminal,
				Animation:  anims.Tab(id, TabBig),
				CloseLabel: "Close",
				OnClick:    func() { clicks++ },
				OnClose:    func() { closes++ },
				OnRename:   func() { renames++ },
				DragValue:  id,
				OnDrop: func(v any, at ui.Point) {
					if src, ok := v.(string); ok {
						dropped = src
					}
				},
				Menu: func(m *ui.Menu) {
					m.Item("Rename tab").OnClick(func() { renames++ })
					m.Item("Close tab").OnClick(func() { closes++ })
				},
				MenuPopover: true,
			})
		}
		ui.Row().Style(s.Direction(s.Horizontal)).Children(func() {
			build("one", "One", true)
			build("two", "Two", false)
		})
	}, 460, 160)
	defer tt.Close()

	if err := tt.Click("Close One"); err != nil {
		t.Fatalf("close animated tab: %v", err)
	}
	if closes != 1 {
		t.Fatalf("close clicks = %d, want 1", closes)
	}
	if err := tt.Click("Two"); err != nil {
		t.Fatalf("open animated tab: %v", err)
	}
	if clicks != 1 {
		t.Fatalf("tab clicks = %d, want 1", clicks)
	}

	one, ok := tt.Find("One")
	if !ok {
		t.Fatal("animated tab not found")
	}
	tt.ClickCount(one.Center(), 1)
	tt.ClickCount(one.Center(), 2)
	if renames != 1 {
		t.Fatalf("double-click renames = %d, want 1", renames)
	}

	if err := tt.RightClick("Two"); err != nil {
		t.Fatalf("right-click animated tab: %v", err)
	}
	if !tt.HasText("Rename tab") || !tt.HasText("Close tab") {
		t.Fatalf("animated tab menu = %v", tt.Texts())
	}
	if err := tt.Click("Rename tab"); err != nil {
		t.Fatalf("choose rename: %v", err)
	}
	if renames != 2 {
		t.Fatalf("menu renames = %d, want 2", renames)
	}

	one, ok = tt.Find("One")
	two, ok2 := tt.Find("Two")
	if !ok || !ok2 {
		t.Fatalf("tabs missing: one=%v two=%v", ok, ok2)
	}
	tt.Drag(two.Center(), ui.Point{X: one.X + 2, Y: one.Y + one.H/2})
	tt.Frame()
	if dropped != "two" {
		t.Fatalf("dropped %q, want two", dropped)
	}
}

// An indicator made by a part of the view made anew goes with it, and
// Alive tells a view body to make a new one in the new view.
func TestTabIndicatorTellsWhenItsScopeWent(t *testing.T) {
	var (
		seen []*TabIndicator
		ind  *TabIndicator
	)
	step := ui.NewSignal(0)
	tt := ui.NewTester(func() {
		ui.DynamicOn(func() int { return step.Get() }, func(int) {
			ind = NewTabIndicator()
			seen = append(seen, ind)
		})
	}, 200, 100)
	defer tt.Close()

	if !ind.Alive() {
		t.Fatal("a new indicator is not alive")
	}
	step.Set(1)
	tt.Frame()
	if len(seen) != 2 {
		t.Fatalf("two builds made %d indicators", len(seen))
	}
	if seen[0].Alive() {
		t.Fatal("an indicator outlived the component that made it")
	}
	if !seen[1].Alive() {
		t.Fatal("the new indicator is gone")
	}
}
