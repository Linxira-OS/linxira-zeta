// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"slices"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

// ── col / row ───────────────────────────────────────────────────────────────

func (rc *renderContext) colView(n *Node, depth int) {
	props := n.Props
	align := alignValue(props["align"], s.Stretch)
	justify := justifyValue(props["justify"], s.Start)
	base := s.Of(
		s.Direction(s.Vertical), s.Align(align), s.Justify(justify),
		s.Gap(gapValue(props["gap"], spaceSM)),
	)
	if asBoolOr(props["wrap"], false) {
		base = s.Of(base, s.Wrap(true))
	}
	if main, dock, side, layer, ok := splitRegions(n); ok {
		rc.renderRegionRoot(n, depth, main, dock, side, layer)
		return
	}
	if composer := composerFrameStyle(asString(props["role"])); composer != (s.Attr{}) {
		base = s.Of(base, composer)
	}
	el := ui.Column().Style(styleFor(n, base))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() {
		if rc.opts.Conversation && n.ID == "main" {
			rc.conversationChildren(n, depth)
			return
		}
		rc.children(n, depth)
	})
}

// composerFrameStyle is the visible frame of a composer column (`zeta.editor`,
// `zeta.editor.<shell>`): the input card reads as an input, with a border and
// a raised surface instead of blending into the page. It returns an empty
// Attr for every other role.
func composerFrameStyle(role string) s.Attr {
	if role != "zeta.editor" && !strings.HasPrefix(role, "zeta.editor.") {
		return s.Attr{}
	}
	return s.Of(
		s.Width(s.Fill), s.Padding(spaceXS, spaceSM),
		s.Background(theme.InsetBg),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Radius(radiusMD),
	)
}

func asBoolOr(v any, def bool) bool {
	if b, ok := asBool(v); ok {
		return b
	}
	return def
}

// conversationChildren groups consecutive non-error tool cards under a
// collapsible summary in the conversation's main region.
func (rc *renderContext) conversationChildren(n *Node, depth int) {
	var run []*Node
	flush := func() {
		if len(run) == 0 {
			return
		}
		if len(run) == 1 {
			rc.node(run[0], depth+1)
			run = nil
			return
		}
		rc.toolWorkGroup(run, depth+1)
		run = nil
	}
	for _, child := range n.Children {
		if child == nil {
			continue
		}
		hidden, _ := asBool(child.Props["hidden"])
		if hidden {
			continue
		}
		status := asString(child.Props["status"])
		tone := asString(child.Props["tone"])
		if child.Kind == "tool" && status != "error" && tone != "error" {
			run = append(run, child)
			continue
		}
		flush()
		rc.node(child, depth+1)
	}
	flush()
}

func (rc *renderContext) toolWorkGroup(nodes []*Node, depth int) {
	key := "workgroup:" + nodes[0].ID
	open := rc.loc.Bool(key, false)
	live := (*Node)(nil)
	for _, nd := range nodes {
		switch asString(nd.Props["status"]) {
		case "running", "pending":
			live = nd
		}
	}
	current := nodes[len(nodes)-1]
	if live != nil {
		current = live
	}
	count := len(nodes)
	title := plainText(textProp(current.Props, "title", "name"))
	label := fmt.Sprintf("%d tool calls", count)
	if live != nil {
		label = fmt.Sprintf("%d tool calls running", count)
	}
	el := ui.Column().Style(s.Gap(spaceXS)).Children(func() {
		ui.Row().Style(rowCenterStyle, s.Padding(spaceXS, spaceSM), s.Radius(radiusMD), s.Background(s.Palette.Surface),
			s.Hover(s.Background(s.Palette.SurfaceHover)), s.Cursor(s.CursorPointer)).
			Focusable().Role(ui.RoleButton).Label(label).
			OnClick(func() {
				next := !open.Peek()
				open.Set(next)
				rc.emitToggleOpen(nodes[0], next, "")
			}).Children(func() {
			disclosureElement(func() bool { return open.Get() })
			ui.Text(label).Style(mutedTextStyle)
			if title != "" {
				ui.Text(title).Style(s.Of(strongTextStyle, s.SingleLine(true), s.Grow(1)))
			}
			ui.Text(fmt.Sprintf("%d", count)).Style(smallMutedStyle)
		})
		ui.Show(open, func() {
			ui.Column().Style(s.Gap(spaceSM), s.PaddingLeft(spaceSM)).Children(func() {
				for _, nd := range nodes {
					rc.node(nd, depth+1)
				}
			})
		})
	})
	_ = el
}

func (rc *renderContext) rowView(n *Node, depth int) {
	props := n.Props
	if asString(props["role"]) == "zeta.btn" {
		rc.buttonLikeRow(n, depth)
		return
	}
	base := s.Of(
		s.Direction(s.Horizontal), s.Align(alignValue(props["align"], s.Center)),
		s.Justify(justifyValue(props["justify"], s.Start)),
		s.Gap(gapValue(props["gap"], spaceSM)),
	)
	if asBoolOr(props["wrap"], false) {
		base = s.Of(base, s.Wrap(true))
	}
	el := ui.Row().Style(styleFor(n, base))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() { rc.children(n, depth) })
}

func (rc *renderContext) buttonLikeRow(n *Node, depth int) {
	props := n.Props
	act := clickActionOf(props)
	label := plainText(nodeText(n))
	if label == "" {
		label = firstString(props["aria"], props["title"], "button")
	}
	tone := toneOf(props["tone"])
	style := s.Attr{}
	switch tone {
	case ToneAccent:
		style = buttonPrimaryStyle
	case ToneError:
		style = buttonDangerStyle
	}
	disabled := !asBoolOr(props["disabled"], false) && act == ""
	el := ui.Button("").Style(style)
	if label != "" {
		el = el.Label(label)
	}
	if disabled {
		el = el.Disabled(true)
	} else {
		el = el.OnClick(func() { rc.emitAction(n, act) })
	}
	el.Children(func() { rc.children(n, depth) })
}

// ── card / section ──────────────────────────────────────────────────────────

func (rc *renderContext) cardView(n *Node, depth int) {
	props := n.Props
	head := textProp(props, "head", "title")
	status := asString(props["status"])
	collapsible := asBoolOr(props["collapsible"], false)
	collapsed := asBoolOr(props["collapsed"], false)
	selected := asBoolOr(props["selected"], false)
	variant := asString(props["variant"])
	openSig := rc.loc.Bool("card-open:"+n.ID, !collapsed)

	base := styleFor(n, cardStyle)
	role := asString(props["role"])
	ircCard := strings.HasPrefix(role, "zeta.irc.")
	if variant == "bare" {
		base = s.Of(base, s.Background(s.Palette.Background), s.BorderWidth(0), s.Padding(0))
	} else if asBoolOr(props["inset"], false) {
		base = s.Of(base, s.Background(s.Palette.Surface), s.BorderWidth(0))
	} else if ircCard {
		base = s.Of(base, s.BorderColor(s.Palette.Accent), s.Background(s.Palette.Surface))
	}
	if selected {
		base = s.Of(base, s.BorderColor(s.Palette.Accent))
	}
	card := ui.Column().Style(base)
	card = rc.applyNodeMeta(n, card, "", true)
	card.Children(func() {
		if head != nil || collapsible {
			header := ui.Row().Style(rowCenterStyle, s.Width(s.Fill))
			header = header.Focusable().Role(ui.RoleButton).Label(plainText(head))
			if collapsible {
				header = header.OnClick(func() {
					next := !openSig.Peek()
					openSig.Set(next)
					rc.emitToggleCollapsed(n, !next)
				})
			}
			header.Children(func() {
				if collapsible {
					disclosureElement(func() bool { return openSig.Get() })
				}
				if status != "" && status != "done" && status != "success" {
					dotElement(toneText(statusTone(status)))
				}
				if head != nil {
					headStyle := s.Of(strongTextStyle, s.FontSize(fontMD))
					if ircCard {
						headStyle = s.Of(headStyle, s.TextColor(s.Palette.Accent))
					}
					rc.richText(head, headStyle)
				}
			})
		}
		ui.Show(openSig, func() {
			ui.Column().Style(s.Gap(gapValue(props["gap"], spaceSM))).Children(func() {
				rc.children(n, depth)
			})
		})
	})
}

