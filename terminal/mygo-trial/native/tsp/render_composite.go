// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// ── suggestions / questions ─────────────────────────────────────────────────

func (rc *renderContext) suggestionsView(n *Node) {
	props := n.Props
	items := asArray(props["items"])
	el := ui.Row().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true),
	))).Role(ui.RoleGroup)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "suggestions"), true)
	el.Children(func() {
		for i, raw := range items {
			rec := asRecord(raw)
			id, text := "", ""
			if rec == nil {
				id, text = asString(raw), asString(raw)
			} else {
				id = firstString(rec["id"], fmt.Sprint(i))
				text = firstString(rec["text"], rec["label"], id)
			}
			if text == "" {
				continue
			}
			ui.Button(text).Style(buttonSmallStyle).Label(text).OnClick(func() {
				rc.emitSelect(n, id)
			})
		}
	})
}

func (rc *renderContext) questionsView(n *Node) {
	props := n.Props
	items := asArray(props["items"])
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
	))).Role(ui.RoleGroup)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "questions"), true)
	el.Children(func() {
		for i, raw := range items {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			qid := firstString(rec["id"], fmt.Sprint(i))
			text := firstString(plainText(textProp(rec, "question", "text", "label")), qid)
			ui.Column().Style(
				s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
				s.Padding(spaceSM, spaceMD), s.Radius(radiusMD), s.Background(s.Palette.Surface),
				s.BorderWidth(1), s.BorderColor(s.Palette.Border),
			).Children(func() {
				ui.Text(text).Style(strongTextStyle)
				options := asArray(rec["options"])
				if len(options) == 0 {
					options = asArray(rec["choices"])
				}
				if len(options) > 0 {
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Wrap(true)).Children(func() {
						for oi, rawOpt := range options {
							orec := asRecord(rawOpt)
							oid, olabel := "", ""
							if orec == nil {
								oid, olabel = asString(rawOpt), asString(rawOpt)
							} else {
								oid = firstString(orec["id"], orec["value"], orec["label"], fmt.Sprint(oi))
								olabel = firstString(plainText(textProp(orec, "label", "text", "title")), oid)
							}
							if olabel == "" {
								olabel = oid
							}
							ui.Button(olabel).Style(buttonSmallStyle).Label(olabel).OnClick(func() {
								item := oid
								if len(options) > 1 && qid != "" {
									_ = item
								}
								rc.emitSelect(n, oid)
							})
						}
					})
				}
				_ = qid
			})
		}
	})
}

// ── picker ──────────────────────────────────────────────────────────────────

type pickerItemData struct {
	id       string
	raw      map[string]any
	label    any
	detail   any
	icon     string
	dot      string
	mono     bool
	tone     Tone
	disabled bool
	disText  string
	role     string
	title    string
	markText string
	markIcon string
	markSeed string
	chips    []any
	badges   []any
	facts    map[string]any
	hits     [][2]int
	depth    int
}

type pickerScopeData struct {
	id       string
	label    any
	icon     string
	count    *float64
	disabled bool
	disText  string
	dot      string
	markText string
	markIcon string
}

type pickerColumnData struct {
	id       string
	head     string
	format   string
	min      float32
	priority float64
}

type pickerActionData struct {
	id       string
	label    string
	icon     string
	keys     []string
	primary  bool
	danger   bool
	end      bool
	on       bool
	head     bool
	disabled bool
	disText  string
}

type pickerTabData struct {
	id    string
	label any
	count *float64
}

type pickerGroupData struct {
	group string
	label any
	count *float64
}

func parseHits(raw any) [][2]int {
	var out [][2]int
	for _, h := range asArray(raw) {
		pair := asArray(h)
		if len(pair) < 2 {
			continue
		}
		a, okA := asInt(pair[0])
		b, okB := asInt(pair[1])
		if okA && okB && b > a {
			out = append(out, [2]int{a, b})
		}
	}
	return out
}

func parsePickerItems(props map[string]any) ([]*pickerItemData, map[string]*pickerItemData) {
	order := make([]string, 0)
	byID := make(map[string]*pickerItemData)
	hitsMap := asRecord(props["hits"])
	add := func(raw any) {
		rec := asRecord(raw)
		if rec == nil {
			return
		}
		id := asString(rec["id"])
		if id == "" {
			return
		}
		item := &pickerItemData{
			id:     id,
			raw:    rec,
			label:  textProp(rec, "label", "text", "title"),
			detail: textProp(rec, "detail", "sub"),
			icon:   asString(rec["icon"]),
			dot:    asString(rec["dot"]),
			mono:   asBoolOr(rec["mono"], false),
			tone:   toneOf(rec["tone"]),
			role:   asString(rec["role"]),
			title:  asString(rec["title"]),
			facts:  asRecord(rec["facts"]),
			chips:  asArray(rec["chips"]),
			badges: asArray(rec["badges"]),
			depth:  intOr(rec["depth"], 0),
		}
		if item.label == nil {
			item.label = id
		}
		if dis, ok := asBool(rec["disabled"]); ok {
			item.disabled = dis
		} else if reason := asString(rec["disabled"]); reason != "" {
			item.disabled = true
			item.disText = reason
		}
		if mark := asRecord(rec["mark"]); mark != nil {
			item.markText = asString(mark["text"])
			item.markIcon = asString(mark["icon"])
			item.markSeed = asString(mark["seed"])
		}
		if hits := parseHits(rec["hits"]); len(hits) > 0 {
			item.hits = hits
		} else if hitsMap != nil {
			item.hits = parseHits(hitsMap[id])
		}
		if _, existed := byID[id]; !existed {
			order = append(order, id)
		}
		byID[id] = item
	}
	for _, raw := range asArray(props["items"]) {
		add(raw)
	}
	for _, raw := range asArray(props["itemsAdd"]) {
		add(raw)
	}
	for _, raw := range asArray(props["itemsDel"]) {
		id := asString(raw)
		if _, ok := byID[id]; ok {
			delete(byID, id)
		}
	}
	out := make([]*pickerItemData, 0, len(order))
	for _, id := range order {
		if item, ok := byID[id]; ok {
			out = append(out, item)
		}
	}
	return out, byID
}

