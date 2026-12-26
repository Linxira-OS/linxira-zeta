// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/editor"
)

// utf16OffsetToByte converts a UTF-16 code unit offset to a byte offset.
func utf16OffsetToByte(str string, u16 int) int {
	if u16 <= 0 {
		return 0
	}
	units := 0
	for i, r := range str {
		if units >= u16 {
			return i
		}
		if r > 0xffff {
			units += 2
		} else {
			units++
		}
	}
	return len(str)
}

func inputLabel(props map[string]any, fallback string) string {
	return firstString(
		plainText(textProp(props, "aria", "title", "label", "placeholder")),
		fallback,
	)
}

// editorHostValuesFromProps reads the controlled editor values from wire
// props. Cursor and anchor are UTF-16 offsets; an absent anchor leaves
// HasAnchor false, while a present null clears it.
func editorHostValuesFromProps(props map[string]any, text string) editorHostValues {
	host := editorHostValues{Text: text}
	if v, ok := asNumber(props["cursor"]); ok {
		host.Cursor = new(int(v))
	}
	if raw, ok := props["anchor"]; ok {
		if raw == nil {
			host.HasAnchor = true
		} else if v, ok := asNumber(raw); ok {
			host.HasAnchor = true
			host.Anchor = new(int(v))
		}
	}
	return host
}

func editorResyncProp(props map[string]any) (float64, bool) {
	if v, ok := asNumber(props["resync"]); ok {
		return v, true
	}
	return 0, false
}

// syncEditorHost loads the node's persistent editing model, applies the
// guest's current props (or a resync revision, which authoritatively takes
// the host's text back), and returns the entry.
func (rc *renderContext) syncEditorHost(n *Node, text string) *editorModelEntry {
	host := editorHostValuesFromProps(n.Props, text)
	resync, hasResync := editorResyncProp(n.Props)
	entry := rc.loc.editor(n.ID)
	if entry.state == nil {
		entry.state = initEditorState(host)
		entry.hasResync = hasResync
		entry.resyncSeen = resync
		return entry
	}
	forced := hasResync && (!entry.hasResync || entry.resyncSeen != resync)
	entry.hasResync = hasResync
	entry.resyncSeen = resync
	kind := editorActionHost
	if forced {
		kind = editorActionResync
	}
	entry.state = reduceEditorState(entry.state, editorAction{Kind: kind, Host: host})
	return entry
}

// textInputSelection reads the widget's selection as UTF-16 offsets into text.
func textInputSelection(ti *ui.TextInputElement, text string) (cursorU int, anchor *int) {
	startRune, endRune := ti.TextSelection()
	cursorU = runeToUTF16(text, endRune)
	if startRune != endRune {
		anchor = new(runeToUTF16(text, startRune))
	}
	return cursorU, anchor
}

func editorBaseSelection(base editorTextState) (start, end int) {
	start, end = base.Cursor, base.Cursor
	if base.Anchor != nil {
		start, end = *base.Anchor, base.Cursor
		if start > end {
			start, end = end, start
		}
	}
	return start, end
}