func (rc *renderContext) sectionView(n *Node, depth int) {
	props := n.Props
	head := textProp(props, "head", "title")
	collapsible := asBoolOr(props["collapsible"], false)
	collapsed := asBoolOr(props["collapsed"], false)
	openSig := rc.loc.Bool("section-open:"+n.ID, !collapsed)
	took := numOr(props["took"], -1)

	el := ui.Column().Style(styleFor(n, sectionStyle))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() {
		if head != nil || collapsible || took >= 0 {
			header := ui.Row().Style(rowCenterStyle, s.Width(s.Fill))
			if collapsible {
				header = header.Focusable().Role(ui.RoleButton).OnClick(func() {
					next := !openSig.Peek()
					openSig.Set(next)
					rc.emitToggleCollapsed(n, !next)
				})
			}
			header.Children(func() {
				if collapsible {
					disclosureElement(func() bool { return openSig.Get() })
				}
				if head != nil {
					rc.richText(head, s.Of(s.FontWeight(s.Semibold), s.FontSize(fontMD), s.TextColor(s.Palette.Text), s.Grow(1)))
				}
				if took >= 0 {
					ui.Text(formatDurationMs(took, asString(props["format"]))).Style(smallMutedStyle)
				}
			})
		}
		ui.Show(openSig, func() {
			ui.Column().Style(s.Gap(gapValue(props["gap"], spaceXS))).Children(func() {
				rc.children(n, depth)
			})
		})
	})
}

// ── rule / spacer ───────────────────────────────────────────────────────────

func (rc *renderContext) ruleView(n *Node) {
	label := textProp(n.Props, "label", "text")
	el := ui.Row().Style(styleFor(n, rowCenterStyle), s.Gap(spaceSM))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() {
		if label == nil || plainText(label) == "" {
			ui.Box().Style(s.Grow(1), s.Height(1), s.Background(s.Palette.Border))
			return
		}
		ui.Box().Style(s.Grow(1), s.Height(1), s.Background(s.Palette.Border))
		ui.Text(plainText(label)).Style(s.Of(smallMutedStyle, s.NoWrap(true)))
		ui.Box().Style(s.Grow(1), s.Height(1), s.Background(s.Palette.Border))
	})
}

func (rc *renderContext) spacerView(n *Node) {
	size := spaceMD
	switch asString(n.Props["size"]) {
	case "none":
		size = spaceNone
	case "xs":
		size = spaceXS
	case "sm":
		size = spaceSM
	case "md":
		size = spaceMD
	case "lg":
		size = spaceLG
	}
	if f, ok := asNumber(n.Props["size"]); ok && f >= 0 {
		size = int(f)
	}
	el := ui.Box().Style(styleFor(n, s.Of(s.Width(float32(size)), s.Height(float32(size)), s.NoShrink(true))))
	rc.applyNodeMeta(n, el, "", true)
}

// ── split / scroll / carousel ───────────────────────────────────────────────

func (rc *renderContext) splitView(n *Node, depth int) {
	props := n.Props
	_, hasRatio := asNumber(props["ratio"])
	_, hasPercent := asNumber(props["percent"])
	_, hasSize := asNumber(props["size"])
	orientation := asString(props["orientation"])
	if orientation == "" {
		orientation = asString(props["direction"])
	}
	if orientation == "" {
		orientation = asString(props["dir"])
	}
	explicit := hasRatio || hasPercent || hasSize || orientation != "" || asBoolOr(props["split"], false)
	if explicit && len(n.Children) >= 2 {
		vertical := orientation == "vertical" || orientation == "col" || orientation == "column"
		initial := float32(50)
		if hasPercent {
			initial = float32(numOr(props["percent"], 50))
		} else if r, ok := asNumber(props["ratio"]); ok {
			if r <= 1 {
				initial = float32(r * 100)
			} else {
				initial = float32(r)
			}
		} else if sz, ok := asNumber(props["size"]); ok {
			initial = float32(sz)
		}
		sizeSig := rc.loc.Size("split:"+n.ID, initial)
		first, second := n.Children[0], n.Children[1]
		var sp *ui.SplitElement
		if vertical {
			if hasSize && !hasPercent && !hasRatio {
				sp = ui.SplitVertical(sizeSig, func() { rc.node(first, depth+1) }, func() { rc.node(second, depth+1) })
			} else {
				sp = ui.SplitVerticalPercent(sizeSig, func() { rc.node(first, depth+1) }, func() { rc.node(second, depth+1) })
			}
		} else if hasSize && !hasPercent && !hasRatio {
			sp = ui.Split(sizeSig, func() { rc.node(first, depth+1) }, func() { rc.node(second, depth+1) })
		} else {
			sp = ui.SplitPercent(sizeSig, func() { rc.node(first, depth+1) }, func() { rc.node(second, depth+1) })
		}
		sp.Style(styleFor(n, s.Of(s.Width(s.Fill), s.MinHeight(80))))
		if len(n.Children) > 2 {
			ui.Column().Style(s.Gap(spaceSM)).Children(func() {
				for _, c := range n.Children[2:] {
					rc.node(c, depth+1)
				}
			})
		}
		return
	}
	horizontal := orientation == "horizontal" || orientation == "row"
	el := ui.Column().Style(styleFor(n, s.Of(s.Direction(s.Vertical), s.Gap(gapValue(props["gap"], spaceSM)))))
	if horizontal {
		el = ui.Row().Style(styleFor(n, s.Of(s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(gapValue(props["gap"], spaceSM)))))
	}
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() { rc.children(n, depth) })
}

func (rc *renderContext) scrollView(n *Node, depth int) {
	props := n.Props
	base := s.Of(s.Overflow(s.Scroll), s.Gap(gapValue(props["gap"], spaceSM)))
	if h, ok := sizeValue(props["height"]); ok {
		base = s.Of(base, s.Height(h))
	} else if h, ok := extentValue(props["height"]); ok {
		base = s.Of(base, s.Height(h))
	}
	if mh, ok := extentValue(props["maxHeight"]); ok {
		base = s.Of(base, s.MaxHeight(mh))
	}
	el := ui.ScrollView().Style(styleFor(n, base))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() { rc.children(n, depth) })
}

func (rc *renderContext) carouselView(n *Node, depth int) {
	props := n.Props
	items := asArray(props["items"])
	active := asString(props["active"])
	el := ui.Row().Style(styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(gapValue(props["gap"], spaceMD)),
		s.Overflow(s.ScrollX), s.Padding(spaceXS, 0),
	)))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() {
		if len(items) > 0 {
			for i, raw := range items {
				rec := asRecord(raw)
				id := ""
				title := ""
				detail := ""
				if rec == nil {
					id = asString(raw)
					title = id
				} else {
					id = firstString(rec["id"], rec["label"], rec["title"], fmt.Sprint(i))
					title = firstString(rec["title"], rec["label"], rec["text"], id)
					detail = firstString(rec["detail"], rec["sub"])
				}
				card := ui.Column().Style(
					s.Gap(spaceXS), s.Padding(spaceSM), s.MinWidth(140), s.MaxWidth(260),
					s.Radius(radiusMD), s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
				)
				if active == id {
					card = card.Style(s.BorderColor(s.Palette.Accent))
				}
				card.Children(func() {
					ui.Text(title).Style(strongTextStyle)
					if detail != "" {
						ui.Text(detail).Style(mutedTextStyle)
					}
				})
				_ = card
			}
			return
		}
		rc.children(n, depth)
	})
}