func parsePickerScopes(props map[string]any) []*pickerScopeData {
	var out []*pickerScopeData
	for i, raw := range asArray(props["scopes"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		sc := &pickerScopeData{
			id:    firstString(rec["id"], fmt.Sprint(i)),
			label: textProp(rec, "label", "text", "title"),
			icon:  asString(rec["icon"]),
			dot:   asString(rec["dot"]),
		}
		if sc.label == nil {
			sc.label = sc.id
		}
		if c, ok := asNumber(rec["count"]); ok {
			v := c
			sc.count = &v
		}
		if dis, ok := asBool(rec["disabled"]); ok {
			sc.disabled = dis
		} else if reason := asString(rec["disabled"]); reason != "" {
			sc.disabled = true
			sc.disText = reason
		}
		if mark := asRecord(rec["mark"]); mark != nil {
			sc.markText = asString(mark["text"])
			sc.markIcon = asString(mark["icon"])
		}
		out = append(out, sc)
	}
	return out
}

func parsePickerColumns(props map[string]any) []*pickerColumnData {
	var out []*pickerColumnData
	for i, raw := range asArray(props["columns"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		col := &pickerColumnData{
			id:     firstString(rec["id"], fmt.Sprint(i)),
			head:   asString(rec["head"]),
			format: asString(rec["format"]),
		}
		if minCh, ok := asNumber(rec["min"]); ok {
			col.min = float32(minCh * 8)
		}
		if pr, ok := asNumber(rec["priority"]); ok {
			col.priority = pr
		}
		out = append(out, col)
	}
	return out
}

func parsePickerActions(props map[string]any) []*pickerActionData {
	var out []*pickerActionData
	for i, raw := range asArray(props["actions"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		act := &pickerActionData{
			id:      firstString(rec["id"], fmt.Sprint(i)),
			label:   firstString(rec["label"], rec["id"]),
			icon:    asString(rec["icon"]),
			primary: asBoolOr(rec["primary"], false),
			danger:  asBoolOr(rec["danger"], false),
			end:     asBoolOr(rec["end"], false),
			on:      asBoolOr(rec["on"], false),
			head:    asBoolOr(rec["head"], false),
		}
		if keys := rec["keys"]; keys != nil {
			for _, k := range asArray(keys) {
				if ks := asString(k); ks != "" {
					act.keys = append(act.keys, ks)
				}
			}
		}
		if dis, ok := asBool(rec["disabled"]); ok {
			act.disabled = dis
		} else if reason := asString(rec["disabled"]); reason != "" {
			act.disabled = true
			act.disText = reason
		}
		out = append(out, act)
	}
	return out
}

func highlightHits(label any, hits [][2]int) any {
	str, ok := label.(string)
	if !ok || len(hits) == 0 {
		return label
	}
	runes := []rune(str)
	type rng struct{ a, b int }
	var ranges []rng
	for _, h := range hits {
		a, b := h[0], h[1]
		if a < 0 {
			a = 0
		}
		if b > len(runes) {
			b = len(runes)
		}
		if b > a {
			ranges = append(ranges, rng{a, b})
		}
	}
	if len(ranges) == 0 {
		return label
	}
	slices.SortFunc(ranges, func(x, y rng) int { return x.a - y.a })
	var spans []textSpan
	cur := 0
	for _, r := range ranges {
		if r.a < cur {
			continue
		}
		if r.a > cur {
			spans = append(spans, textSpan{Text: string(runes[cur:r.a])})
		}
		spans = append(spans, textSpan{Text: string(runes[r.a:r.b]), Style: "mark"})
		cur = r.b
	}
	if cur < len(runes) {
		spans = append(spans, textSpan{Text: string(runes[cur:])})
	}
	return spans
}

func (rc *renderContext) pickerAvatar(item *pickerItemData) {
	name := item.markText
	if name == "" {
		name = plainText(item.label)
	}
	glyph := iconGlyphFor(item.icon)
	if item.markIcon != "" {
		glyph = iconGlyphFor(item.markIcon)
	}
	if glyph == "" {
		words := strings.Fields(name)
		initials := ""
		if len(words) > 1 {
			for _, w := range words[:2] {
				if r := []rune(w); len(r) > 0 {
					initials += string(r[0])
				}
			}
		} else if len(words) == 1 {
			r := []rune(words[0])
			if len(r) > 2 {
				r = r[:2]
			}
			initials = string(r)
		}
		glyph = strings.ToUpper(initials)
		if glyph == "" {
			glyph = "?"
		}
	}
	ui.Box().Style(
		s.Width(22), s.Height(22), s.Radius(11), s.NoShrink(true),
		s.Align(s.Center), s.Justify(s.Center),
		s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	).Children(func() {
		ui.Text(glyph).Style(s.Of(s.FontSize(fontXS), s.FontWeight(s.Medium), s.TextColor(s.Palette.TextMuted)))
	})
}

func (rc *renderContext) pickerFact(column *pickerColumnData, value any) {
	if value == nil {
		return
	}
	if f, ok := asNumber(value); ok {
		switch column.format {
		case "bar":
			v := f
			if v < 0 {
				v = 0
			}
			if v > 1 {
				v = 1
			}
			ui.Box().Style(s.Width(48), s.Height(5), s.Radius(3), s.Background(s.Palette.Border)).Children(func() {
				ui.Box().Style(s.Width(s.Percent(float32(v*100))), s.Height(5), s.Radius(3), s.Background(s.Palette.Accent))
			})
		case "price":
			ui.Text(fmt.Sprintf("$%.2f", f)).Style(monoSmallStyle)
		case "elapsed":
			ui.Text(formatDurationMs(f, "")).Style(monoSmallStyle)
		case "time":
			ui.Text(time.UnixMilli(int64(f)).Format("15:04")).Style(monoSmallStyle)
		default:
			ui.Text(formatNumber(f)).Style(monoSmallStyle)
		}
		return
	}
	rc.richText(value, smallMutedStyle)
}

func (rc *renderContext) pickerActionButton(owner *Node, action *pickerActionData) {
	style := s.Of(buttonSmallStyle)
	switch {
	case action.primary:
		style = s.Of(buttonPrimaryStyle, buttonSmallStyle)
	case action.danger:
		style = s.Of(buttonDangerStyle, buttonSmallStyle)
	default:
		style = s.Of(buttonQuietStyle, buttonSmallStyle)
	}
	btn := ui.Button("").Label(firstString(action.label, action.id)).Style(style)
	if action.disabled {
		btn = btn.Disabled(true)
		if action.disText != "" {
			btn = btn.Tooltip(action.disText)
		}
	} else {
		btn.OnClick(func() { rc.emitAction(owner, action.id) })
	}
	btn.Children(func() {
		if action.icon != "" {
			rc.iconGlyph(action.icon, "")
		} else {
			ui.Text(action.label)
		}
		if len(action.keys) > 0 {
			rc.kbdRow(action.keys)
		}
	})
}

func (rc *renderContext) pickerItemClicked(n *Node, item *pickerItemData, selected bool) {
	if item.disabled {
		return
	}
	if selected || item.role == "zeta.resume.more" {
		rc.emitActivate(n, item.id)
	} else {
		rc.emitSelect(n, item.id)
	}
}

type pickerItemFlags struct {
	selected bool
	current  bool
}

// renderPickerItemRow creates one selectable picker row in the current parent.
func (rc *renderContext) renderPickerItemRow(n *Node, item *pickerItemData, columns []*pickerColumnData, flags pickerItemFlags, layout string) {
	selected := flags.selected
	isCurrent := flags.current
	rowStyle := s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusSM), s.Width(s.Fill),
		s.Background(s.Palette.Background), s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
	if selected {
		rowStyle = s.Of(rowStyle, s.Background(s.Palette.SurfacePressed), s.BorderWidth(1), s.BorderColor(s.Palette.Accent))
	}
	if item.disabled {
		rowStyle = s.Of(rowStyle, s.Opacity(0.55))
	}
	if item.tone != ToneNeutral {
		rowStyle = s.Of(rowStyle, s.BorderWidth(0, 0, 0, 2), s.BorderColor(toneBorder(item.tone)))
	}
	if layout == "tree" && item.depth > 0 {
		rowStyle = s.Of(rowStyle, s.PaddingLeft(float32(spaceSM+item.depth*16)))
	}
	row := ui.Row().Style(rowStyle).Focusable().Role(ui.RoleButton).Label(plainText(item.label))
	if item.title != "" {
		row = row.Tooltip(item.title)
	} else if item.disText != "" {
		row = row.Tooltip(item.disText)
	}
	if !item.disabled {
		row = row.OnClick(func() {
			rc.pickerItemClicked(n, item, selected)
		}).OnPointer(func(ev ui.PointerEvent) {
			if ev.Kind == ui.PointerPress && ev.Button == 0 && ev.Clicks == 2 {
				rc.emitActivate(n, item.id)
			}
		})
	}
	row.Children(func() {
		if isCurrent || selected {
			mark := ""
			if isCurrent {
				mark = "●"
			} else {
				mark = "✓"
			}
			ui.Text(mark).Style(s.Of(s.FontSize(fontXS), s.Width(14), s.NoShrink(true), s.TextColor(s.Palette.Accent)))
		} else {
			ui.Box().Style(s.Width(14), s.NoShrink(true))
		}
		if layout == "timeline" {
			dotElement(s.Palette.Accent)
		}
		if item.markText != "" || item.markIcon != "" || item.icon != "" {
			rc.pickerAvatar(item)
		}
		if item.dot != "" {
			dotElement(toneText(toneOf(item.dot)))
		}
		labelStyle := s.Of(baseTextStyle, s.SingleLine(true))
		if item.mono {
			labelStyle = s.Of(labelStyle, s.Font("monospace"), s.FontSize(fontSM))
		}
		if item.disabled {
			labelStyle = s.Of(labelStyle, s.TextColor(s.Palette.TextMuted))
		}
		labelBox := ui.Box().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
			rc.richText(highlightHits(item.label, item.hits), labelStyle)
		})
		_ = labelBox
		if item.detail != nil && plainText(item.detail) != "" {
			detailBox := ui.Box().Style(s.MaxWidth(260), s.MinWidth(s.Px(0))).Children(func() {
				rc.richText(item.detail, s.Of(mutedTextStyle, s.SingleLine(true)))
			})
			_ = detailBox
		}
		for _, rawChip := range item.chips {
			rec := asRecord(rawChip)
			if rec == nil {
				continue
			}
			text := asString(rec["text"])
			if text == "" {
				continue
			}
			chipStyle := s.Of(badgeBaseStyle)
			if asBoolOr(rec["on"], false) {
				chipStyle = s.Of(chipStyle, s.Background(bgInfo), s.TextColor(colorInfo), s.BorderColor(colorInfo))
			}
			ui.Text(text).Style(chipStyle)
		}
		for _, rawBadge := range item.badges {
			rec := asRecord(rawBadge)
			if rec == nil {
				continue
			}
			text := asString(rec["text"])
			if text == "" {
				continue
			}
			b := ui.Text(text).Style(badgeStyle(toneOf(rec["tone"])))
			if tip := asString(rec["title"]); tip != "" {
				b = b.Tooltip(tip)
			}
			_ = b
		}
		for _, col := range columns {
			var val any
			if item.facts != nil {
				val = item.facts[col.id]
			}
			if val == nil {
				continue
			}
			colBox := ui.Box().Style(s.MinWidth(col.min), s.NoShrink(true)).Children(func() {
				rc.pickerFact(col, val)
			})
			_ = colBox
		}
	})
}

