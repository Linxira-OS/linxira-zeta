// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"math"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// Surface regions. A guest document describes its screen as region columns
// (`main`, `dock`, `side`, `layer`) that are children of the surface root.
// Stacking them as plain flow makes a long transcript grow the surface and
// push the composer below the pane, and parks inline overlays at the bottom
// edge, so the regions are laid out as a surface: `main` scrolls in the room
// the pinned `dock` leaves, `side` is a fixed rail, and `layer` floats.
const (
	regionMain  = "main"
	regionDock  = "dock"
	regionSide  = "side"
	regionLayer = "layer"
)

// isRegionID reports whether an id names a surface region column.
func isRegionID(id string) bool {
	return id == regionMain || id == regionDock || id == regionSide || id == regionLayer
}

// splitRegions separates a region root's children into the regions it holds.
// It reports false when they are not a region set, so an ordinary document
// keeps the flat rendering it had.
func splitRegions(n *Node) (main, dock, side, layer *Node, ok bool) {
	if n == nil || len(n.Children) == 0 {
		return nil, nil, nil, nil, false
	}
	for _, child := range n.Children {
		if child == nil || !isRegionID(child.ID) {
			continue
		}
		switch child.ID {
		case regionMain:
			main = child
		case regionDock:
			dock = child
		case regionSide:
			side = child
		case regionLayer:
			layer = child
		}
	}
	// A real surface root holds several regions (`main` with its `dock` and
	// often a `layer`); one lone child named `main` is an ordinary page node,
	// so at least two regions are required to take over the layout.
	count := 0
	for _, region := range []*Node{main, dock, side, layer} {
		if region != nil {
			count++
		}
	}
	ok = count >= 2
	return main, dock, side, layer, ok
}

// renderRegionRoot lays out a surface root that holds regions: the scrollable
// main region above the pinned dock, an optional fixed side rail, and the
// layer floating over them. The surface fills its parent and clips, so no
// region can grow it or scroll the outer shell.
func (rc *renderContext) renderRegionRoot(n *Node, depth int, main, dock, side, layer *Node) {
	ui.Column().Style(regionRootStyle()).Children(func() {
		ui.Row().Style(
			s.Direction(s.Horizontal), s.Align(s.Stretch),
			s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.Shrink(1),
			s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
		).Children(func() {
			ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch),
				s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.Shrink(1),
				s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
			).Children(func() {
				rc.renderMainRegion(main, depth)
				rc.renderDockRegion(dock, depth)
			})
			rc.renderSideRegion(side, depth)
		})
		// The layer is built last so it paints above the content it floats over.
		rc.renderLayerRegion(layer, depth)
	})
}

// renderMainRegion scrolls the transcript in the room the dock leaves. The
// scroll position lives in the renderer's local store, so a scrolled
// transcript stays where the reader left it while the guest streams.
func (rc *renderContext) renderMainRegion(main *Node, depth int) {
	if main == nil {
		return
	}
	state := rc.loc.scroll("surface:main")
	view := ui.ScrollView().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Grow(1), s.Basis(s.Px(0)), s.Shrink(1), s.Width(s.Fill),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
	)
	if state != nil {
		view = view.TrackScroll(state)
	}
	view.Children(func() {
		// The inner column takes no grow: inside a scroll view it would
		// stretch to the scrollport and hide the overflow it must show.
		ui.Column().Style(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Width(s.Fill), s.MinWidth(s.Px(0)),
			s.Gap(gapValue(main.Props["gap"], spaceSM)),
		).Children(func() {
			rc.regionChildren(main, depth+1)
		})
	})
	if state != nil {
		stickScrollToEnd(state)
	}
}

// stickScrollToEnd shows the end of a scroll view that was already at (or
// within a row of) its end, as a chat follows new output, and leaves a
// transcript the reader scrolled up where it is.
func stickScrollToEnd(state *ui.ScrollState) {
	atEnd := state.MaxY() <= 0 || state.Y() >= state.MaxY()-1
	if !atEnd {
		return
	}
	if _, y, moving := state.Target(); moving && y >= math.MaxFloat32/2 {
		return
	}
	state.ScrollTo(0, math.MaxFloat32)
}

// renderDockRegion pins the dock under the main region: the composer and the
// status rows stay on screen whatever the transcript does.
func (rc *renderContext) renderDockRegion(dock *Node, depth int) {
	if dock == nil {
		return
	}
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Width(s.Fill),
		s.NoShrink(true), s.MinWidth(s.Px(0)), s.Overflow(s.Clip),
	).Children(func() {
		rc.regionChildren(dock, depth+1)
	})
}

// sideMaxWidthPercent caps the hosted side rail at the share of the pane the
// TS renderer allows (42vw), so a wide rail never eats the transcript.
const sideMaxWidthPercent = 42

// renderSideRegion draws the fixed right rail a guest asked for.
func (rc *renderContext) renderSideRegion(side *Node, depth int) {
	if side == nil {
		return
	}
	width := float32(280)
	if px, ok := rc.regionExtentPx(side.Props["width"]); ok {
		width = px
	} else if cells := sideRailCells(side); cells > 0 {
		// The rail asks in terminal cells (`basis: 36` on the rail inside the
		// region). Resolve it at the renderer's real cell width and add the
		// 1px edge border the region itself draws: a 36-column rail in a 9px
		// cell is 324px + 1px, exactly the room its inner rail fills, so the
		// last column is never clipped by the border.
		width = rc.cells(float64(cells)) + 1
	}
	prevCells := rc.sideCells
	rc.sideCells = true
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(width), s.MaxWidth(s.Percent(sideMaxWidthPercent)),
		s.NoShrink(true), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 0, 1), s.BorderColor(s.Palette.Border),
	).Children(func() {
		rc.regionChildren(side, depth+1)
	})
	rc.sideCells = prevCells
}