// ── status / block / empty / message ────────────────────────────────────────

func (rc *renderContext) statusView(n *Node, depth int) {
	props := n.Props
	base := s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS), s.Padding(spaceXS, spaceSM))
	if !asBoolOr(props["transparent"], false) {
		base = s.Of(base, s.Radius(radiusMD), s.Background(s.Palette.Surface))
	}
	el := ui.Column().Style(styleFor(n, base)).Role(ui.RoleStatus)
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() {
		if len(n.Children) == 0 {
			if t := nodeText(n); t != nil && plainText(t) != "" {
				rc.richText(t, baseTextStyle)
				return
			}
		}
		rc.children(n, depth)
	})
}

func (rc *renderContext) blockView(n *Node, depth int) {
	el := ui.Column().Style(styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(gapValue(n.Props["gap"], spaceSM)))))
	el = rc.applyNodeMeta(n, el, "", true)
	el.Children(func() { rc.children(n, depth) })
}

func (rc *renderContext) emptyView(n *Node, depth int) {
	props := n.Props
	el := ui.Column().Style(styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.Center), s.Gap(spaceXS),
		s.Padding(spaceMD), s.Radius(radiusMD),
		s.BorderWidth(1), s.BorderStyle(s.Dashed), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, "empty", true)
	el.Children(func() {
		if len(n.Children) > 0 {
			rc.children(n, depth)
			return
		}
		label := plainText(textProp(props, "text", "label"))
		if label == "" {
			label = "Empty"
		}
		ui.Text(label).Style(s.Of(mutedTextStyle, s.TextAlign(s.Center)))
	})
}

func (rc *renderContext) messageView(n *Node, depth int) {
	props := n.Props
	author := asString(props["author"])
	tm := asString(props["time"])
	status := asString(props["status"])
	el := ui.Column().Style(styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusLG),
		s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	if tone := asString(props["tone"]); tone != "" {
		el = el.Style(s.BorderColor(toneBorder(toneOf(tone))))
	}
	el = rc.applyNodeMeta(n, el, author, true)
	el.Children(func() {
		if author != "" || tm != "" {
			ui.Row().Style(rowCenterStyle).Children(func() {
				if author != "" {
					ui.Text(author).Style(strongTextStyle)
				}
				if tm != "" {
					ui.Text(tm).Style(smallMutedStyle)
				}
			})
		}
		ui.Column().Style(s.Gap(spaceXS)).Children(func() {
			if len(n.Children) == 0 {
				if t := nodeText(n); t != nil && plainText(t) != "" {
					rc.richText(t, baseTextStyle)
					return
				}
			}
			rc.children(n, depth)
		})
		if status != "" {
			ui.Text(status).Style(smallMutedStyle)
		}
	})
}

// ── overlay / toast ─────────────────────────────────────────────────────────

func (rc *renderContext) overlayView(n *Node, depth int) {
	props := n.Props
	modal := asBoolOr(props["modal"], false)
	head := textProp(props, "head", "title")
	closeAction := asString(props["closeAction"])
	size := asString(props["size"])
	label := firstString(plainText(head), props["aria"], props["title"], "Dialog")

	width := float32(0)
	switch size {
	case "sm":
		width = 340
	case "lg":
		width = 640
	case "full":
		width = 0
	default:
		width = 480
	}
	buildContent := func(panel ui.Element) {
		style := s.Of(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
			s.Padding(spaceMD), s.Background(s.Palette.Background),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.Radius(radiusLG),
		)
		if width > 0 && size != "full" {
			style = s.Of(style, s.MinWidth(width), s.MaxWidth(width))
		}
		if size == "full" {
			style = s.Of(style, s.Width(s.Fill))
		}
		panel.Style(style).Label(label)
		if head != nil || closeAction != "" {
			ui.Row().Style(rowCenterStyle, s.Width(s.Fill)).Children(func() {
				if head != nil {
					rc.richText(head, s.Of(strongTextStyle, s.FontSize(fontMD), s.Grow(1)))
				} else {
					ui.Box().Style(s.Grow(1))
				}
				if closeAction != "" {
					ui.Button("").Label("Close").Style(buttonQuietStyle, buttonSmallStyle, s.Padding(0, 6)).
						OnClick(func() {
							rc.emitAction(n, closeAction)
						}).Children(func() { closeIconElement() })
				}
			})
		}
		ui.Column().Style(styleFor(n, s.Of(s.Direction(s.Vertical), s.Gap(spaceSM)))).Children(func() {
			rc.children(n, depth)
		})
	}

	if modal {
		openSig := rc.loc.Bool("overlay-open:"+n.ID, true)
		first := true
		ui.Watch(openSig.Get, func(open, _ bool) {
			if first {
				first = false
				return
			}
			rc.emitToggleOpen(n, open, "")
		})
		ui.Dialog(openSig, func(panel ui.Element) {
			buildContent(panel)
		})
		return
	}
	// A non-modal overlay outside a region layer still floats over the
	// surface, centred like the layer children: an inline child would push
	// the page down and park the panel at the window's bottom edge.
	ui.Overlay(func() {
		ui.Column().Style(
			s.Position(s.Absolute), s.Left(0), s.Top(0), s.Right(0), s.Bottom(0),
			s.Align(s.Center), s.Justify(s.Center), s.Padding(spaceLG),
		).Children(func() {
			panel := ui.Column().Style(s.Of(
				s.MaxHeight(s.Percent(90)), s.MinWidth(s.Px(280)),
				s.Shadow(theme.OverlayShadow),
			))
			panel.Children(func() {
				buildContent(panel)
			})
		})
	})
}

func (rc *renderContext) toastView(n *Node) {
	props := n.Props
	text := textProp(props, "text", "label")
	sub := textProp(props, "sub", "detail")
	action := asString(props["action"])
	label := plainText(text)
	if label == "" {
		label = "Notification"
	}
	visible := rc.loc.Bool("toast-open:"+n.ID, true)
	if ttl, ok := asNumber(props["ttl"]); ok && ttl > 0 {
		c := ui.Current()
		var cancel func()
		cancel = c.After(time.Duration(ttl)*time.Millisecond, func() {
			visible.Set(false)
		})
		ui.OnCleanup(func() {
			if cancel != nil {
				cancel()
			}
		})
	}
	ui.Show(visible, func() {
		card := ui.Row().Style(styleFor(n, s.Of(
			s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
			s.Padding(spaceSM, spaceMD), s.Radius(radiusMD),
			s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(toneBorder(toneOf(props["tone"]))),
		)))
		card = rc.applyNodeMeta(n, card, label, true)
		card.Role(ui.RoleStatus)
		card.Children(func() {
			ui.Column().Style(s.Gap(2), s.Grow(1)).Children(func() {
				rc.richText(text, baseTextStyle)
				if sub != nil && plainText(sub) != "" {
					rc.richText(sub, mutedTextStyle)
				}
			})
			if action != "" {
				btnLabel := firstString(props["label"], action)
				ui.Button(btnLabel).Style(buttonSmallStyle).OnClick(func() {
					visible.Set(false)
					rc.emitAction(n, action)
				})
			}
		})
	})
}