// pickerCard creates a tile/card item in the current parent.
func (rc *renderContext) pickerCard(n *Node, item *pickerItemData, columns []*pickerColumnData, selected bool) {
	cardStyle := s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM), s.Width(180), s.Radius(radiusMD),
		s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		s.Hover(s.Background(s.Palette.SurfaceHover)), s.Cursor(s.CursorPointer),
	)
	if selected {
		cardStyle = s.Of(cardStyle, s.BorderColor(s.Palette.Accent), s.Background(s.Palette.SurfacePressed))
	}
	if item.disabled {
		cardStyle = s.Of(cardStyle, s.Opacity(0.55))
	}
	if item.depth > 0 {
		cardStyle = s.Of(cardStyle, s.Margin(0, 0, 0, float32(item.depth*12)))
	}
	card := ui.Column().Style(cardStyle).Focusable().Role(ui.RoleButton).Label(plainText(item.label))
	if item.title != "" {
		card = card.Tooltip(item.title)
	}
	if !item.disabled {
		card = card.OnClick(func() {
			rc.pickerItemClicked(n, item, selected)
		})
	}
	card.Children(func() {
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS)).Children(func() {
			if item.markText != "" || item.markIcon != "" || item.icon != "" {
				rc.pickerAvatar(item)
			}
			labelStyle := s.Of(strongTextStyle, s.SingleLine(true))
			if item.mono {
				labelStyle = s.Of(labelStyle, s.Font("monospace"))
			}
			rc.richText(highlightHits(item.label, item.hits), labelStyle)
		})
		if item.detail != nil && plainText(item.detail) != "" {
			rc.richText(item.detail, mutedTextStyle)
		}
		if len(columns) > 0 && item.facts != nil {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true)).Children(func() {
				for _, col := range columns {
					if val := item.facts[col.id]; val != nil {
						rc.pickerFact(col, val)
					}
				}
			})
		}
		for _, rawBadge := range item.badges {
			rec := asRecord(rawBadge)
			if rec == nil {
				continue
			}
			if text := asString(rec["text"]); text != "" {
				ui.Text(text).Style(badgeStyle(toneOf(rec["tone"])))
			}
		}
	})
}