// sideRailCells is the first numeric rail extent in a side region, in terminal
// cells. The guest puts `basis: 36` on the rail node it nests in the region,
// not on the region itself.
func sideRailCells(n *Node) int {
	if n == nil {
		return 0
	}
	if cells, ok := asNumber(n.Props["basis"]); ok && cells > 0 {
		return int(cells)
	}
	for _, child := range n.Children {
		if cells := sideRailCells(child); cells > 0 {
			return cells
		}
	}
	return 0
}

// renderLayerRegion floats the layer's children above the surface: a modal
// child centres over a backdrop, an anchored child holds the surface edge it
// names, and everything else centres, so a picker or the working-directory
// dialog never lands at the window's bottom edge.
func (rc *renderContext) renderLayerRegion(layer *Node, depth int) {
	if layer == nil || len(layer.Children) == 0 {
		return
	}
	ui.Overlay(func() {
		for _, child := range layer.Children {
			rc.layerChild(child, depth+1)
		}
	})
}

// regionChildren renders a region's children with the conversation grouping
// the inline `main` column gets, so a region document keeps collapsed tool
// runs.
func (rc *renderContext) regionChildren(n *Node, depth int) {
	if rc.opts.Conversation && n.ID == regionMain {
		rc.conversationChildren(n, depth)
		return
	}
	rc.children(n, depth)
}

// regionRootStyle bounds the surface to the room its parent gives it: the
// percentage height keeps it from measuring as its content under an
// auto-height wrapper, and the clip keeps a region from scrolling the shell.
func regionRootStyle() s.Attr {
	return s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Width(s.Fill), s.Height(s.Percent(100)), s.MaxHeight(s.Fill),
		s.Grow(1), s.Shrink(1),
		s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Overflow(s.Clip),
	)
}

// regionExtentPx resolves a region extent to DIPs for a fixed rail: a number
// is DIPs, and "240px"/"18ch"/"9rem" parse as the renderer's extents do,
// with `ch` resolved at the terminal's real cell width. Percentages have no
// base in a fixed rail and are ignored.
func (rc *renderContext) regionExtentPx(v any) (float32, bool) {
	if f, ok := asNumber(v); ok && f > 0 {
		return float32(f), true
	}
	str, ok := v.(string)
	if !ok {
		return 0, false
	}
	str = strings.TrimSpace(str)
	if str == "" || strings.HasSuffix(str, "%") {
		return 0, false
	}
	if l, ok := parseExtentWithCell(str, rc.cellW); ok {
		if px, ok := l.Resolve(0); ok && px > 0 {
			return px, true
		}
	}
	return 0, false
}

// layerChild floats one layer child over the surface. A modal child centres
// behind a dimming backdrop, an anchored child holds the named surface edge,
// and every other child centres.
func (rc *renderContext) layerChild(n *Node, depth int) {
	if n == nil {
		return
	}
	width := rc.layerPanelWidth(n)
	if asBoolOr(n.Props["modal"], false) {
		ui.Column().Style(
			s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
			s.Align(s.Center), s.Justify(s.Center), s.Padding(spaceLG),
			s.Background(scrimColor),
		).Children(func() {
			rc.layerPanel(n, depth, width)
		})
		return
	}
	anchor := layerAnchorName(n.Props["anchor"])
	align := s.Center
	switch anchor {
	case "top":
		align = s.Start
	case "bottom":
		align = s.End
	}
	ui.Column().Style(
		s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
		s.Direction(s.Vertical), s.Align(align), s.Justify(s.Center),
		s.Padding(spaceMD),
	).Children(func() {
		rc.layerPanel(n, depth, width)
	})
}

// layerPanel draws one floating layer child in the surface's own panel look.
func (rc *renderContext) layerPanel(n *Node, depth int, width s.Attr) {
	ui.Column().Style(s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch),
		s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Radius(radiusLG), s.Shadow(theme.OverlayShadow),
		s.MaxHeight(s.Percent(90)), width,
	)).Children(func() {
		rc.node(n, depth)
	})
}

// layerAnchorName reads a layer's anchor: the string anchors, or a node/caret
// anchor, which floats over the content's centre.
func layerAnchorName(v any) string {
	switch a := v.(type) {
	case string:
		switch a {
		case "top", "bottom", "center":
			return a
		}
	}
	return "center"
}

// layerPanelWidth sizes a floating child from its `size` prop, as the
// renderer's overlays do.
func (rc *renderContext) layerPanelWidth(n *Node) s.Attr {
	switch asString(n.Props["size"]) {
	case "sm":
		return s.Of(s.Width(s.Px(340)), s.MaxWidth(s.Px(340)))
	case "lg":
		return s.Of(s.Width(s.Px(620)), s.MaxWidth(s.Percent(88)))
	case "full":
		return s.Of(s.Width(s.Fill), s.MaxWidth(s.Fill))
	}
	if px, ok := rc.regionExtentPx(n.Props["width"]); ok {
		return s.Of(s.Width(s.Px(px)), s.MaxWidth(s.Percent(88)))
	}
	return s.Of(s.Width(s.Px(480)), s.MaxWidth(s.Percent(88)))
}

// scrimColor dims the content behind a modal layer.
var scrimColor = s.RGBA(0, 0, 0, 0.35)