// ── list / item ─────────────────────────────────────────────────────────────

type listItemNode struct {
	id   string
	node *Node
}

func (rc *renderContext) listView(n *Node, depth int) {
	props := n.Props
	items := make([]listItemNode, 0, len(n.Children))
	for i, child := range n.Children {
		if child == nil {
			continue
		}
		id := child.ID
		if id == "" {
			id = fmt.Sprintf("%s:%d", n.ID, i)
		}
		items = append(items, listItemNode{id: id, node: child})
	}
	if len(items) == 0 {
		el := ui.Column().Style(styleFor(n, s.Of(
			s.Direction(s.Vertical), s.Align(s.Start), s.Gap(spaceXS),
			s.Padding(spaceSM), s.Radius(radiusMD), s.Background(s.Palette.Surface),
		)))
		el = rc.applyNodeMeta(n, el, "list", true)
		el.Children(func() {
			empty := textProp(props, "empty", "text")
			if empty == nil || plainText(empty) == "" {
				ui.Text("Empty").Style(mutedTextStyle)
			} else {
				rc.richText(empty, mutedTextStyle)
			}
		})
		return
	}
	selected := asString(props["selected"])
	sel := ui.NewSignal(selected)
	base := s.Of(
		s.Direction(s.Vertical), s.Overflow(s.Scroll), s.Gap(2),
		s.Padding(spaceXS), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)
	if max := props["max"]; max != nil {
		if lines, ok := asNumber(max); ok && lines > 0 {
			base = s.Of(base, s.MaxHeight(float32(lines)*20))
		} else if rec := asRecord(max); rec != nil {
			if lines, ok := asNumber(rec["lines"]); ok && lines > 0 {
				base = s.Of(base, s.MaxHeight(float32(lines)*20))
			}
		}
	}
	if h, ok := extentValue(props["height"]); ok {
		base = s.Of(base, s.Height(h))
	}
	list := ui.List(items, func(item listItemNode) string { return item.id }, func(item listItemNode, row ui.ListRow) {
		row.Element().Style(s.Padding(spaceXS, spaceSM), s.Radius(radiusSM))
		rc.listRowContent(item.node, depth+1)
	})
	list.Style(styleFor(n, base)).
		Select(sel).
		RowLabel(func(item listItemNode) string { return listItemLabel(item.node) }).
		Label(firstString(props["aria"], props["title"], "list")).
		OnActivate(func(item listItemNode) { rc.emitActivate(n, item.id) })
	first := true
	ui.Watch(sel.Get, func(v, _ string) {
		if first {
			first = false
			return
		}
		rc.emitSelect(n, v)
	})
}

func listItemLabel(n *Node) string {
	if n == nil {
		return ""
	}
	if n.Kind == "item" {
		if s := plainText(textProp(n.Props, "label", "text")); s != "" {
			return s
		}
		if s := plainText(textProp(n.Props, "value", "detail")); s != "" {
			return s
		}
	}
	return firstString(plainText(nodeText(n)), n.Kind)
}

func (rc *renderContext) listRowContent(child *Node, depth int) {
	if child == nil {
		return
	}
	if child.Kind == "item" {
		rc.itemContent(child, depth)
		return
	}
	rc.node(child, depth)
}

func (rc *renderContext) itemContent(n *Node, depth int) {
	props := n.Props
	ui.Row().Style(rowCenterStyle, s.Width(s.Fill)).Children(func() {
		if icon := asString(props["icon"]); icon != "" {
			rc.iconGlyph(icon, "")
		}
		if label := textProp(props, "label", "text"); label != nil {
			rc.richText(label, s.Of(baseTextStyle, s.Grow(1), s.SingleLine(true)))
		} else {
			ui.Box().Style(s.Grow(1))
		}
		if detail := textProp(props, "detail", "sub"); detail != nil && plainText(detail) != "" {
			rc.richText(detail, mutedTextStyle)
		}
		if hints := asArray(props["hint"]); len(hints) > 0 {
			rc.kbdCaps(hints)
		}
		if value := textProp(props, "value"); value != nil && plainText(value) != "" {
			rc.richText(value, s.Of(monoSmallStyle, s.NoWrap(true)))
		}
	})
	if len(n.Children) > 0 {
		ui.Column().Style(s.Gap(spaceXS), s.PaddingLeft(spaceSM)).Children(func() {
			rc.children(n, depth)
		})
	}
}

func (rc *renderContext) itemView(n *Node, depth int) {
	props := n.Props
	objs := ui.Row().Style(styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusSM),
		s.Background(s.Palette.Background),
	)))
	if asBoolOr(props["selected"], false) {
		objs = objs.Style(s.Background(s.Palette.SurfacePressed))
	}
	if asBoolOr(props["disabled"], false) {
		objs = objs.Style(s.Opacity(0.55))
	}
	objs = rc.applyNodeMeta(n, objs, listItemLabel(n), true)
	objs.Children(func() { rc.itemContent(n, depth) })
}

// ── tabs / table / tree ─────────────────────────────────────────────────────

type tabItem struct {
	id    string
	label any
	plain string
}

func parseTabs(props map[string]any) []tabItem {
	arr := asArray(props["items"])
	out := make([]tabItem, 0, len(arr))
	for i, raw := range arr {
		rec := asRecord(raw)
		if rec == nil {
			label := asString(raw)
			out = append(out, tabItem{id: label, label: label, plain: label})
			continue
		}
		id := firstString(rec["id"], fmt.Sprint(i))
		label := textProp(rec, "label", "text", "title")
		if label == nil {
			label = id
		}
		out = append(out, tabItem{id: id, label: label, plain: plainText(label)})
	}
	return out
}

func (rc *renderContext) tabsView(n *Node) {
	props := n.Props
	items := parseTabs(props)
	if len(items) == 0 {
		if len(n.Children) > 0 {
			ui.Row().Style(styleFor(n, rowCenterStyle)).Children(func() { rc.children(n, 0) })
			return
		}
		return
	}
	active := asString(props["active"])
	activeIdx := -1
	allPlain := true
	labels := make([]string, len(items))
	for i, it := range items {
		if it.id == active {
			activeIdx = i
		}
		labels[i] = it.plain
		if _, isStr := it.label.(string); !isStr {
			allPlain = false
		}
	}
	segmented := asString(props["variant"]) == "segmented"
	var el ui.Element
	if allPlain && activeIdx >= 0 && len(items) > 0 {
		// Native MyGo tabs/segmented carry keyboard navigation and selection.
		idx := ui.NewSignal(activeIdx)
		if segmented {
			ch := ui.Segmented(idx, labels...)
			ch.Style(styleFor(n, s.Of()))
			ch.OnChange(func() {
				i := idx.Peek()
				if i >= 0 && i < len(items) {
					rc.emitSelect(n, items[i].id)
				}
			})
			el = ch.Element
		} else {
			ch := ui.Tabs(idx, labels...)
			ch.Style(styleFor(n, s.Of()))
			ch.OnChange(func() {
				i := idx.Peek()
				if i >= 0 && i < len(items) {
					rc.emitSelect(n, items[i].id)
				}
			})
			el = ch.Element
		}
		el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "tabs"), false)
		return
	}
	row := ui.Row().Style(styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.NoShrink(true),
	)))
	row = rc.applyNodeMeta(n, row, firstString(props["aria"], props["title"], "tabs"), false)
	row.Children(func() {
		for i, it := range items {
			selected := it.id == active || (active == "" && i == 0 && false)
			btn := ui.Button("").Label(it.plain)
			if selected {
				btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
			} else {
				btn = btn.Style(buttonQuietStyle, s.TextColor(s.Palette.TextMuted))
			}
			if segmented {
				btn = btn.Style(buttonSmallStyle)
			}
			btn.OnClick(func() { rc.emitSelect(n, it.id) })
			btn.Children(func() { rc.richText(it.label, s.Attr{}) })
		}
	})
	el = row
	_ = el
}