func (rc *renderContext) pickerView(n *Node, depth int) {
	props := n.Props
	items, byID := parsePickerItems(props)
	scopes := parsePickerScopes(props)
	tabs := asArray(props["tabs"])
	columns := parsePickerColumns(props)
	actions := parsePickerActions(props)
	strip := asRecord(props["strip"])
	level := asRecord(props["level"])
	confirm := asRecord(props["confirm"])
	query, hasQuery := props["query"].(string)
	search := asString(props["search"])
	if search != "list" && search != "none" && search != "bar" {
		search = "head"
	}
	showSearch := hasQuery && search != "none"
	layout := asString(props["layout"])
	if layout != "tiles" && layout != "cards" && layout != "timeline" && layout != "tree" {
		layout = "rows"
	}
	scopeID := asString(props["scope"])
	tabID := asString(props["tab"])
	selectedID := asString(props["selected"])
	currentIDs := make(map[string]bool)
	for _, raw := range asArray(props["current"]) {
		if id := asString(raw); id != "" {
			currentIDs[id] = true
		}
	}
	state := firstString(props["state"], "ready")
	title := asString(props["title"])
	subtitle := textProp(props, "subtitle")
	headActions := make([]*pickerActionData, 0)
	bodyActions := make([]*pickerActionData, 0)
	for _, act := range actions {
		if act.head {
			headActions = append(headActions, act)
		} else {
			bodyActions = append(bodyActions, act)
		}
	}

	// Ordered entries (items and groups).
	type entry struct {
		key   string
		item  *pickerItemData
		group *pickerGroupData
	}
	var entries []entry
	if orderRaw := asArray(props["order"]); orderRaw != nil {
		for _, raw := range orderRaw {
			if id, ok := raw.(string); ok {
				if item, exists := byID[id]; exists {
					entries = append(entries, entry{key: id, item: item})
				}
				continue
			}
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			if gid := asString(rec["group"]); gid != "" {
				grp := &pickerGroupData{group: gid, label: textProp(rec, "label", "text")}
				if grp.label == nil {
					grp.label = gid
				}
				if c, ok := asNumber(rec["count"]); ok {
					v := c
					grp.count = &v
				}
				entries = append(entries, entry{key: "g-" + gid, group: grp})
			}
		}
	} else {
		for _, item := range items {
			entries = append(entries, entry{key: item.id, item: item})
		}
	}
	itemCount := 0
	for _, e := range entries {
		if e.item != nil {
			itemCount++
		}
	}
	total := len(items)
	if t, ok := asInt(props["total"]); ok {
		total = t
	}

	// Query input signal (fresh per build; host echo drives the value).
	querySig := ui.NewSignal(query)
	buildSearch := func() ui.Element {
		inp := ui.TextInput(querySig).
			Placeholder(firstString(asString(props["placeholder"]))).
			Label(firstString(title, asString(props["placeholder"]), "search"))
		inp.Style(s.Of(s.MinWidth(200), s.Grow(1)))
		inp.OnChange(func() {
			rc.emitChange(n, "query", querySig.Peek())
		})
		return inp
	}

	base := rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
		s.Padding(spaceMD), s.Radius(radiusLG), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	))
	if asString(props["size"]) == "lg" {
		base = s.Of(base, s.MinWidth(560))
	}
	el := ui.Column().Style(base)
	el = rc.applyNodeMeta(n, el, firstString(title, props["aria"], "picker"), false)
	el.Children(func() {
		// Header.
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Width(s.Fill)).Children(func() {
			if icon := asString(props["icon"]); icon != "" {
				rc.iconGlyph(icon, "")
			}
			if title != "" || subtitle != nil {
				ui.Column().Style(s.Direction(s.Vertical), s.Gap(2)).Children(func() {
					if title != "" {
						ui.Text(title).Style(s.Of(strongTextStyle, s.FontSize(fontLG)))
					}
					if subtitle != nil && plainText(subtitle) != "" {
						rc.richText(subtitle, mutedTextStyle)
					}
				})
			}
			ui.Box().Style(s.Grow(1))
			for _, act := range headActions {
				rc.pickerActionButton(n, act)
			}
			if showSearch && search == "head" {
				buildSearch()
			}
			if hasQuery {
				ui.Text(fmt.Sprintf("%d / %d", itemCount, total)).Style(smallMutedStyle)
			}
			if closeAct := asString(props["closeAction"]); closeAct != "" {
				ui.Button("").Label("Close").Style(buttonQuietStyle, buttonSmallStyle).OnClick(func() {
					rc.emitAction(n, closeAct)
				}).Children(func() { closeIconElement() })
			}
		})

		// Search bar style.
		if showSearch && search == "bar" {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true)).Children(func() {
				buildSearch()
				for _, scope := range scopes {
					scope := scope
					btn := ui.Button("").Label(plainText(scope.label)).Style(buttonQuietStyle, buttonSmallStyle)
					if scopeID == scope.id {
						btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text))
					}
					if scope.disabled {
						btn = btn.Disabled(true)
						if scope.disText != "" {
							btn = btn.Tooltip(scope.disText)
						}
					} else {
						btn.OnClick(func() { rc.emitActionValue(n, "scope", scope.id) })
					}
					btn.Children(func() {
						if scope.markText != "" || scope.markIcon != "" || scope.icon != "" {
							item := &pickerItemData{label: scope.label, icon: scope.icon, markText: scope.markText, markIcon: scope.markIcon}
							rc.pickerAvatar(item)
						}
						rc.richText(scope.label, s.Attr{})
						if scope.count != nil {
							ui.Text(fmt.Sprint(int(*scope.count))).Style(smallMutedStyle)
						}
					})
				}
			})
		}

		// Body.
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceMD), s.Width(s.Fill)).Children(func() {
			if len(scopes) > 0 && search != "bar" {
				ui.Column().Style(
					s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2),
					s.PaddingRight(spaceSM), s.BorderWidth(0, 1, 0, 0), s.BorderColor(s.Palette.Border),
				).Children(func() {
					for _, scope := range scopes {
						scope := scope
						btn := ui.Button("").Label(plainText(scope.label)).Style(
							s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Start), s.Gap(spaceXS),
							s.Padding(spaceXS, spaceSM), s.Radius(radiusSM), s.Width(s.Fill),
							s.Background(s.Palette.Background), s.BorderWidth(0), s.TextColor(s.Palette.Text),
							s.Hover(s.Background(s.Palette.SurfaceHover)),
						)
						if scopeID == scope.id {
							btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text))
						}
						if scope.disabled {
							btn = btn.Disabled(true)
							if scope.disText != "" {
								btn = btn.Tooltip(scope.disText)
							}
						} else {
							btn.OnClick(func() { rc.emitActionValue(n, "scope", scope.id) })
						}
						btn.Children(func() {
							if scope.markText != "" || scope.markIcon != "" || scope.icon != "" {
								item := &pickerItemData{label: scope.label, icon: scope.icon, markText: scope.markText, markIcon: scope.markIcon}
								rc.pickerAvatar(item)
							}
							if scope.dot != "" {
								dotElement(toneText(toneOf(scope.dot)))
							}
							rc.richText(scope.label, s.Of(baseTextStyle, s.Grow(1), s.SingleLine(true)))
							if scope.count != nil {
								ui.Text(fmt.Sprint(int(*scope.count))).Style(smallMutedStyle)
							}
						})
					}
				})
			}
			// Main column.
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM), s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				if showSearch && search == "list" {
					buildSearch()
				}
				if len(tabs) > 0 {
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS)).Children(func() {
						for i, raw := range tabs {
							rec := asRecord(raw)
							if rec == nil {
								continue
							}
							tid := firstString(rec["id"], fmt.Sprint(i))
							tlabel := textProp(rec, "label", "text")
							btn := ui.Button("").Label(plainText(tlabel)).Style(buttonQuietStyle, buttonSmallStyle)
							if tabID == tid {
								btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
							}
							btn.OnClick(func() { rc.emitActionValue(n, "tab", tid) })
							btn.Children(func() {
								rc.richText(tlabel, s.Attr{})
								if c, ok := asNumber(rec["count"]); ok {
									ui.Text(fmt.Sprint(int(c))).Style(smallMutedStyle)
								}
							})
						}
					})
				}
				if layout == "rows" && len(columns) > 0 {
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.PaddingLeft(30)).Children(func() {
						for _, col := range columns {
							ui.Text(col.head).Style(smallMutedStyle)
						}
					})
				}
				switch state {
				case "loading":
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Padding(spaceMD)).Children(func() {
						ui.Spinner().Style(s.Width(18), s.Height(18))
						ui.Text("Loading…").Style(mutedTextStyle)
					})
				case "error":
					msg := textProp(props, "message", "text")
					if msg == nil || plainText(msg) == "" {
						msg = "Something went wrong"
					}
					ui.Text(plainText(msg)).Style(s.Of(baseTextStyle, s.TextColor(s.Palette.Danger), s.Padding(spaceSM)))
				default:
					if len(entries) == 0 {
						empty := textProp(props, "empty")
						if empty == nil || plainText(empty) == "" {
							empty = "Empty"
						}
						ui.Column().Style(s.Padding(spaceMD), s.Align(s.Center)).Children(func() {
							rc.richText(empty, mutedTextStyle)
						})
					} else {
						renderEntries := func() {
							for _, e := range entries {
								if e.group != nil {
									ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Padding(4, 4)).Children(func() {
										rc.richText(e.group.label, s.Of(smallMutedStyle, s.FontWeight(s.Semibold)))
										if e.group.count != nil {
											ui.Text(fmt.Sprint(int(*e.group.count))).Style(smallMutedStyle)
										}
									})
									continue
								}
								flags := pickerItemFlags{selected: selectedID == e.item.id, current: currentIDs[e.item.id]}
								if layout == "rows" || layout == "tree" || layout == "timeline" {
									rc.renderPickerItemRow(n, e.item, columns, flags, layout)
								} else {
									rc.pickerCard(n, e.item, columns, flags.selected)
								}
							}
						}
						if layout == "tiles" || layout == "cards" {
							ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceSM), s.Wrap(true)).Children(renderEntries)
						} else {
							ui.ScrollView().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.MaxHeight(320), s.Overflow(s.Scroll)).Children(renderEntries)
						}
					}
				}
				if confirm != nil {
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
						if t := textProp(confirm, "text"); t != nil {
							rc.richText(t, s.Of(baseTextStyle, s.Grow(1)))
						}
						label := firstString(asString(confirm["label"]), "OK")
						ui.Button(label).Style(buttonDangerStyle, buttonSmallStyle).OnClick(func() {
							rc.emitAction(n, asString(confirm["act"]))
						})
					})
				}
				if len(bodyActions) > 0 {
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true)).Role(ui.RoleToolbar).Children(func() {
						for _, act := range bodyActions {
							rc.pickerActionButton(n, act)
						}
					})
				}
			})
			if asString(props["preview"]) != "none" && len(n.Children) > 0 {
				ui.Column().Style(
					s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
					s.PaddingLeft(spaceMD), s.MinWidth(220), s.MaxWidth(360),
					s.BorderWidth(0, 0, 0, 1), s.BorderColor(s.Palette.Border),
				).Children(func() {
					rc.children(n, depth)
				})
			}
		})

		// Strip.
		if strip != nil && len(asArray(strip["items"])) > 0 {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Wrap(true)).Children(func() {
				if label := textProp(strip, "label"); label != nil {
					rc.richText(label, smallMutedStyle)
				}
				stripSelected := asString(strip["selected"])
				for _, raw := range asArray(strip["items"]) {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					id := asString(rec["id"])
					on := asBoolOr(rec["on"], false) || stripSelected == id
					chipStyle := s.Of(badgeBaseStyle)
					if on {
						chipStyle = s.Of(chipStyle, s.Background(bgInfo), s.TextColor(colorInfo), s.BorderColor(colorInfo))
					}
					btn := ui.Button("").Label(plainText(textProp(rec, "label"))).Style(
						s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(3),
						s.Padding(1, 6), s.Radius(radiusPill), s.FontSize(fontXS),
						s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
					)
					if on {
						btn = btn.Style(s.Background(bgInfo), s.BorderColor(colorInfo), s.TextColor(colorInfo))
					}
					btn.OnClick(func() { rc.emitActionValue(n, "strip", id) })
					btn.Children(func() {
						if dot := asString(rec["dot"]); dot != "" {
							dotElement(toneText(toneOf(dot)))
						}
						rc.richText(textProp(rec, "label"), s.Attr{})
					})
				}
			})
		}

		// Level.
		if level != nil {
			levelDisabled := asBoolOr(level["disabled"], false) || asString(level["disabled"]) != ""
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true)).Children(func() {
				labelGlyph := asString(level["icon"])
				labelText := asString(level["label"])
				if labelGlyph != "" {
					rc.iconGlyph(labelGlyph, "")
				} else if labelText != "" {
					ui.Text(labelText).Style(mutedTextStyle)
				}
				for _, raw := range asArray(level["steps"]) {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					sid := firstString(rec["id"], asString(rec["label"]))
					active := asString(level["value"]) == sid
					btn := ui.Button(firstString(asString(rec["label"]), sid)).Style(buttonQuietStyle, buttonSmallStyle)
					if active {
						btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
					}
					if levelDisabled {
						btn = btn.Disabled(true)
						if reason := asString(level["disabled"]); reason != "" {
							btn = btn.Tooltip(reason)
						}
					} else {
						btn.OnClick(func() { rc.emitActionValue(n, "level", sid) })
					}
				}
				if detail := asString(level["detail"]); detail != "" {
					ui.Text(detail).Style(smallMutedStyle)
				}
				if keys := asArray(level["keys"]); len(keys) > 0 {
					rc.kbdCaps(keys)
				}
			})
		}
	})
}