// singleInput builds a native single-line TextInput with wire-shaped change,
// edit, paste, composition and focus events.
func (rc *renderContext) singleInput(n *Node, initial string, label string) ui.Element {
	props := n.Props
	entry := rc.syncEditorHost(n, initial)
	// MyGo's TextInput draws input-method preedit itself and leaves the bound
	// value at the committed text, so a fresh widget starts from the model's
	// committed base text rather than the reducer's preedit buffer.
	baseState := entry.state.textState()
	if entry.state.Composing && entry.state.Composition != nil {
		baseState = editorSnapshot(*entry.state.Composition)
	}
	sig := ui.NewSignal(baseState.Text)
	placeholder := firstString(plainText(textProp(props, "placeholder")), asString(props["placeholder"]))
	if placeholder == "" {
		placeholder = plainText(textProp(props, "placeholder"))
	}
	ti := ui.TextInput(sig)
	if placeholder != "" {
		ti = ti.Placeholder(placeholder)
	}
	readonly := asBoolOr(props["readonly"], false)
	if readonly {
		ti = ti.ReadOnly(true)
	}
	if asBoolOr(props["password"], false) || asBoolOr(props["secret"], false) {
		ti = ti.Password(true)
	}
	// Initial selection/caret offsets are UTF-16 on the wire; restore them
	// from the optimistic model so they survive document revisions. MyGo's
	// SetTextSelection takes anchor then caret, preserving direction.
	curRune := utf16ToRune(baseState.Text, baseState.Cursor)
	selAnchorRune := curRune
	if baseState.Anchor != nil {
		selAnchorRune = utf16ToRune(baseState.Text, *baseState.Anchor)
	}
	ti = ti.SetTextSelection(selAnchorRune, curRune)
	if rc.opts.FocusID == n.ID {
		ti.AutoFocus()
	}
	observedKind := ui.InputKind(0)
	ti = ti.OnChange(func() {
		if readonly {
			return
		}
		newText := sig.Peek()
		cursorU, anchor := textInputSelection(ti, newText)
		before := entry.state
		if before.Composing {
			// A replacement composition can delete the selected range before
			// the input method marks its preedit, inside the same composition
			// event: suppress that intermediate change until the commit.
			if observedKind == ui.InputCompose {
				return
			}
			baseText := before.Text
			if before.Composition != nil {
				baseText = before.Composition.Text
			}
			after := reduceEditorState(before, editorAction{
				Kind: editorActionCompositionEnd, Text: newText, Cursor: cursorU, Anchor: anchor,
			})
			entry.state = after
			rc.emitEditorEvents(n, before.textState(), after.textState(), &baseText)
			return
		}
		after := reduceEditorState(before, editorAction{
			Kind: editorActionInput, Text: newText, Cursor: cursorU, Anchor: anchor,
		})
		if after == before {
			return
		}
		entry.state = after
		rc.emitEditorEvents(n, before.textState(), after.textState(), nil)
	})
	ti = ti.OnPaste(func(text string) bool {
		cur := sig.Peek()
		startRune, _ := ti.TextSelection()
		startU := runeToUTF16(cur, startRune)
		rc.emitPaste(n, text, startU+utf16Len(text), 0, false)
		return false
	})
	ti.ObserveInput(func(ev ui.InputEvent) {
		observedKind = ev.Kind
		if ev.Kind != ui.InputCompose || readonly {
			return
		}
		before := entry.state
		if ev.Text == "" {
			if !before.Composing {
				return
			}
			// Composition given up, or ended before its commit arrives as
			// text input: end the reducer composition at the widget's text.
			// The commit, if one follows, reports the single edit from the
			// pre-composition snapshot.
			text := sig.Peek()
			cursorU, anchor := textInputSelection(ti, text)
			after := reduceEditorState(before, editorAction{
				Kind: editorActionCompositionEnd, Text: text, Cursor: cursorU, Anchor: anchor,
			})
			entry.state = after
			return
		}
		if !before.Composing {
			text := sig.Peek()
			cursorU, anchor := textInputSelection(ti, text)
			if before.Cursor != cursorU || !editorIntPtrEqual(before.Anchor, anchor) {
				before = reduceEditorState(before, editorAction{Kind: editorActionSelect, Cursor: cursorU, Anchor: anchor})
				entry.state = before
			}
			before = reduceEditorState(before, editorAction{
				Kind: editorActionCompositionStart, Cursor: cursorU, Anchor: anchor,
			})
			entry.state = before
		}
		base := before.textState()
		if before.Composition != nil {
			base = editorSnapshot(*before.Composition)
		}
		selStart, selEnd := editorBaseSelection(base)
		full := editorSpliceUTF16(base.Text, selStart, selEnd, ev.Text)
		cursorU := selStart + runeToUTF16(ev.Text, ev.Caret)
		after := reduceEditorState(before, editorAction{
			Kind: editorActionCompositionUpdate, Text: full, Cursor: cursorU,
		})
		entry.state = after
	})
	el := ti.Label(label)
	el = el.OnFocus(func(in bool) {
		if in && !readonly {
			rc.emitFocus(n)
		}
	})
	if asBoolOr(props["disabled"], false) {
		el = el.Disabled(true)
	}
	return el
}

func utf16ToRune(str string, u16 int) int {
	if u16 <= 0 {
		return 0
	}
	units, runes := 0, 0
	for _, r := range str {
		if units >= u16 {
			return runes
		}
		if r > 0xffff {
			units += 2
		} else {
			units++
		}
		runes++
	}
	return runes
}