type tableColumn struct {
	id    string
	head  any
	align s.Alignment
	trunc string
	width float32
	aria  string
}

func (rc *renderContext) tableView(n *Node) {
	props := n.Props
	colsRaw := asArray(props["cols"])
	rowsRaw := asArray(props["rows"])
	cols := make([]tableColumn, 0, len(colsRaw))
	for i, raw := range colsRaw {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		col := tableColumn{
			id:    firstString(rec["id"], fmt.Sprint(i)),
			head:  textProp(rec, "head", "label", "title"),
			align: alignValue(rec["align"], s.Start),
			trunc: asString(rec["truncate"]),
		}
		if w, ok := asNumber(rec["width"]); ok && w > 0 {
			col.width = float32(w)
		}
		cols = append(cols, col)
	}
	wrapper := ui.Column().Style(styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(0),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.Radius(radiusMD),
		s.Background(s.Palette.Background), s.Overflow(s.ScrollX),
	))).Role(ui.RoleTable)
	wrapper = rc.applyNodeMeta(n, wrapper, firstString(props["aria"], props["title"], "table"), true)
	wrapper.Children(func() {
		if len(cols) == 0 {
			ui.Text("Empty").Style(s.Of(mutedTextStyle, s.Padding(spaceSM)))
			return
		}
		// Header row.
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Stretch), s.Background(s.Palette.Surface),
			s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border)).Role(ui.RoleRow).Children(func() {
			for _, col := range cols {
				cell := ui.Box().Style(s.Padding(spaceXS, spaceSM), s.MinWidth(s.Px(0))).Role(ui.RoleColumnHeader)
				if col.width > 0 {
					cell = cell.Style(s.Width(col.width), s.NoShrink(true))
				} else {
					cell = cell.Style(s.Grow(1), s.Basis(s.Px(0)))
				}
				cell.Children(func() {
					if col.head != nil {
						rc.richText(col.head, s.Of(smallMutedStyle, s.FontWeight(s.Semibold), textAlignAttr(col.align)))
					} else {
						ui.Text(" ").Style(smallMutedStyle)
					}
				})
			}
		})
		if len(rowsRaw) == 0 {
			ui.Text("Empty").Style(s.Of(mutedTextStyle, s.Padding(spaceSM)))
			return
		}
		for ri, rawRow := range rowsRaw {
			rec := asRecord(rawRow)
			cells := asRecord(nil)
			if rec != nil {
				cells = asRecord(rec["cells"])
			}
			row := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Stretch),
				s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border)).Role(ui.RoleRow)
			if ri == len(rowsRaw)-1 {
				row = row.Style(s.BorderWidth(0))
			}
			row.Children(func() {
				for _, col := range cols {
					var val any
					if cells != nil {
						val = cells[col.id]
					}
					cell := ui.Box().Style(s.Padding(spaceXS, spaceSM), s.MinWidth(s.Px(0))).Role(ui.RoleCell)
					if col.width > 0 {
						cell = cell.Style(s.Width(col.width), s.NoShrink(true))
					} else {
						cell = cell.Style(s.Grow(1), s.Basis(s.Px(0)))
					}
					cell.Children(func() {
						if val == nil {
							ui.Text("").Style(baseTextStyle)
							return
						}
						base := s.Of(baseTextStyle, textAlignAttr(col.align))
						if col.trunc != "" {
							base = s.Of(base, s.SingleLine(true))
						}
						rc.richText(val, base)
					})
				}
			})
		}
	})
}

func textAlignAttr(a s.Alignment) s.Attr {
	switch a {
	case s.Center:
		return s.TextAlign(s.Center)
	case s.End:
		return s.TextAlign(s.End)
	default:
		return s.TextAlign(s.Start)
	}
}

type treeNode struct {
	id    string
	label any
	icon  string
	open  bool
	title string
	kids  []*treeNode
}

func parseTreeNodes(raw any, prefix string) []*treeNode {
	arr := asArray(raw)
	out := make([]*treeNode, 0, len(arr))
	for i, item := range arr {
		rec := asRecord(item)
		if rec == nil {
			label := asString(item)
			out = append(out, &treeNode{id: fmt.Sprintf("%s-%d", prefix, i), label: label})
			continue
		}
		id := asString(rec["id"])
		if id == "" {
			id = fmt.Sprintf("%s-%d", prefix, i)
		}
		node := &treeNode{
			id:    id,
			label: textProp(rec, "label", "text", "title"),
			icon:  asString(rec["icon"]),
			open:  asBoolOr(rec["open"], false),
			title: asString(rec["title"]),
		}
		if node.label == nil {
			node.label = id
		}
		if kids := rec["children"]; kids != nil {
			node.kids = parseTreeNodes(kids, id)
		}
		out = append(out, node)
	}
	return out
}

func collectOpenKeys(nodes []*treeNode, out *[]string) {
	for _, nd := range nodes {
		if nd.open || len(nd.kids) > 0 && nd.open {
			*out = append(*out, nd.id)
		}
		collectOpenKeys(nd.kids, out)
	}
}

func (rc *renderContext) treeView(n *Node) {
	roots := parseTreeNodes(n.Props["nodes"], n.ID)
	if len(roots) == 0 {
		if len(n.Children) > 0 {
			ui.Column().Style(styleFor(n, s.Gap(spaceXS))).Children(func() { rc.children(n, 0) })
			return
		}
		ui.Text("Empty").Style(mutedTextStyle)
		return
	}
	var initial []string
	collectOpenKeys(roots, &initial)
	expanded := ui.NewSet[string](initial...)
	last := append([]string(nil), initial...)
	slices.Sort(last)
	first := true
	ui.WatchFunc(func() []string {
		keys := expanded.Keys()
		slices.Sort(keys)
		return keys
	}, func(cur, _ []string) {
		if first {
			first = false
			return
		}
		prevSet := make(map[string]bool, len(last))
		for _, k := range last {
			prevSet[k] = true
		}
		curSet := make(map[string]bool, len(cur))
		for _, k := range cur {
			curSet[k] = true
		}
		for _, k := range cur {
			if !prevSet[k] {
				rc.emitToggleOpen(n, true, k)
			}
		}
		for _, k := range last {
			if !curSet[k] {
				rc.emitToggleOpen(n, false, k)
			}
		}
		last = append([]string(nil), cur...)
	}, slices.Equal)

	children := func(t *treeNode) []*treeNode { return t.kids }
	labelOf := func(t *treeNode) string {
		if s := plainText(t.label); s != "" {
			return s
		}
		return t.id
	}
	base := s.Of(
		s.Direction(s.Vertical), s.Overflow(s.Scroll), s.Gap(2),
		s.Padding(spaceXS), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)
	if h, ok := extentValue(n.Props["height"]); ok {
		base = s.Of(base, s.Height(h))
	}
	tree := ui.TreeBase(roots, func(t *treeNode) string { return t.id }, children, func(t *treeNode, r ui.TreeRow) {
		row := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
			s.Padding(2, spaceXS), s.PaddingLeft(float32(4+r.Depth()*16)), s.Radius(radiusSM), s.Width(s.Fill))
		if t.title != "" {
			row = row.Tooltip(t.title)
		}
		if r.HasChildren() {
			row = row.Focusable().Role(ui.RoleButton).OnClick(func() { r.Toggle() })
		}
		row.Children(func() {
			if r.HasChildren() {
				ui.ButtonBase().Label("toggle "+labelOf(t)).Style(
					s.Padding(0, 2), s.Width(18), s.NoShrink(true), s.TextColor(s.Palette.TextMuted),
				).OnClick(func() { r.Toggle() }).Children(func() {
					disclosureElement(func() bool { return r.Expanded() })
				})
			} else {
				ui.Box().Style(s.Width(18), s.NoShrink(true))
			}
			if t.icon != "" {
				ui.Text(t.icon).Style(monoSmallStyle)
			}
			rc.richText(t.label, s.Of(baseTextStyle, s.SingleLine(true)))
		})
	})
	tree.Style(styleFor(n, base)).
		Expanded(expanded).
		RowLabel(func(t *treeNode) string { return labelOf(t) }).
		Label(firstString(n.Props["aria"], n.Props["title"], "tree"))
}