// ── prefs ───────────────────────────────────────────────────────────────────

type prefChoiceOption struct {
	value  string
	label  string
	detail string
}

func parsePrefOptions(v any) []prefChoiceOption {
	var out []prefChoiceOption
	for i, raw := range asArray(v) {
		rec := asRecord(raw)
		if rec == nil {
			val := asString(raw)
			out = append(out, prefChoiceOption{value: val, label: val})
			continue
		}
		val := firstString(rec["value"], rec["id"], rec["label"], fmt.Sprint(i))
		label := firstString(plainText(textProp(rec, "label", "text")), val)
		out = append(out, prefChoiceOption{value: val, label: label, detail: asString(rec["detail"])})
	}
	return out
}

func prefDisabled(row map[string]any) (bool, string) {
	if b, ok := asBool(row["disabled"]); ok {
		return b, ""
	}
	if reason := asString(row["disabled"]); reason != "" {
		return true, reason
	}
	return false, ""
}

func (rc *renderContext) prefControl(n *Node, rowID, rowLabel string, row map[string]any, control map[string]any, disabled bool) {
	if control == nil {
		return
	}
	emitChange := func(value any) {
		rc.emitChange(n, rowID, value)
	}
	switch asString(control["k"]) {
	case "switch":
		on := asBoolOr(control["on"], false)
		sig := ui.NewSignal(on)
		sw := ui.Switch(sig, "").Label(rowLabel).Style(s.MinWidth(36), s.Height(20))
		if disabled {
			sw.Disabled(true)
			return
		}
		sw.OnChange(func() {
			emitChange(sig.Peek())
		})
	case "choice":
		options := parsePrefOptions(control["options"])
		value := firstString(control["value"])
		style := asString(control["style"])
		if style == "menu" || (style != "segmented" && len(options) > 5) {
			values := make([]string, len(options))
			names := make(map[string]string, len(options))
			for i, opt := range options {
				values[i] = opt.value
				names[opt.value] = opt.label
			}
			if value == "" && len(values) > 0 {
				value = values[0]
			}
			sig := ui.NewSignal(value)
			el := ui.SelectNamed(sig, values, func(v string) string {
				if n, ok := names[v]; ok {
					return n
				}
				return v
			}).Label(rowLabel).Style(s.MinWidth(160))
			if disabled {
				el.Disabled(true)
			} else {
				el.OnChange(func() { emitChange(sig.Peek()) })
			}
			_ = el
			return
		}
		if len(options) == 0 {
			return
		}
		idx := 0
		labels := make([]string, len(options))
		for i, opt := range options {
			labels[i] = opt.label
			if opt.value == value {
				idx = i
			}
		}
		idxSig := ui.NewSignal(idx)
		el := ui.Segmented(idxSig, labels...).Label(rowLabel).Style(s.Of())
		if disabled {
			el.Disabled(true)
		} else {
			el.OnChange(func() {
				i := idxSig.Peek()
				if i >= 0 && i < len(options) {
					emitChange(options[i].value)
				}
			})
		}
		_ = el
	case "number":
		raw := control["value"]
		initial := ""
		if f, ok := asNumber(raw); ok {
			initial = formatNumber(f)
		}
		sig := ui.NewSignal(initial)
		unit := asString(control["unit"])
		makeNumber := func() {
			inp := ui.TextInput(sig).Label(rowLabel).Style(s.MinWidth(110))
			if disabled {
				inp.Disabled(true)
				return
			}
			inp.OnChange(func() {
				text := strings.TrimSpace(sig.Peek())
				if text == "" {
					emitChange(nil)
					return
				}
				if f, err := strconv.ParseFloat(text, 64); err == nil {
					emitChange(f)
				}
			})
		}
		if unit != "" {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)).Children(func() {
				makeNumber()
				ui.Text(unit).Style(smallMutedStyle)
			})
			return
		}
		makeNumber()
	case "text":
		initial := asString(control["value"])
		sig := ui.NewSignal(initial)
		ti := ui.TextInput(sig).Placeholder(asString(control["placeholder"]))
		if asBoolOr(control["secret"], false) {
			ti = ti.Password(true)
		}
		inp := ti.Label(rowLabel)
		if asBoolOr(control["mono"], false) {
			inp = inp.Style(s.Font("monospace"))
		}
		inp = inp.Style(s.MinWidth(160))
		if disabled {
			inp.Disabled(true)
			return
		}
		inp.OnChange(func() { emitChange(sig.Peek()) })
	case "keys":
		ui.Column().Style(s.Direction(s.Vertical), s.Gap(2)).Children(func() {
			for _, raw := range asArray(control["keys"]) {
				if str, ok := raw.(string); ok {
					rc.kbdRow([]string{str})
					continue
				}
				var keys []string
				for _, k := range asArray(raw) {
					if ks := asString(k); ks != "" {
						keys = append(keys, ks)
					}
				}
				rc.kbdRow(keys)
			}
		})
	case "multi":
		options := parsePrefOptions(control["options"])
		ordered := asBoolOr(control["ordered"], false)
		initialValues := make([]string, 0)
		for _, raw := range asArray(control["values"]) {
			if v := asString(raw); v != "" {
				initialValues = append(initialValues, v)
			}
		}
		orderSig := ui.NewSignalFunc(slices.Clone(initialValues), slices.Equal)
		onSigs := make(map[string]*ui.Signal[bool], len(options))
		for _, opt := range options {
			onSigs[opt.value] = ui.NewSignal(slices.Contains(initialValues, opt.value))
		}
		emitOrder := func() {
			vals := slices.Clone(orderSig.Peek())
			if vals == nil {
				vals = []string{}
			}
			emitChange(vals)
		}
		ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS)).Role(ui.RoleGroup).Label(rowLabel).Children(func() {
			for _, opt := range options {
				opt := opt
				sig := onSigs[opt.value]
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
					cb := ui.Checkbox(sig, opt.label)
					if disabled {
						cb.Disabled(true)
					} else {
						cb.OnChange(func() {
							order := slices.Clone(orderSig.Peek())
							if sig.Peek() {
								if !slices.Contains(order, opt.value) {
									order = append(order, opt.value)
								}
							} else {
								order = slices.DeleteFunc(order, func(v string) bool { return v == opt.value })
							}
							orderSig.Set(order)
							emitOrder()
						})
					}
					if ordered {
						ui.Show(sig, func() {
							ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(2)).Children(func() {
								ui.Text(func() string {
									i := slices.Index(orderSig.Get(), opt.value)
									if i < 0 {
										return ""
									}
									return strconv.Itoa(i + 1)
								}).Style(monoSmallStyle)
								up := ui.Button("").Label("move "+opt.label+" up").Style(buttonQuietStyle, s.Padding(0, 4)).OnClick(func() {
									order := slices.Clone(orderSig.Peek())
									i := slices.Index(order, opt.value)
									if i > 0 {
										order[i-1], order[i] = order[i], order[i-1]
										orderSig.Set(order)
										emitOrder()
									}
								})
								if disabled {
									up.Disabled(true)
								}
								up.Children(func() { ui.Text("↑") })
								down := ui.Button("").Label("move "+opt.label+" down").Style(buttonQuietStyle, s.Padding(0, 4)).OnClick(func() {
									order := slices.Clone(orderSig.Peek())
									i := slices.Index(order, opt.value)
									if i >= 0 && i < len(order)-1 {
										order[i], order[i+1] = order[i+1], order[i]
										orderSig.Set(order)
										emitOrder()
									}
								})
								if disabled {
									down.Disabled(true)
								}
								down.Children(func() { ui.Text("↓") })
							})
						})
					}
				})
			}
		})
	case "action":
		label := firstString(asString(control["label"]), asString(control["act"]), "Action")
		act := firstString(asString(control["act"]), "action")
		btn := ui.Button(label).Style(buttonSmallStyle)
		if disabled {
			btn.Disabled(true)
			return
		}
		btn.OnClick(func() {
			rc.emitActionValue(n, act, rowID)
		})
	}
}