func (rc *renderContext) inputView(n *Node) {
	props := n.Props
	initial := asString(props["text"])
	if _, ok := props["text"]; !ok {
		if spans := textProp(props, "spans"); spans != nil {
			initial = plainText(spans)
		}
	}
	label := inputLabel(props, "input")
	prompt := textProp(props, "prompt")
	mode := asString(props["mode"])
	if prompt == nil && mode == "" {
		field := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch))))
		field = rc.applyNodeMeta(n, field, "", false)
		field.Children(func() {
			rc.singleInput(n, initial, label).Style(s.MinWidth(160))
		})
		return
	}
	wrapStyle := s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusMD),
		s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
	el = rc.applyNodeMeta(n, el, "", false)
	el.Children(func() {
		ui.Row().Style(wrapStyle, s.Width(s.Fill)).Children(func() {
			if prompt != nil && plainText(prompt) != "" {
				rc.richText(prompt, s.Of(monoSmallStyle, s.TextColor(s.Palette.Accent)))
			}
			if mode != "" {
				ui.Text(mode).Style(s.Of(monoSmallStyle, s.Padding(0, 4), s.Radius(3), s.Background(s.Palette.Surface), s.TextColor(s.Palette.TextMuted)))
			}
			rc.singleInput(n, initial, label).Style(s.Grow(1), s.MinWidth(80))
		})
	})
}