// ── buttons / menu ──────────────────────────────────────────────────────────

func (rc *renderContext) buttonsView(n *Node, depth int) {
	props := n.Props
	variant := asString(props["variant"])
	gap := gapValue(props["gap"], spaceSM)
	base := s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(gap))
	switch variant {
	case "joined":
		base = s.Of(base, s.Gap(0))
	case "split":
		base = s.Of(base, s.Justify(s.SpaceBetween), s.Width(s.Fill))
	case "toolbar":
		base = s.Of(base, s.Padding(spaceXS), s.Radius(radiusMD), s.Background(s.Palette.Surface),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border))
	}
	if asBoolOr(props["wrap"], false) {
		base = s.Of(base, s.Wrap(true))
	}
	el := ui.Row().Style(styleFor(n, base)).Role(ui.RoleGroup)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], props["label"], "buttons"), false)
	el.Children(func() {
		items := asArray(props["items"])
		if len(n.Children) == 0 && len(items) > 0 {
			rc.renderItemButtons(n, items, true)
			return
		}
		rc.children(n, depth)
	})
}

func (rc *renderContext) renderItemButtons(owner *Node, items []any, horizontal bool) {
	for i, raw := range items {
		rec := asRecord(raw)
		id, label, icon := "", "", ""
		active, disabled := false, false
		if rec == nil {
			id, label = asString(raw), asString(raw)
		} else {
			id = firstString(rec["id"], rec["value"], rec["label"], fmt.Sprint(i))
			label = firstString(rec["label"], rec["text"], rec["title"], id)
			icon = asString(rec["icon"])
			active = asBoolOr(rec["active"], asBoolOr(rec["on"], asBoolOr(rec["selected"], false)))
			disabled = asBoolOr(rec["disabled"], false)
		}
		btn := ui.Button("").Label(label)
		if icon != "" {
			btn.Style(buttonQuietStyle)
		}
		if active {
			btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
		} else {
			btn = btn.Style(buttonQuietStyle)
		}
		if horizontal && !active && asString(rec["variant"]) == "" {
			btn = btn.Style(s.Padding(4, 10))
		}
		if disabled {
			btn = btn.Disabled(true)
		} else {
			act := ""
			if rec != nil {
				act = actionProp(rec, "click")
			}
			btn.OnClick(func() {
				if act != "" {
					rc.emitAction(owner, act)
					return
				}
				rc.emitSelect(owner, id)
			})
		}
		btn.Children(func() {
			if icon != "" {
				rc.iconGlyph(icon, "")
			}
			ui.Text(label)
		})
	}
}

type menuRow struct {
	header    string
	isSep     bool
	id        string
	label     string
	icon      string
	keys      []string
	detail    string
	checked   *bool
	radio     bool
	disabled  bool
	disReason string
	danger    bool
	items     []any
}

func parseMenuRows(raw any) []menuRow {
	arr := asArray(raw)
	out := make([]menuRow, 0, len(arr))
	for i, item := range arr {
		if str, ok := item.(string); ok {
			if str == "-" {
				out = append(out, menuRow{isSep: true})
			} else {
				out = append(out, menuRow{id: str, label: str})
			}
			continue
		}
		rec := asRecord(item)
		if rec == nil {
			continue
		}
		row := menuRow{
			header: asString(rec["header"]),
			id:     firstString(rec["id"], ""),
			label:  firstString(rec["label"], rec["id"], rec["header"]),
			icon:   asString(rec["icon"]),
			detail: asString(rec["detail"]),
			radio:  rec["radio"] != nil,
			danger: asBoolOr(rec["danger"], false),
			items:  asArray(rec["items"]),
		}
		if row.id == "" && row.header == "" {
			row.id = fmt.Sprint(i)
		}
		if row.label == "" {
			row.label = row.id
		}
		if keys := rec["keys"]; keys != nil {
			if str, ok := keys.(string); ok {
				row.keys = []string{str}
			} else {
				for _, k := range asArray(keys) {
					if ks := asString(k); ks != "" {
						row.keys = append(row.keys, ks)
					}
				}
			}
		}
		if chk, ok := asBool(rec["checked"]); ok {
			v := chk
			row.checked = &v
		}
		if dis, ok := asBool(rec["disabled"]); ok {
			row.disabled = dis
		} else if reason := asString(rec["disabled"]); reason != "" {
			row.disabled = true
			row.disReason = reason
		}
		out = append(out, row)
	}
	return out
}

func (rc *renderContext) menuView(n *Node) {
	props := n.Props
	triggerText := asString(props["text"])
	triggerIcon := asString(props["icon"])
	disabledReason := asString(props["disabled"])
	disabled := asBoolOr(props["disabled"], false) || disabledReason != ""
	controlledOpen, hasOpen := asBool(props["open"])
	openSig := rc.loc.Bool("menu-open:"+n.ID, hasOpen && controlledOpen)

	triggerLabel := firstString(props["aria"], props["title"], triggerText, triggerIcon, "menu")
	trigger := ui.Button("").Label(triggerLabel).Style(buttonQuietStyle, buttonSmallStyle)
	variant := asString(props["trigger"])
	switch variant {
	case "primary":
		trigger = ui.Button("").Label(triggerLabel).Style(buttonPrimaryStyle, buttonSmallStyle)
	case "default":
		trigger = ui.Button("").Label(triggerLabel).Style(buttonSmallStyle)
	}
	if disabled {
		trigger = trigger.Disabled(true)
		if disabledReason != "" {
			trigger = trigger.Tooltip(disabledReason)
		}
	} else {
		trigger.OnClick(func() {
			next := !openSig.Peek()
			openSig.Set(next)
			rc.emitToggleOpen(n, next, "")
		})
	}
	trigger.Children(func() {
		if triggerIcon != "" {
			rc.iconGlyph(triggerIcon, "")
		}
		if triggerText != "" {
			ui.Text(triggerText)
		} else if triggerIcon == "" {
			ui.Text("…")
		}
		if asBoolOr(props["caret"], false) {
			ui.Text("⌄").Style(smallMutedStyle)
		}
	})
	_ = trigger

	rows := parseMenuRows(props["items"])
	ui.Popover(trigger, openSig, func(panel ui.Element) {
		panel.Style(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.MinWidth(200), s.MaxWidth(360),
			s.Padding(spaceXS), s.Radius(radiusLG), s.Background(theme.OverlayBg),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border),
			s.Shadow(theme.OverlayShadow),
		).Role(ui.RoleMenu)
		active := asString(props["active"])
		rc.renderMenuRows(n, rows, active, 0)
	}, ui.Placement{Side: ui.SideBottom, Align: s.Start, Offset: 4})
}