func (rc *renderContext) prefsView(n *Node) {
	props := n.Props
	pages := asArray(props["pages"])
	activePage := asString(props["page"])
	sections := asArray(props["sections"])
	focus := asString(props["focus"])
	query, hasQuery := props["query"].(string)
	querySig := ui.NewSignal(query)
	activeLabel := ""
	for _, raw := range pages {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		if asString(rec["id"]) == activePage {
			activeLabel = firstString(asString(rec["label"]), activePage)
		}
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceMD),
		s.Padding(spaceMD), s.Radius(radiusLG), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, firstString(asString(props["title"]), props["aria"], "preferences"), false)
	el.Children(func() {
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Width(s.Fill)).Children(func() {
			ui.Text(firstString(asString(props["title"]), "Preferences")).Style(s.Of(strongTextStyle, s.FontSize(fontLG), s.Grow(1)))
			if closeAct := asString(props["closeAction"]); closeAct != "" {
				ui.Button("").Label("Close").Style(buttonQuietStyle, buttonSmallStyle).OnClick(func() {
					rc.emitAction(n, closeAct)
				}).Children(func() { closeIconElement() })
			}
			search := ui.TextInput(querySig).Placeholder(asString(props["placeholder"])).Label("Search preferences")
			search = search.Style(s.MinWidth(180))
			search.OnChange(func() {
				rc.emitChange(n, "query", querySig.Peek())
			})
		})
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceMD), s.Width(s.Fill)).Children(func() {
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.Width(150), s.NoShrink(true)).Role(ui.RoleTabList).Children(func() {
				for i, raw := range pages {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					pid := firstString(asString(rec["id"]), fmt.Sprint(i))
					plabel := firstString(asString(rec["label"]), pid)
					icon := asString(rec["icon"])
					btn := ui.Button("").Label(plabel).Style(
						s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Start), s.Gap(spaceXS),
						s.Padding(spaceXS, spaceSM), s.Radius(radiusSM), s.Width(s.Fill),
						s.Background(s.Palette.Background), s.BorderWidth(0), s.TextColor(s.Palette.Text),
						s.Hover(s.Background(s.Palette.SurfaceHover)),
					)
					if pid == activePage {
						btn = btn.Style(s.Background(s.Palette.SurfacePressed), s.TextColor(s.Palette.Text), s.FontWeight(s.Semibold))
					}
					if reason := asString(rec["disabled"]); reason != "" {
						btn = btn.Disabled(true).Tooltip(reason)
					} else {
						btn.OnClick(func() { rc.emitActionValue(n, "page", pid) })
					}
					btn.Children(func() {
						if icon != "" {
							rc.iconGlyph(icon, "")
						}
						ui.Text(plabel).Style(s.Of(s.Grow(1), s.SingleLine(true)))
						if c, ok := asNumber(rec["changed"]); ok && c > 0 {
							ui.Text(fmt.Sprint(int(c))).Style(badgeStyle(ToneAccent))
						}
					})
				}
			})
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM), s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				if activeLabel != "" {
					ui.Text(activeLabel).Style(s.Of(strongTextStyle, s.FontSize(fontMD)))
				}
				if lead := asString(props["lead"]); lead != "" {
					ui.Text(lead).Style(mutedTextStyle)
				}
				for _, rawSec := range sections {
					sec := asRecord(rawSec)
					if sec == nil {
						continue
					}
					ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS)).Children(func() {
						if t := asString(sec["title"]); t != "" {
							ui.Text(t).Style(s.Of(smallMutedStyle, s.FontWeight(s.Semibold)))
						}
						for _, rawRow := range asArray(sec["rows"]) {
							row := asRecord(rawRow)
							if row == nil {
								continue
							}
							rowID := firstString(asString(row["id"]), asString(row["label"]))
							rowLabel := firstString(plainText(textProp(row, "label", "title")), rowID)
							disabled, disReason := prefDisabled(row)
							rowStyle := s.Of(
								s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
								s.Padding(spaceXS, spaceSM), s.Radius(radiusMD),
								s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Transparent),
								s.Hover(s.Background(s.Palette.SurfaceHover)),
							)
							if focus == rowID {
								rowStyle = s.Of(rowStyle, s.BorderColor(s.Palette.Focus), s.Background(s.Palette.Surface))
							}
							if disabled {
								rowStyle = s.Of(rowStyle, s.Opacity(0.65))
							}
							rowEl := ui.Row().Style(rowStyle)
							if disReason != "" {
								rowEl = rowEl.Tooltip(disReason)
							}
							if disabled {
								rowEl = rowEl.Disabled(true)
							} else {
								rowEl = rowEl.OnClick(func() { rc.emitSelect(n, rowID) })
							}
							rowEl = rowEl.Style(s.Reverse(true), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM))
							rowEl.Children(func() {
								control := asRecord(row["control"])
								if control != nil {
									ui.Box().Style(s.NoShrink(true)).Children(func() {
										rc.prefControl(n, rowID, rowLabel, row, control, disabled)
									})
								}
								ui.Column().Style(s.Direction(s.Vertical), s.Gap(2), s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
									ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)).Children(func() {
										ui.Text(rowLabel).Style(baseTextStyle)
										if asBoolOr(row["changed"], false) {
											dotElement(s.Palette.Accent)
											if dl := asString(row["defaultLabel"]); dl != "" {
												// tooltip on dot
											}
										}
									})
									if hint := asString(row["hint"]); hint != "" {
										ui.Text(hint).Style(smallMutedStyle)
									}
									if warn := asString(row["warning"]); warn != "" {
										ui.Text(warn).Style(s.Of(smallMutedStyle, s.TextColor(s.Palette.Warning)))
									}
								})
							})
						}
					})
				}
			})
		})
	})
	_ = hasQuery
}