func (rc *renderContext) editorView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	if _, ok := props["text"]; !ok {
		if spans := textProp(props, "spans"); spans != nil {
			text = plainText(spans)
		}
	}
	entry := rc.syncEditorHost(n, text)
	baseState := entry.state.textState()
	if entry.state.Composing && entry.state.Composition != nil {
		baseState = editorSnapshot(*entry.state.Composition)
	}
	baseText := baseState.Text
	path := asString(props["path"])
	langName := asString(props["lang"])
	readonly := asBoolOr(props["readonly"], false)
	label := inputLabel(props, "editor")

	buf := editor.NewBuffer(baseText)
	var lang *editor.Language
	if langName != "" {
		lang = editor.LanguageNamed(langName)
	}
	if lang == nil && path != "" {
		lang = editor.LanguageFor(path)
	}
	if lang == nil && path != "" {
		lang = editor.LanguageForText(path, baseText)
	}
	if lang != nil {
		buf.SetLanguage(lang)
	}
	placeholder := plainText(textProp(props, "placeholder"))
	lineCount := strings.Count(baseText, "\n") + 1
	maxLines := 10
	if ml, ok := asInt(props["maxLines"]); ok && ml > 0 {
		maxLines = ml
	}
	if lineCount < maxLines {
		maxLines = lineCount
	}
	if maxLines < 2 {
		maxLines = 2
	}
	height := float32(maxLines*20 + 18)
	if height < 48 {
		height = 48
	}
	st := &editor.State{
		Buffer:       buf,
		ReadOnly:     readonly,
		Placeholder:  placeholder,
		Label:        label,
		LineNumbers:  editor.LineNumbersOff,
		LineHeight:   1.45,
		SoftWrap:     !asBoolOr(props["nowrap"], false),
		NoFolding:    asBoolOr(props["nowrap"], false),
		NoAutoClose:  false,
		NoActiveLine: asBoolOr(props["nowrap"], false),
	}
	if asBoolOr(props["numbers"], false) {
		st.LineNumbers = editor.LineNumbersOn
	} else if _, ok := asInt(props["numbers"]); ok {
		st.LineNumbers = editor.LineNumbersOn
	}

	preeditText := ""
	preeditCaretRunes := 0
	composeSelAnchor, composeSelHead := 0, 0
	composeSelValid := false
	mountEditor := func() {
		view := editor.View(st)
		view = view.ObserveInput(func(ev ui.InputEvent) {
			if ev.Kind != ui.InputCompose {
				return
			}
			if ev.Text == "" {
				preeditText = ""
				preeditCaretRunes = 0
				composeSelValid = false
				return
			}
			preeditText = ev.Text
			preeditCaretRunes = ev.Caret
			if !composeSelValid {
				// Runs before the editor replaces the selection with preedit.
				sel := st.Selection()
				composeSelAnchor, composeSelHead = sel.Anchor, sel.Head
				composeSelValid = true
			}
		})
		view = view.Style(rc.styleFor(n, s.Of(s.Width(s.Fill), s.Height(height))))
		curByte := utf16OffsetToByte(baseText, baseState.Cursor)
		anchorByte := curByte
		if baseState.Anchor != nil {
			anchorByte = utf16OffsetToByte(baseText, *baseState.Anchor)
		}
		st.Select(anchorByte, curByte)
		if rc.opts.FocusID == n.ID && !readonly {
			view.Focus()
		}
		initialized := false
		ui.Watch(st.Version, func(v, prev uint64) {
			newText := buf.String()
			if !initialized {
				initialized = true
				return
			}
			before := entry.state
			if st.Composing() {
				// The editor writes preedit into its buffer; remove the marked
				// run to reconstruct the pre-composition snapshot, and keep the
				// preedit in the reducer without emitting events.
				full := newText
				markStart, markEnd, marked := st.MarkedRange()
				if !marked {
					return
				}
				markStart = max(0, min(markStart, len(full)))
				markEnd = max(markStart, min(markEnd, len(full)))
				base := full[:markStart] + full[markEnd:]
				preedit := full[markStart:markEnd]
				if !before.Composing {
					cursorU := byteToUTF16(base, markStart)
					var anchor *int
					if composeSelValid {
						cursorU = byteToUTF16(base, composeSelHead)
						anchorU := byteToUTF16(base, composeSelAnchor)
						if anchorU != cursorU {
							anchor = new(anchorU)
						}
					}
					if before.Text != base {
						before = reduceEditorState(before, editorAction{
							Kind: editorActionInput, Text: base, Cursor: cursorU, Anchor: anchor,
						})
						entry.state = before
					} else {
						before = reduceEditorState(before, editorAction{
							Kind: editorActionSelect, Cursor: cursorU, Anchor: anchor,
						})
						entry.state = before
					}
					before = reduceEditorState(before, editorAction{
						Kind: editorActionCompositionStart, Cursor: cursorU, Anchor: anchor,
					})
					entry.state = before
				}
				caretRunes := utf8.RuneCountInString(preedit)
				if preeditText == preedit {
					caretRunes = max(0, min(preeditCaretRunes, caretRunes))
				}
				cursorU := byteToUTF16(full, markStart) + runeToUTF16(preedit, caretRunes)
				after := reduceEditorState(before, editorAction{
					Kind: editorActionCompositionUpdate, Text: full, Cursor: cursorU,
				})
				entry.state = after
				return
			}
			composeSelValid = false
			preeditText = ""
			sel := st.Selection()
			cursorU := byteToUTF16(newText, sel.Head)
			var anchor *int
			if sel.Anchor != sel.Head {
				anchor = new(byteToUTF16(newText, sel.Anchor))
			}
			if before.Composing {
				baseText := before.Text
				if before.Composition != nil {
					baseText = before.Composition.Text
				}
				after := reduceEditorState(before, editorAction{
					Kind: editorActionCompositionEnd, Text: newText, Cursor: cursorU, Anchor: anchor,
				})
				entry.state = after
				rc.emitEditorEvents(n, before.textState(), after.textState(), &baseText)
				return
			}
			if newText == before.Text && cursorU == before.Cursor && editorIntPtrEqual(anchor, before.Anchor) {
				return
			}
			after := reduceEditorState(before, editorAction{
				Kind: editorActionInput, Text: newText, Cursor: cursorU, Anchor: anchor,
			})
			entry.state = after
			rc.emitEditorEvents(n, before.textState(), after.textState(), nil)
		})
		focusFirst := true
		ui.Watch(st.Focused, func(focused, _ bool) {
			if focusFirst {
				focusFirst = false
				if !focused {
					return
				}
			}
			if focused && !readonly {
				rc.emitFocus(n)
			}
		})
	}

	prompt := textProp(props, "prompt")
	mode := asString(props["mode"])
	if prompt == nil && mode == "" {
		field := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch))))
		field = rc.applyNodeMeta(n, field, "", false)
		field.Children(mountEditor)
		return
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, "", false)
	el.Children(func() {
		if prompt != nil || mode != "" {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
				if prompt != nil && plainText(prompt) != "" {
					rc.richText(prompt, s.Of(monoSmallStyle, s.TextColor(s.Palette.Accent)))
				}
				if mode != "" {
					ui.Text(mode).Style(s.Of(monoSmallStyle, s.Padding(0, 4), s.Radius(3), s.Background(s.Palette.Surface), s.TextColor(s.Palette.TextMuted)))
				}
			})
		}
		mountEditor()
	})
}