func (rc *renderContext) renderMenuRows(owner *Node, rows []menuRow, active string, nest int) {
	for _, row := range rows {
		if row.isSep || row.header == "-" {
			ui.Divider().Style(s.Margin(spaceXS, 0))
			continue
		}
		if row.header != "" {
			ui.Text(row.header).Style(s.Of(smallMutedStyle, s.Padding(spaceXS, spaceSM)))
			continue
		}
		label := row.label
		btnStyle := s.Of(
			s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Start), s.Gap(spaceSM),
			s.Padding(spaceXS, spaceSM), s.Radius(radiusSM), s.Width(s.Fill), s.NoWrap(true), s.FontSize(fontMD),
			s.Background(s.Palette.Background), s.BorderWidth(0), s.TextColor(s.Palette.Text),
			s.Hover(s.Background(s.Palette.SurfaceHover)),
		)
		if row.id != "" && row.id == active {
			btnStyle = s.Of(btnStyle, s.Background(s.Palette.SurfacePressed))
		}
		if row.danger {
			btnStyle = s.Of(btnStyle, s.TextColor(s.Palette.Danger))
		}
		btn := ui.Button("").Label(label).Style(btnStyle)
		if row.disabled {
			btn = btn.Disabled(true)
			if row.disReason != "" {
				btn = btn.Tooltip(row.disReason)
			}
		}
		btn.Children(func() {
			if row.icon != "" {
				rc.iconGlyph(row.icon, "")
			}
			if row.checked != nil || row.radio {
				mark := ""
				if row.checked != nil && *row.checked {
					mark = "✓"
				} else if row.radio && row.checked == nil {
					mark = ""
				}
				if row.radio && row.checked != nil && *row.checked {
					mark = "●"
				}
				ui.Text(mark).Style(s.Of(smallMutedStyle, s.Width(12)))
			}
			ui.Text(label).Style(s.Of(s.Grow(1), s.SingleLine(true)))
			if row.detail != "" {
				ui.Text(row.detail).Style(smallMutedStyle)
			}
			if len(row.keys) > 0 {
				rc.kbdCaps(row.keys)
			}
			if len(row.items) > 0 {
				chevronRightElement()
			}
		})
		if !row.disabled {
			if len(row.items) > 0 {
				subKey := "menu-sub:" + owner.ID + ":" + row.id
				subOpen := rc.loc.Bool(subKey, false)
				btn.OnClick(func() {
					next := !subOpen.Peek()
					subOpen.Set(next)
					rc.emitToggleOpen(owner, next, row.id)
				})
				// Append submenu directly below the row using Show.
				ui.Show(subOpen, func() {
					ui.Column().Style(s.Direction(s.Vertical), s.Gap(2), s.PaddingLeft(spaceMD)).Children(func() {
						rc.renderMenuRows(owner, parseMenuRows(row.items), active, nest+1)
					})
				})
			} else {
				btn.OnClick(func() {
					if row.id == "" {
						return
					}
					var checked *bool
					if row.checked != nil {
						v := !*row.checked
						checked = &v
					} else if row.radio {
						v := true
						checked = &v
					}
					rc.emitActionChecked(owner, row.id, "", checked)
					openSig := rc.loc.Bool("menu-open:"+owner.ID, false)
					openSig.Set(false)
					rc.emitToggleOpen(owner, false, "")
				})
			}
		}
		_ = nest
		_ = label
	}
}

// ── menubar / nav / breadcrumb / pager ──────────────────────────────────────

func (rc *renderContext) menubarView(n *Node, depth int) {
	props := n.Props
	el := ui.Row().Style(styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
		s.Padding(spaceXS, spaceSM), s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 1, 0), s.BorderColor(s.Palette.Border),
	))).Role(ui.RoleMenuBar)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "menu bar"), false)
	el.Children(func() {
		if items := asArray(props["items"]); len(items) > 0 && len(n.Children) == 0 {
			rc.renderItemButtons(n, items, true)
			return
		}
		rc.children(n, depth)
	})
}

func (rc *renderContext) navView(n *Node, depth int) {
	props := n.Props
	dir := firstString(props["direction"], props["orientation"])
	horizontal := dir == "horizontal" || dir == "row"
	base := s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.Padding(spaceXS))
	if horizontal {
		base = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Padding(spaceXS))
	}
	el := ui.Column().Style(styleFor(n, base)).Role(ui.RoleNavigation)
	if horizontal {
		el = ui.Row().Style(styleFor(n, base)).Role(ui.RoleNavigation)
	}
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "navigation"), false)
	el.Children(func() {
		if items := asArray(props["items"]); len(items) > 0 && len(n.Children) == 0 {
			for i, raw := range items {
				rec := asRecord(raw)
				id, label, icon := "", "", ""
				active, disabled := false, false
				if rec == nil {
					id, label = asString(raw), asString(raw)
				} else {
					id = firstString(rec["id"], rec["value"], rec["label"], fmt.Sprint(i))
					label = firstString(rec["label"], rec["text"], rec["title"], id)
					icon = asString(rec["icon"])
					active = asBoolOr(rec["active"], asBoolOr(rec["on"], asBoolOr(rec["selected"], false)))
					disabled = asBoolOr(rec["disabled"], false)
				}
				btn := ui.Button("").Label(label).Style(buttonQuietStyle)
				if active {
					btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
				}
				if disabled {
					btn = btn.Disabled(true)
				} else {
					act := ""
					if rec != nil {
						act = actionProp(rec, "click")
					}
					btn.OnClick(func() {
						if act != "" {
							rc.emitAction(n, act)
							return
						}
						rc.emitSelect(n, id)
					})
				}
				btn.Children(func() {
					if icon != "" {
						rc.iconGlyph(icon, "")
					}
					ui.Text(label)
				})
			}
			return
		}
		rc.children(n, depth)
	})
}

func (rc *renderContext) breadcrumbView(n *Node) {
	props := n.Props
	items := asArray(props["items"])
	el := ui.Row().Style(styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusSM), s.Background(s.Palette.Surface),
	))).Role(ui.RoleNavigation)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "breadcrumb"), false)
	el.Children(func() {
		if len(items) == 0 {
			rc.children(n, 0)
			return
		}
		for i, raw := range items {
			rec := asRecord(raw)
			id, label := "", ""
			if rec == nil {
				id, label = asString(raw), asString(raw)
			} else {
				id = firstString(rec["id"], rec["value"], rec["label"], fmt.Sprint(i))
				label = firstString(rec["label"], rec["text"], rec["title"], id)
			}
			last := i == len(items)-1
			if last {
				ui.Text(label).Style(s.Of(strongTextStyle, s.SingleLine(true)))
			} else {
				ui.Text(label).Style(s.Of(mutedTextStyle, s.Cursor(s.CursorPointer), s.Hover(s.TextColor(s.Palette.Text)))).
					Focusable().Role(ui.RoleLink).OnClick(func() { rc.emitSelect(n, id) })
				chevronRightElement()
			}
		}
	})
}

