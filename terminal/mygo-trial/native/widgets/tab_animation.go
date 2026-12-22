// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package widgets

import (
	"slices"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// Tab motion composes MyGo's animation primitives, not a painter of its
// own: springs move and scale things, curves fade what changes no place,
// and AnimatedColor mixes the backgrounds and borders. Under Reduce Motion
// every spring and curve lands at once; AnimatedColor still mixes, as a
// color moving nothing is no motion (ui.AnimatedColor).
var (
	tabBigMotion   = ui.Snappy
	tabSmallMotion = ui.Animation{Duration: 140 * time.Millisecond, Ease: ui.EaseOut}
	tabBigColor    = ui.Animation{Duration: 180 * time.Millisecond, Ease: ui.EaseOut, Oklab: true}
	tabSmallColor  = ui.Animation{Duration: 140 * time.Millisecond, Ease: ui.EaseOut, Oklab: true}
	tabCloseFade   = ui.Animation{Duration: 120 * time.Millisecond, Ease: ui.EaseOut, NonMotion: true}
)

// The close icon's and the leading icon's resting and target values. The
// close icon fades and shrinks without changing the close button's box, so
// its hit target stays the control's full size.
const (
	tabCloseIdleAlpha   = 0.5
	tabCloseHoverAlpha  = 1
	tabCloseActiveAlpha = 0.8
	tabCloseIdleScale   = 0.9
	tabCloseHoverScale  = 1
	tabCloseActiveScale = 0.95
	tabIconIdleScale    = 1
	tabIconHoverScale   = 1.03
	tabIconActiveScale  = 1.06
)

// Row styles for animated tabs: the same layout as the plain tab styles,
// with no background or border of their own. TabAnimation paints those, so
// the layout and the hit targets never change as the motion runs.
var (
	bigTabMotionRowStyle = s.Of(
		s.Height(theme.BigTabHeight), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusMD), s.NoShrink(true), s.Padding(0, theme.SpaceXS),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.TextColor(s.Palette.Text)),
	)
	bigTabMotionRowActiveStyle = s.Of(
		bigTabMotionRowStyle, s.TextColor(s.Palette.Text),
	)
	smallTabMotionRowStyle = s.Of(
		s.Height(theme.SmallTabHeight), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusPill), s.NoShrink(true), s.Padding(0, theme.Space2),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.TextColor(s.Palette.Text)),
	)
	smallTabMotionRowActiveStyle = s.Of(
		smallTabMotionRowStyle, s.TextColor(theme.SmallTabActiveText),
	)
	tabMotionRowStyle = s.Of(
		s.Height(theme.ControlSM), s.Direction(s.Horizontal), s.Align(s.Center),
		s.Radius(theme.RadiusMD), s.NoShrink(true),
		s.TextColor(s.Palette.TextMuted),
		s.Hover(s.TextColor(s.Palette.Text)),
	)
	tabMotionRowActiveStyle = s.Of(
		tabMotionRowStyle, s.TextColor(s.Palette.Text),
	)
)

// animatedTabRowStyle is the row style of a tab whose background and border
// TabAnimation paints.
func animatedTabRowStyle(variant TabVariant, active bool) s.Attr {
	switch variant {
	case TabBig:
		if active {
			return bigTabMotionRowActiveStyle
		}
		return bigTabMotionRowStyle
	case TabSmall:
		if active {
			return smallTabMotionRowActiveStyle
		}
		return smallTabMotionRowStyle
	}
	if active {
		return tabMotionRowActiveStyle
	}
	return tabMotionRowStyle
}

// tabMotionRadius is the rounding of a tab's animated background.
func tabMotionRadius(variant TabVariant) float32 {
	if variant == TabSmall {
		return theme.RadiusPill
	}
	return theme.RadiusMD
}

// TabAnimation is one tab's hover and selection motion: the rounded
// background and border, the leading icon's small pop, and the close icon's
// fade and scale. MyGo drives it; nothing here lays anything out, and no
// style is built as it moves.
//
// Make one per tab where the view runs and keep it by the tab's identity
// across strip rebuilds, which TabAnimations does, so an active switch or a
// hover carries on where the last frame left it. The values belong to the
// component that made them: when it goes, as a window's view is made anew
// on a language change, or a Dynamic's run ends, the animation marks itself
// gone and TabAnimations makes one for the key, seeded with what the last
// frame showed.
type TabAnimation struct {
	variant         TabVariant
	active, hovered bool
	// stopped heads the values where they are, as when the tab goes.
	stopped bool
	// gone says the component that made the values went, as a view made
	// anew, and they no longer move.
	gone bool

	bg, border *ui.AnimatedColor
	closeAlpha *ui.Animated
	closeScale *ui.Animated
	iconScale  *ui.Animated
	// revision wakes applyTargets, whose apply may write signals: a
	// rebuild tells the tab its state in a view's body, which reads
	// only, and the watch does the writing (MyGo reports a write there).
	revision *ui.Signal[uint32]
}