func (rc *renderContext) fieldView(n *Node) {
	props := n.Props
	label := firstString(plainText(textProp(props, "label", "title")), asString(props["label"]))
	if len(n.Children) > 0 || props["text"] == nil && props["spans"] == nil {
		col := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
		col = rc.applyNodeMeta(n, col, label, false)
		col.Children(func() {
			if label != "" {
				ui.Text(label).Style(mutedTextStyle)
			}
			rc.children(n, 0)
		})
		return
	}
	initial := asString(props["text"])
	if _, ok := props["text"]; !ok {
		initial = plainText(textProp(props, "spans"))
	}
	inputLabelText := inputLabel(props, "input")
	wrap := func() {
		rc.singleInput(n, initial, inputLabelText)
	}
	if label == "" {
		wrap()
		return
	}
	field := ui.Field(label, wrap)
	if desc := plainText(textProp(props, "description", "hint")); desc != "" {
		field = field.Description(desc)
	}
	if errText := plainText(textProp(props, "error")); errText != "" {
		field = field.Error(errText)
	}
	field.Style(rc.styleFor(n, s.Of()))
	rc.applyNodeMeta(n, field.Element, "", false)
}

func (rc *renderContext) otpView(n *Node) {
	props := n.Props
	initial := firstString(asString(props["text"]), asString(props["value"]), asString(props["code"]))
	sig := ui.NewSignal(initial)
	field := ui.OneTimeCodeInput(sig)
	length := intOr(props["length"], intOr(props["digits"], 6))
	if length > 0 && length <= 12 {
		field = field.Length(length)
	}
	if asBoolOr(props["alphanumeric"], false) {
		field = field.Alphanumeric()
	}
	if asBoolOr(props["masked"], false) || asBoolOr(props["secret"], false) {
		field = field.Masked(true)
	}
	label := firstString(plainText(textProp(props, "label", "aria", "title")), "verification code")
	item := firstString(props["item"], props["name"], "code")
	field.OnComplete(func(code string) {
		rc.emitChange(n, item, code)
	})
	el := field.Label(label)
	el = el.Style(rc.styleFor(n, s.Of()))
	if asBoolOr(props["disabled"], false) {
		el = el.Disabled(true)
	}
	// OnChange on the element reports every user edit, including partial codes.
	el = el.OnChange(func() {
		rc.emitChange(n, item, sig.Peek())
	})
	rc.applyNodeMeta(n, el, "", false)
}

func (rc *renderContext) buttonView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	if text == "" {
		text = plainText(textProp(props, "text"))
	}
	aria := firstString(props["aria"], props["title"], text)
	label := aria
	if label == "" {
		label = "button"
	}
	disabledReason := asString(props["disabled"])
	disabled := asBoolOr(props["disabled"], false) || disabledReason != ""
	busy := asBoolOr(props["busy"], false)
	variant := asString(props["variant"])
	size := asString(props["size"])

	var btn ui.Element
	switch variant {
	case "primary":
		btn = ui.PrimaryButton("").Label(label)
	case "quiet":
		btn = ui.Button("").Label(label).Style(buttonQuietStyle)
	case "danger":
		btn = ui.Button("").Label(label).Style(buttonDangerStyle)
	default:
		btn = ui.Button("").Label(label)
	}
	if size == "sm" {
		btn = btn.Style(buttonSmallStyle)
	}
	btn = btn.Style(rc.styleFor(n, s.Of()))
	if disabled || busy {
		btn = btn.Disabled(true)
		if disabledReason != "" {
			btn = btn.Tooltip(disabledReason)
		}
	} else {
		btn.OnClick(func() {
			act := clickActionOf(props)
			if act == "" {
				act = "click"
			}
			var checked *bool
			if on, ok := asBool(props["on"]); ok {
				v := !on
				checked = &v
			}
			rc.emitActionChecked(n, act, "", checked)
		})
	}
	keys := asArray(props["keys"])
	icon := asString(props["icon"])
	btn.Children(func() {
		if busy {
			ui.Text("⠋").Style(monoSmallStyle)
		} else if icon != "" {
			rc.iconGlyph(icon, "")
		}
		if text != "" {
			ui.Text(text)
		}
		if len(keys) > 0 {
			rc.kbdCaps(keys)
		}
	})
	btn = rc.applyNodeMeta(n, btn, "", false)
	_ = btn
}