func (rc *renderContext) pagerView(n *Node, depth int) {
	props := n.Props
	items := asArray(props["items"])
	el := ui.Row().Style(styleFor(n, rowCenterStyle)).Role(ui.RoleGroup)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "pager"), false)
	el.Children(func() {
		if len(n.Children) > 0 {
			rc.children(n, depth)
			return
		}
		if len(items) > 0 {
			rc.renderItemButtons(n, items, true)
			return
		}
		page, hasPage := asNumber(props["page"])
		total, hasTotal := asNumber(props["total"])
		if hasPage || hasTotal {
			prevAct := actionProp(props, "prev")
			nextAct := actionProp(props, "next")
			ui.Button("‹ Prev").Style(buttonSmallStyle).Disabled(page <= 1 && hasPage).OnClick(func() {
				if prevAct != "" {
					rc.emitAction(n, prevAct)
				} else {
					rc.emitActionChecked(n, "prev", "", nil)
				}
			})
			label := ""
			if hasPage && hasTotal {
				label = fmt.Sprintf("%d / %d", int(page), int(total))
			} else if hasPage {
				label = fmt.Sprintf("%d", int(page))
			} else {
				label = fmt.Sprintf("%d", int(total))
			}
			ui.Text(label).Style(s.Of(mutedTextStyle, s.NoWrap(true)))
			ui.Button("Next ›").Style(buttonSmallStyle).Disabled(hasPage && hasTotal && page >= total).OnClick(func() {
				if nextAct != "" {
					rc.emitAction(n, nextAct)
				} else {
					rc.emitActionChecked(n, "next", "", nil)
				}
			})
		}
	})
}

// ── calendar / date ─────────────────────────────────────────────────────────

func (rc *renderContext) calendarView(n *Node) {
	props := n.Props
	dateProp := textProp(props, "date", "value")
	if dateProp == nil {
		if t := textProp(props, "text", "spans", "label"); t != nil {
			el := rc.richText(t, styleFor(n, baseTextStyle))
			rc.applyNodeMeta(n, el, plainText(t), true)
			return
		}
		dateProp = textProp(props, "month")
	}
	t, ok := parseDateValue(dateProp)
	if !ok {
		t = time.Now()
	}
	dateSig := ui.NewSignal(t)
	cal := ui.Calendar(dateSig).Style(styleFor(n, s.Of(
		s.Padding(spaceSM), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	cal.Label(firstString(props["aria"], props["title"], "calendar"))
	cal.OnChoose(func(day time.Time) {
		rc.emitChange(n, firstString(props["item"], props["name"], "date"), day.Format("2006-01-02"))
	})
	_ = cal
}

func (rc *renderContext) dateView(n *Node) {
	props := n.Props
	dateProp := textProp(props, "date", "value")
	if dateProp == nil {
		if t := textProp(props, "text", "spans", "label"); t != nil {
			el := rc.richText(t, styleFor(n, baseTextStyle))
			rc.applyNodeMeta(n, el, plainText(t), true)
			return
		}
		return
	}
	t, ok := parseDateValue(dateProp)
	if !ok {
		el := rc.richText(fmt.Sprint(dateProp), styleFor(n, baseTextStyle))
		rc.applyNodeMeta(n, el, "", true)
		return
	}
	dateSig := ui.NewSignal(t)
	field := ui.DateInput(dateSig).Style(styleFor(n, s.Of(s.MinWidth(180))))
	field = rc.applyNodeMeta(n, field, firstString(props["aria"], props["title"], props["label"], "date"), false)
	first := true
	ui.Watch(dateSig.Get, func(cur, _ time.Time) {
		if first {
			first = false
			return
		}
		rc.emitChange(n, firstString(props["item"], props["name"], "date"), cur.Format("2006-01-02"))
	})
}

// ── el (safe semantic HTML subset) ──────────────────────────────────────────

func (rc *renderContext) elView(n *Node, depth int) {
	props := n.Props
	tag := strings.ToLower(strings.TrimSpace(asString(props["tag"])))
	if tag == "" {
		tag = "div"
	}
	attrs := asRecord(props["attrs"])
	text := asString(props["text"])
	aria := firstString(asMapVal(attrs, "aria-label"), props["aria"], props["title"])
	disabled := asBoolOr(props["disabled"], false)

	switch tag {
	case "input":
		controlType := strings.ToLower(firstString(asMapVal(attrs, "type"), props["type"], "text"))
		name := firstString(asMapVal(attrs, "name"), props["name"])
		checked := asBoolOr(props["checked"], asBoolOr(asMapVal(attrs, "checked"), false))
		label := firstString(aria, text, name, "input")
		if controlType == "checkbox" || controlType == "radio" {
			sig := ui.NewSignal(checked)
			var el ui.Element
			if controlType == "radio" {
				el = ui.Checkbox(sig, "").Label(label)
			} else {
				el = ui.Checkbox(sig, label)
			}
			if disabled {
				el = el.Disabled(true)
			}
			el.OnChange(func() {
				v := sig.Peek()
				rc.emit(Event{Ev: "change", ID: n.ID, Checked: &v, Name: name})
			})
			_ = el
			return
		}
		value := firstString(asMapVal(attrs, "value"), props["value"])
		valSig := ui.NewSignal(value)
		ti := ui.TextInput(valSig).Placeholder(firstString(asMapVal(attrs, "placeholder"), props["placeholder"]))
		if disabled || asBoolOr(props["readonly"], false) {
			ti = ti.ReadOnly(true)
		}
		field := ti.Label(label)
		if disabled {
			field = field.Disabled(true)
		}
		field = field.Style(styleFor(n, s.Of(s.MinWidth(140))))
		field.OnChange(func() {
			v := valSig.Peek()
			rc.emit(Event{Ev: "change", ID: n.ID, Item: name, Value: v})
		})
		_ = field
		return
	case "a":
		href := firstString(asMapVal(attrs, "href"), props["href"])
		label := firstString(text, plainText(nodeText(n)), aria, href)
		base := styleFor(n, s.Of(s.TextColor(s.Palette.Accent), s.Underline(true)))
		el := rc.linkText(label, href, base)
		if aria != "" {
			el = el.Label(aria)
		}
		return
	case "button":
		label := firstString(text, plainText(nodeText(n)), aria, "button")
		btn := ui.Button("").Label(label).Style(buttonSmallStyle)
		if disabled {
			btn = btn.Disabled(true)
		}
		btn = rc.applyNodeMeta(n, btn, label, !disabled)
		btn.Children(func() {
			if text != "" {
				ui.Text(text)
			}
			rc.children(n, depth)
		})
		return
	case "span", "p", "label", "strong", "em", "code", "small":
		base := styleFor(n, baseTextStyle)
		switch tag {
		case "strong":
			base = s.Of(base, s.FontWeight(s.Semibold))
		case "em":
			base = s.Of(base, s.Italic(true))
		case "code":
			base = s.Of(base, s.Font("monospace"), s.FontSize(fontSM), s.Background(codeBg), s.Padding(0, 3), s.Radius(3))
		case "small":
			base = s.Of(base, s.FontSize(fontSM), s.TextColor(s.Palette.TextMuted))
		}
		if len(n.Children) == 0 && text != "" {
			el := ui.Text(text).Style(base)
			rc.applyNodeMeta(n, el, aria, true)
			return
		}
		el := ui.Column().Style(base)
		el = rc.applyNodeMeta(n, el, aria, true)
		el.Children(func() {
			if text != "" {
				ui.Text(text)
			}
			rc.children(n, depth)
		})
		return
	default:
		base := styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS)))
		el := ui.Column().Style(base)
		el = rc.applyNodeMeta(n, el, aria, true)
		el.Children(func() {
			if text != "" {
				ui.Text(text).Style(baseTextStyle)
			}
			rc.children(n, depth)
		})
	}
}

func asMapVal(m map[string]any, key string) any {
	if m == nil {
		return nil
	}
	return m[key]
}