// NewTabAnimation returns the motion of one tab of variant, at rest and
// inactive. Call it while the view runs: its values belong to the window.
func NewTabAnimation(variant TabVariant) *TabAnimation {
	return newTabAnimation(variant, nil)
}

// newTabAnimation makes a tab's values, seeded from from when the
// component that made it went and the tab's motion continues: the new
// values start where the last frame showed the old ones and head for what
// the tab's state asks for.
func newTabAnimation(variant TabVariant, from *TabAnimation) *TabAnimation {
	a := &TabAnimation{variant: variant}
	if from != nil {
		a.active, a.hovered = from.active, from.hovered
	}
	a.build(from)
	return a
}

// build makes the tab's animated values, in the component making the tab.
func (a *TabAnimation) build(from *TabAnimation) {
	motion, color, fade := tabMotions(a.variant)
	bg, border := s.Transparent, s.Transparent
	closeAlpha, closeScale, iconScale := float32(tabCloseIdleAlpha), float32(tabCloseIdleScale), float32(tabIconIdleScale)
	if from != nil {
		bg, border = from.bg.Peek(), from.border.Peek()
		closeAlpha = from.closeAlpha.Peek()
		closeScale = from.closeScale.Peek()
		iconScale = from.iconScale.Peek()
	}
	a.bg = ui.NewAnimatedColor(bg, color)
	a.border = ui.NewAnimatedColor(border, color)
	a.closeAlpha = ui.NewAnimated(closeAlpha, fade)
	a.closeScale = ui.NewAnimated(closeScale, motion)
	a.iconScale = ui.NewAnimated(iconScale, motion)
	a.revision = ui.NewSignal(uint32(0)).OwnedWrite()
	// The watch's apply may write, as a handler does: the tab's state
	// reaches the values without a view's body writing a signal.
	ui.Watch(a.revision.Get, func(_, _ uint32) { a.applyTargets() })
	a.gone = false
	ui.OnCleanup(func() { a.gone = true })
}

// tabMotions returns the motion, color and fade curves of a tab variant:
// big tabs move on a spring and mix slowly, pane tabs more lightly.
func tabMotions(variant TabVariant) (motion, color, fade ui.Animation) {
	if variant == TabBig {
		return tabBigMotion, tabBigColor, tabCloseFade
	}
	return tabSmallMotion, tabSmallColor, tabCloseFade
}

// SetActive tells the tab whether it is the active one, animating the
// background, the border and the icon to its new state.
func (a *TabAnimation) SetActive(active bool) {
	if a == nil || a.gone || a.active == active {
		return
	}
	a.active = active
	a.retarget()
}

// SetHovered tells the tab whether the pointer is on it, animating its
// hover tint and the close icon.
func (a *TabAnimation) SetHovered(hovered bool) {
	if a == nil || a.gone || a.hovered == hovered {
		return
	}
	a.hovered = hovered
	a.retarget()
}

// retarget wakes the watch that heads each value for what the tab's state
// asks for.
func (a *TabAnimation) retarget() {
	a.revision.Set(a.revision.Peek() + 1)
}

// applyTargets heads each value for what the tab's state asks for, or
// stops them where they are when the tab went.
func (a *TabAnimation) applyTargets() {
	if a.gone {
		return
	}
	if a.stopped {
		a.bg.Stop()
		a.border.Stop()
		a.closeAlpha.Stop()
		a.closeScale.Stop()
		a.iconScale.Stop()
		return
	}
	a.bg.Set(a.backgroundColor())
	a.border.Set(a.borderColor())
	a.closeAlpha.Set(a.closeAlphaTarget())
	a.closeScale.Set(a.closeScaleTarget())
	a.iconScale.Set(a.iconScaleTarget())
}

// Stop stops the tab's values where they are, as when the tab goes. Call
// it from a handler or a view's body alike.
func (a *TabAnimation) Stop() {
	if a == nil || a.gone || a.stopped {
		return
	}
	a.stopped = true
	a.retarget()
}