func (rc *renderContext) switchView(n *Node) {
	props := n.Props
	on := asBoolOr(props["on"], asBoolOr(props["checked"], asBoolOr(props["value"], false)))
	sig := ui.NewSignal(on)
	labelText := firstString(plainText(textProp(props, "text", "label")), props["aria"], props["title"])
	label := labelText
	if label == "" {
		label = "switch"
	}
	disabled := asBoolOr(props["disabled"], false)
	makeSwitch := func() ui.Element {
		var sw ui.Element
		if labelText != "" {
			sw = ui.Switch(sig, labelText)
		} else {
			sw = ui.Switch(sig, "").Label(label)
		}
		sw = sw.Style(rc.styleFor(n, s.Of()))
		if disabled {
			return sw.Disabled(true)
		}
		sw.OnChange(func() {
			v := sig.Peek()
			act := clickActionOf(props)
			if act == "" {
				act = "click"
			}
			rc.emitActionChecked(n, act, "", &v)
		})
		return sw
	}
	keys := asArray(props["keys"])
	icon := asString(props["icon"])
	if icon == "" && len(keys) == 0 {
		field := ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch))
		field = rc.applyNodeMeta(n, field, "", false)
		field.Children(func() { makeSwitch() })
		return
	}
	row := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM))
	row = rc.applyNodeMeta(n, row, "", false)
	row.Children(func() {
		if icon != "" {
			rc.iconGlyph(icon, "")
		}
		makeSwitch()
		if len(keys) > 0 {
			rc.kbdCaps(keys)
		}
	})
}

type selectOption struct {
	value string
	label string
}

func parseSelectOptions(v any) []selectOption {
	arr := asArray(v)
	out := make([]selectOption, 0, len(arr))
	for _, raw := range arr {
		if str, ok := raw.(string); ok {
			out = append(out, selectOption{value: str, label: str})
			continue
		}
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		val := firstString(rec["value"], rec["id"], rec["label"])
		label := firstString(plainText(textProp(rec, "label", "text", "title")), val)
		out = append(out, selectOption{value: val, label: label})
	}
	return out
}

func pickerShaped(props map[string]any) bool {
	if props["items"] != nil || props["scopes"] != nil || props["columns"] != nil ||
		props["layout"] != nil || props["order"] != nil || props["search"] != nil {
		return true
	}
	return false
}

func (rc *renderContext) selectView(n *Node, depth int) {
	props := n.Props
	if pickerShaped(props) {
		rc.pickerView(n, depth)
		return
	}
	options := parseSelectOptions(props["options"])
	if len(options) == 0 {
		if pickerShaped(props) {
			rc.pickerView(n, depth)
			return
		}
		// Fall back to a clean message rather than panicking on a weird shape.
		el := ui.Column().Style(rc.styleFor(n, s.Padding(spaceSM))).Children(func() {
			ui.Text("No options").Style(mutedTextStyle)
		})
		rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "select"), true)
		return
	}
	initial := firstString(asString(props["value"]), asString(props["selected"]))
	if initial == "" {
		initial = options[0].value
	}
	label := firstString(plainText(textProp(props, "label", "aria", "title")), "select")
	item := firstString(props["item"], props["name"], "value")
	style := asString(props["style"])
	if style == "segmented" || (style == "" && asBoolOr(props["segmented"], false)) {
		activeIdx := 0
		labels := make([]string, len(options))
		for i, opt := range options {
			labels[i] = opt.label
			if opt.value == initial {
				activeIdx = i
			}
		}
		idxSig := ui.NewSignal(activeIdx)
		ch := ui.Segmented(idxSig, labels...)
		seg := ch.Label(label)
		seg = seg.Style(rc.styleFor(n, s.Of()))
		if asBoolOr(props["disabled"], false) {
			seg = seg.Disabled(true)
		} else {
			ch.OnChange(func() {
				i := idxSig.Peek()
				if i >= 0 && i < len(options) {
					rc.emitChange(n, item, options[i].value)
				}
			})
		}
		rc.applyNodeMeta(n, seg, "", false)
		return
	}
	sig := ui.NewSignal(initial)
	values := make([]string, len(options))
	nameMap := make(map[string]string, len(options))
	for i, opt := range options {
		values[i] = opt.value
		nameMap[opt.value] = opt.label
	}
	el := ui.SelectNamed(sig, values, func(v string) string {
		if n, ok := nameMap[v]; ok {
			return n
		}
		return v
	}).Label(label).Style(rc.styleFor(n, s.Of(s.MinWidth(140))))
	if asBoolOr(props["disabled"], false) {
		el = el.Disabled(true)
	} else {
		el.OnChange(func() {
			rc.emitChange(n, item, sig.Peek())
		})
	}
	rc.applyNodeMeta(n, el, "", false)
}

// ── editor helpers shared with pickers/prefs ────────────────────────────────

func formatChoiceValue(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case bool:
		return strconv.FormatBool(x)
	}
	if f, ok := asNumber(v); ok {
		return formatNumber(f)
	}
	return fmt.Sprint(v)
}