// backgroundColor is the rounded fill behind the tab's content.
func (a *TabAnimation) backgroundColor() s.Color {
	if a.active {
		return activeTabBackground(a.variant)
	}
	if a.hovered {
		return s.Palette.SurfaceHover
	}
	return s.Transparent
}

// borderColor is the rounded selection border: the accent for the active
// big tab, a quiet hint for a hovered one, nothing for pane tabs.
func (a *TabAnimation) borderColor() s.Color {
	if a.variant != TabBig {
		return s.Transparent
	}
	switch {
	case a.active:
		return s.Palette.Accent
	case a.hovered:
		return theme.BorderSubtle
	}
	return s.Transparent
}

// activeTabBackground is the fill of a selected tab of the variant.
func activeTabBackground(variant TabVariant) s.Color {
	if variant == TabSmall {
		return theme.SmallTabActiveBg
	}
	return theme.TabActiveBg
}

func (a *TabAnimation) closeAlphaTarget() float32 {
	switch {
	case a.hovered:
		return tabCloseHoverAlpha
	case a.active:
		return tabCloseActiveAlpha
	}
	return tabCloseIdleAlpha
}

func (a *TabAnimation) closeScaleTarget() float32 {
	switch {
	case a.hovered:
		return tabCloseHoverScale
	case a.active:
		return tabCloseActiveScale
	}
	return tabCloseIdleScale
}

func (a *TabAnimation) iconScaleTarget() float32 {
	switch {
	case a.active:
		return tabIconActiveScale
	case a.hovered:
		return tabIconHoverScale
	}
	return tabIconIdleScale
}

// paint fills the tab's rounded background and border. It runs in the
// row's Draw: what it reads moves at paint, so no binding restyles the tab
// each frame, and a drawing that moves asks for the next frame itself.
func (a *TabAnimation) paint(p *ui.Painter, r ui.Rect) {
	if a == nil || a.gone || r.W <= 0 || r.H <= 0 {
		return
	}
	radius := tabMotionRadius(a.variant)
	if bg := a.bg.Peek(); bg.A > 0 {
		p.Fill(r, bg, radius)
	}
	if border := a.border.Peek(); border.A > 0 {
		p.Border(r, border, theme.Hairline, radius)
	}
	if a.moving() {
		p.AnimationFrame()
	}
}

// moving reports whether a color is still on its way to its target, read
// without subscribing: paint calls it each frame.
func (a *TabAnimation) moving() bool {
	return a.bg.Peek() != a.bg.Target() || a.border.Peek() != a.border.Target()
}

// TabAnimations keeps one TabAnimation per stable tab key, so a tab strip
// rebuilt on every snapshot change animates from where it was rather than
// from nothing. Make one where the window's state is made and keep it for
// the window's life:
//
//	// once, as the view is first made
//	anims := widgets.NewTabAnimations()
//	...
//	// each rebuild, as the strip is made
//	widgets.TabFrom(widgets.TabSpec{
//		Active:    tab.ID == active,
//		Label:     tab.Name,
//		Animation: anims.Tab(tab.ID, widgets.TabBig),
//	})
//	...
//	anims.Retain(openTabIDs)
//
// A tab's values belong to the component that made them. Calling Tab from
// a part of the view that is made anew on each change, as a Dynamic's run,
// makes values that go with it, and the next Tab call makes new ones: warm
// the keys from a scope that lasts the view (or a handler) to keep a tab's
// motion across rebuilds.
type TabAnimations struct {
	entries map[string]*TabAnimation
}

// NewTabAnimations returns an empty set of tab animations.
func NewTabAnimations() *TabAnimations { return &TabAnimations{entries: map[string]*TabAnimation{}} }

// Tab returns the animation of key, making one of variant the first time
// and again whenever the one it had went with the component that made it,
// seeded from what that one last showed.
func (t *TabAnimations) Tab(key string, variant TabVariant) *TabAnimation {
	prev := t.entries[key]
	if prev != nil && !prev.gone {
		return prev
	}
	a := newTabAnimation(variant, prev)
	if t.entries == nil {
		t.entries = map[string]*TabAnimation{}
	}
	t.entries[key] = a
	return a
}

// Retain stops and forgets the animations of the keys not given, as the
// tabs that had them closed.
func (t *TabAnimations) Retain(keys []string) {
	if t == nil || len(t.entries) == 0 {
		return
	}
	kept := make(map[string]struct{}, len(keys))
	for _, key := range keys {
		kept[key] = struct{}{}
	}
	for key, a := range t.entries {
		if _, ok := kept[key]; ok {
			continue
		}
		a.Stop()
		delete(t.entries, key)
	}
}

// Stop stops every tab's values where they are, as the strip goes.
func (t *TabAnimations) Stop() {
	if t == nil {
		return
	}
	for _, a := range t.entries {
		a.Stop()
	}
}

// TabIndicatorOptions configure a TabIndicator. Its zero value is the
// shell's marker: the accent color, the theme's active line, a snappy
// spring between tabs and a short fade.
type TabIndicatorOptions struct {
	// Animation moves the marker between tabs. The zero value is a
	// spring, which lands at once under Reduce Motion.
	Animation ui.Animation
	// Fade dims the marker as it shows and hides. The zero value is a
	// short fade, which still runs under Reduce Motion, a fade moving
	// nothing.
	Fade ui.Animation
	// Color is the marker's color. The zero value is the accent.
	Color s.Color
	// Thickness is the marker's height in DIPs. The zero value is the
	// theme's active line.
	Thickness float32
	// Inset trims the marker from the active tab's ends. The zero value
	// spans the tab's width.
	Inset float32
}

// TabIndicator animates the horizontal marker under a tab strip's active
// tab, the way a window's tab bar slides its selection. Make one per strip
// where the view runs, keep it for the strip's life, and hand it the strip
// and its tabs on each rebuild:
//
//	ind := widgets.NewTabIndicator() // once
//	...
//	// each rebuild of the strip
//	var tabEls []ui.Element
//	row := ui.Row().Style(tabRowStyle)
//	row.Children(func() {
//		for _, tab := range openTabs {
//			tabEls = append(tabEls, widgets.TabFrom(widgets.TabSpec{...}))
//		}
//	})
//	row = ind.Show(row, tabEls, activeIndex)
//
// It measures the tabs after each frame, so it follows layout and resize
// and needs no measured bounds from the strip, and draws on the active
// tab's bottom edge. Under Reduce Motion it lands there at once.
//
// Its values belong to the component that made it, as a tab's do: a view
// body that keeps one makes a new one where it runs when Alive says the
// one it has went, as when the window's view is made anew.
type TabIndicator struct {
	opts TabIndicatorOptions
	tabs []ui.Element
	// strip is the element Attach painted, and active the tab to mark.
	strip  ui.Element
	active int
	// gone says the component that made the values went; Show rebuilds
	// them.
	gone bool

	x, w, alpha *ui.Animated
	// bottom is where the active tab's box ends, in the strip's box: the
	// marker sits on the tab's own bottom edge, not the strip's.
	bottom   float32
	measured bool
	shown    bool
}

// NewTabIndicator returns a strip's animated marker. options take at most
// one TabIndicatorOptions. Call it while the view runs.
func NewTabIndicator(options ...TabIndicatorOptions) *TabIndicator {
	if len(options) > 1 {
		panic("widgets: NewTabIndicator takes at most one TabIndicatorOptions")
	}
	var o TabIndicatorOptions
	if len(options) == 1 {
		o = options[0]
	}
	if o.Animation.Duration == 0 && o.Animation.Spring == (ui.SpringOptions{}) {
		o.Animation = ui.Snappy
	}
	if o.Fade.Duration == 0 && o.Fade.Spring == (ui.SpringOptions{}) {
		o.Fade = tabCloseFade
	}
	if !o.Color.IsSet() {
		o.Color = s.Palette.Accent
	}
	if o.Thickness <= 0 {
		o.Thickness = theme.ActiveLine
	}
	if o.Inset < 0 {
		o.Inset = 0
	}
	t := &TabIndicator{opts: o}
	t.build()
	return t
}

// build makes the indicator's values and its after-frame measurement, in
// the component making it.
func (t *TabIndicator) build() {
	t.x = ui.NewAnimated(0, t.opts.Animation)
	t.w = ui.NewAnimated(0, t.opts.Animation)
	t.alpha = ui.NewAnimated(0, t.opts.Fade)
	t.measured, t.shown = false, false
	t.gone = false
	// A frame lays the tabs out and the strip paints; the measurement
	// after it retargets the marker, which the next frame shows.
	ui.AfterFrame(t.follow)
	ui.OnCleanup(func() { t.gone = true })
}

// ensure rebuilds the values when the component that made them went, as
// when a view reading a signal was made anew.
func (t *TabIndicator) ensure() {
	if t.gone {
		t.build()
	}
}

// Alive reports whether the indicator's values still move, false once the
// component that made them went, as when a window's view is made anew. A
// view body that keeps one should make a new one where it runs when the
// one it has is not alive, so the values belong to the new view.
func (t *TabIndicator) Alive() bool { return t != nil && !t.gone }

// Show gives the indicator the strip's tabs and the active one, and makes
// strip paint the marker over the tabs. The tabs are in strip's order; a
// negative or out-of-range active hides the marker. Call it on each
// rebuild, with the strip's element it returns as the one shown:
//
//	row = ind.Show(row, tabs, active)
func (t *TabIndicator) Show(strip ui.Element, tabs []ui.Element, active int) ui.Element {
	t.ensure()
	t.Sync(tabs, active)
	return t.Attach(strip)
}

// Sync gives the indicator the tabs, in the strip's order, and the active
// index. It records them; the marker measures them after the next frame,
// so it follows the layout itself.
func (t *TabIndicator) Sync(tabs []ui.Element, active int) {
	t.ensure()
	t.tabs = slices.Clone(tabs)
	t.active = active
}

// Attach makes strip paint the marker over its children, and returns it.
func (t *TabIndicator) Attach(strip ui.Element) ui.Element {
	t.ensure()
	t.strip = strip
	return strip.DrawOver(t.paint)
}

// Offset returns the marker's left and width in the strip's box and its
// opacity, as the last frame showed them.
func (t *TabIndicator) Offset() (x, width, opacity float32) {
	if t.gone {
		return 0, 0, 0
	}
	return t.x.Peek(), t.w.Peek(), t.alpha.Peek()
}

// follow runs after each frame: it measures the active tab and heads the
// marker there. It reads the layout, which a frame has by then, so it never
// needs bounds handed in, and a jump under Reduce Motion lands before the
// next frame.
func (t *TabIndicator) follow() {
	if t.gone {
		return
	}
	if !t.strip.Valid() {
		t.hide()
		return
	}
	stripBox := t.strip.Bounds()
	if stripBox.W <= 0 || t.active < 0 || t.active >= len(t.tabs) {
		t.hide()
		return
	}
	tab := t.tabs[t.active].Bounds()
	if tab.W <= 0 {
		t.hide()
		return
	}
	x := tab.X - stripBox.X + t.opts.Inset
	w := max(tab.W-2*t.opts.Inset, 0)
	bottom := tab.Y - stripBox.Y + tab.H
	moved := false
	if !t.measured {
		// The first measurement places the marker where the tab is: only
		// the fade shows it arriving.
		t.x.Jump(x)
		t.w.Jump(w)
		t.bottom = bottom
		t.measured = true
		moved = true
	} else {
		if t.x.Target() != x {
			t.x.Set(x)
			moved = true
		}
		if t.w.Target() != w {
			t.w.Set(w)
			moved = true
		}
		if t.bottom != bottom {
			t.bottom = bottom
			moved = true
		}
	}
	if !t.shown {
		t.shown = true
		t.alpha.Set(1)
		moved = true
	}
	if moved {
		// A value that landed at once, under Reduce Motion, asks for no
		// frame itself: paint the strip so the marker shows.
		t.strip.Repaint()
	}
}

// hide fades the marker out, as when no tab is active or the strip went.
func (t *TabIndicator) hide() {
	if !t.shown {
		return
	}
	t.shown = false
	t.alpha.Set(0)
	if t.strip.Valid() {
		t.strip.Repaint()
	}
}

// paint draws the marker on the active tab's bottom edge.
func (t *TabIndicator) paint(p *ui.Painter, r ui.Rect) {
	if t.gone || r.W <= 0 || r.H <= 0 {
		return
	}
	bottom := r.H
	if t.measured {
		bottom = t.bottom
	}
	if alpha, w := t.alpha.Peek(), t.w.Peek(); alpha > 0 && w > 0 {
		line := ui.Rect{
			X: r.X + t.x.Peek(),
			Y: r.Y + bottom - t.opts.Thickness,
			W: w,
			H: t.opts.Thickness,
		}
		p.Fill(line, t.opts.Color.Alpha(alpha), t.opts.Thickness/2)
	}
	if t.moving() {
		p.AnimationFrame()
	}
}

// moving reports whether the marker still moves or fades, read without
// subscribing.
func (t *TabIndicator) moving() bool {
	return t.x.Velocity() != 0 || t.x.Peek() != t.x.Target() ||
		t.w.Velocity() != 0 || t.w.Peek() != t.w.Target() ||
		t.alpha.Velocity() != 0 || t.alpha.Peek() != t.alpha.Target()
}
