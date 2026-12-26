// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"strings"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/markdown"
	"github.com/egoist/mygo/ui/markdown/parser"
	"github.com/egoist/mygo/ui/syntax"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// ── text ────────────────────────────────────────────────────────────────────

func (rc *renderContext) textView(n *Node) {
	props := n.Props
	text := textProp(props, "spans", "text")
	base := rc.styleFor(n, baseTextStyle)

	switch asString(props["wrap"]) {
	case "none":
		base = s.Of(base, s.NoWrap(true))
	}
	if lines, ok := asInt(props["lines"]); ok && lines > 0 {
		base = s.Of(base, s.MaxLines(lines))
	}
	if tr := asString(props["truncate"]); tr == "end" || tr == "start" || tr == "middle" {
		base = s.Of(base, s.SingleLine(true))
	}
	if asString(props["measure"]) == "prose" {
		base = s.Of(base, s.MaxWidth(680))
	}
	if tone := asString(props["tone"]); tone != "" {
		base = s.Of(base, s.TextColor(toneText(toneOf(tone))))
	}

	href := safeHref(props["href"])
	var el ui.Element
	if href != "" {
		label := plainText(text)
		if _, isStr := text.(string); !isStr && len(normalizeSpans(text)) == 0 {
			label = ""
		}
		if textStr, ok := text.(string); ok {
			el = rc.linkText(textStr, href, base)
		} else {
			el = rc.richText(text, base)
			el = el.OnClick(func() { rc.openURL(href) })
		}
		if label != "" {
			el = el.Label(label)
		}
	} else {
		el = rc.richText(text, base)
	}
	el = rc.applyNodeMeta(n, el, plainText(text), true)
	if href == "" && clickActionOf(props) == "" {
		el = el.Selectable()
	}
	_ = el
}

func normalizeSpans(v any) []textSpan {
	segs, _ := normalizeText(v)
	return segs
}

// ── markdown / doc / math ───────────────────────────────────────────────────

func (rc *renderContext) markdownOptions(n *Node) *markdown.Options {
	opts := &markdown.Options{
		Extensions: parser.Default | parser.ExtDollarMath,
		// Relative image paths resolve against the pane's working directory,
		// as the TUI's own markdown view does. Without LoadImage markdown
		// images never load and only their alt text shows.
		LoadImage: rc.loadImage,
		// MyGo beta.15 OnLink reports whether the app handled the click:
		// in-page anchors stay with the view's built-in scrolling and
		// unsupported schemes stay ignored.
		OnLink: func(url string) bool {
			if strings.HasPrefix(url, "#") || safeHref(url) == "" {
				return false
			}
			rc.openURL(url)
			return true
		},
		Math: func(tex string) {
			rc.mathBlock(tex, true)
		},
		Code: map[string]func(b *markdown.CodeBlockView){
			"mermaid": func(b *markdown.CodeBlockView) {
				rc.mermaidBlock(b)
			},
		},
	}
	if asBoolOr(n.Props["preserveLineBreaks"], false) {
		opts.PreserveLineBreaks = true
	}
	return opts
}

// loadImage loads a markdown/el image relative to the surface's base
// directory, caching the decoded source on the renderer's local store so a
// document revision stream does not re-read the same file. The markdown view
// calls it from its own goroutine.
func (rc *renderContext) loadImage(url string) (ui.ImageSource, error) {
	if url == "" {
		return nil, nil
	}
	key := rc.opts.BaseDir + "\x00" + url
	if rc.loc != nil {
		if cached, ok := rc.loc.images.Load(key); ok {
			return cached.(ui.ImageSource), nil
		}
	}
	src, err := markdown.FileImages(rc.opts.BaseDir)(url)
	if err != nil || src == nil {
		return src, err
	}
	if rc.loc != nil {
		rc.loc.images.Store(key, src)
	}
	return src, nil
}

// elImageSource resolves an `el` image's `src`: a blob content address, the
// builtin mark, or a file relative to the base directory.
func (rc *renderContext) elImageSource(raw string) ui.ImageSource {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	if raw == "zeta" {
		return zetaMark
	}
	id := strings.TrimPrefix(raw, "blob:")
	if src, ok := rc.blobImage(id); ok {
		return src
	}
	if src, err := rc.loadImage(raw); err == nil {
		return src
	}
	return nil
}

func (rc *renderContext) mermaidBlock(b *markdown.CodeBlockView) {
	ui.Column().Style(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM), s.Radius(radiusMD), s.Background(codeBg),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.BorderStyle(s.Dashed),
	).Children(func() {
		ui.Row().Style(rowCenterStyle).Children(func() {
			ui.Text("Mermaid diagram").Style(s.Of(monoSmallStyle, s.FontWeight(s.Semibold)))
			ui.Text("source").Style(smallMutedStyle)
		})
		ui.Text(func() string { return strings.TrimRight(b.Code(), "\n") }).
			Style(s.Of(monoSmallStyle, s.NoWrap(true)))
	})
}

func (rc *renderContext) mathBlock(tex string, display bool) {
	ui.Column().Style(s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusMD),
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 0, 3), s.BorderColor(s.Palette.Accent),
	)).Children(func() {
		ui.Text("TeX").Style(smallMutedStyle)
		text := ui.Text(tex).Style(s.Of(monoStyle, s.FontSize(fontMD)))
		if display {
			text = text.Style(s.TextAlign(s.Center), s.FontSize(fontLG))
		}
		_ = text
	})
}

func (rc *renderContext) mdView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	opts := rc.markdownOptions(n)
	var viewEl ui.Element
	if asBoolOr(props["stream"], false) {
		opts.Reveal = &markdown.Reveal{Unit: markdown.AtOnce, Fade: -1}
		viewEl = markdown.Stream(text, false, opts).Element
	} else {
		viewEl = markdown.View(text, opts).Element
	}
	viewEl = viewEl.Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch))))
	viewEl = rc.applyNodeMeta(n, viewEl, firstString(props["aria"], props["title"]), true)
	_ = viewEl
}

func (rc *renderContext) docView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	editable := asBoolOr(props["edit"], false)
	editing := rc.loc.Bool("doc-edit:"+n.ID, false)
	draft := rc.loc.String("doc-draft:"+n.ID, text)
	start := func() {
		if !editable || editing.Peek() {
			return
		}
		draft.Set(text)
		editing.Set(true)
		rc.emit(Event{Ev: "editing", ID: n.ID, On: new(true), Fields: map[string]any{"id": n.ID, "on": true}})
	}
	finish := func(commit bool) {
		if !editing.Peek() {
			return
		}
		cur := draft.Peek()
		editing.Set(false)
		if commit && cur != text {
			rc.emit(Event{Ev: "change", ID: n.ID, Text: cur, Fields: map[string]any{"id": n.ID, "text": cur}})
		}
		rc.emit(Event{Ev: "editing", ID: n.ID, On: new(false), Fields: map[string]any{"id": n.ID, "on": false}})
	}
	root := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM))))
	root = rc.applyNodeMeta(n, root, firstString(props["title"], "document"), true)
	root.Children(func() {
		ui.Show(editing, func() {
			taEdit := ui.TextArea(draft)
			taEdit.OnPaste(func(text string) bool {
				rc.emitPaste(n, text, -1, 0, false)
				return false
			})
			ta := taEdit.Label(firstString(props["title"], "document source")).Style(s.Of(monoStyle, s.Width(s.Fill), s.MinHeight(120), s.Padding(spaceSM),
				s.Radius(radiusMD), s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border)))
			ta.AutoFocus()
			ta = ta.OnFocus(func(in bool) {
				if !in {
					finish(true)
				}
			})
			ta = ta.OnKey(func(ev ui.KeyEvent) bool {
				if ev.Key == ui.KeyEscape {
					finish(false)
					return true
				}
				if ev.Key == ui.KeyEnter && ev.Mods&ui.Cmd != 0 {
					finish(true)
					return true
				}
				return false
			})
		}, func() {
			renderView := func() {
				opts := rc.markdownOptions(n)
				view := markdown.View(text, opts).Element
				view = view.Style(s.Width(s.Fill))
				_ = view
			}
			if editable {
				// The non-editing view responds to a double click only when
				// the wrapper receives it; MyGo pointers report clicks=2.
				ui.Box().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Width(s.Fill)).
					OnPointer(func(ev ui.PointerEvent) {
						if ev.Kind == ui.PointerPress && ev.Button == 0 && ev.Clicks == 2 {
							start()
						}
					}).Children(renderView)
				return
			}
			renderView()
		})
		comments := asArray(props["comments"])
		if len(comments) > 0 {
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS)).Children(func() {
				for i, raw := range comments {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					id := firstString(rec["id"], fmt.Sprint(i))
					_ = id
					ui.Column().Style(
						s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2),
						s.Padding(spaceXS, spaceSM), s.Background(s.Palette.Surface),
						s.BorderWidth(0, 0, 0, 2), s.BorderColor(s.Palette.Accent), s.Radius(radiusSM),
					).Children(func() {
						if quote := asString(rec["quote"]); quote != "" {
							ui.Text(quote).Style(s.Of(mutedTextStyle, s.Italic(true)))
						}
						if note := asString(rec["note"]); note != "" {
							ui.Text(note).Style(baseTextStyle)
						}
					})
				}
			})
		}
	})
}

func (rc *renderContext) mathView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	display := asBoolOr(props["display"], false)
	style := s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusMD),
		s.Background(s.Palette.Surface),
		s.BorderWidth(0, 0, 0, 3), s.BorderColor(s.Palette.Accent),
	)
	el := ui.Column().Style(rc.styleFor(n, style))
	el = rc.applyNodeMeta(n, el, firstString(text, props["aria"], "math"), true)
	el.Children(func() {
		ui.Text("TeX").Style(smallMutedStyle)
		txt := ui.Text(text).Style(s.Of(monoStyle, s.FontSize(fontMD)))
		if display {
			txt.Style(s.TextAlign(s.Center), s.FontSize(fontXL), s.Padding(spaceXS, 0))
		}
	})
}

// ── code / diff / ansi / rows ───────────────────────────────────────────────

func tokenStyle(kind syntax.TokenKind) s.Attr {
	switch kind {
	case syntax.TokenComment:
		return s.Of(s.TextColor(s.Palette.TextMuted), s.Italic(true))
	case syntax.TokenString, syntax.TokenEscape, syntax.TokenRegexp:
		return s.TextColor(s.Palette.Success)
	case syntax.TokenNumber, syntax.TokenConstant:
		return s.TextColor(s.Palette.Warning)
	case syntax.TokenKeyword, syntax.TokenType:
		return s.TextColor(colorPending)
	case syntax.TokenFunction, syntax.TokenProperty:
		return s.TextColor(colorInfo)
	case syntax.TokenTag, syntax.TokenAttribute, syntax.TokenLink:
		return s.TextColor(s.Palette.Accent)
	case syntax.TokenInserted:
		return s.TextColor(s.Palette.Success)
	case syntax.TokenDeleted:
		return s.TextColor(s.Palette.Danger)
	case syntax.TokenInvalid:
		return s.Of(s.TextColor(s.Palette.Danger), s.Underline(true))
	}
	return s.Attr{}
}

func highlightCodeLines(text, langName, path string) [][]ui.Span {
	lines := strings.Split(text, "\n")
	lang := syntax.LanguageNamed(langName)
	if lang == nil && path != "" {
		lang = syntax.LanguageFor(path)
	}
	if lang == nil || lang.Tokenizer == nil {
		out := make([][]ui.Span, len(lines))
		for i, line := range lines {
			out[i] = []ui.Span{{Text: line}}
		}
		return out
	}
	out := make([][]ui.Span, len(lines))
	var state uint64
	for i, line := range lines {
		tokens, next := lang.Tokenizer.Tokenize(line, state, nil)
		state = next
		spans := make([]ui.Span, 0, len(tokens)+1)
		prev := 0
		for _, tok := range tokens {
			end := tok.End
			if end < prev {
				end = prev
			}
			if end > len(line) {
				end = len(line)
			}
			if end > prev {
				sp := ui.Span{Text: line[prev:end]}
				if st := tokenStyle(tok.Kind); st != (s.Attr{}) {
					sp.Style = st
				}
				spans = append(spans, sp)
			}
			prev = end
		}
		if prev < len(line) {
			spans = append(spans, ui.Span{Text: line[prev:]})
		}
		out[i] = spans
	}
	return out
}

type codeLineMark struct {
	tone Tone
	heat float64
}

type codeFold struct {
	from  int
	to    int
	label string
	open  bool
	tone  Tone
}

func (rc *renderContext) codeView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	path := asString(props["path"])
	lang := asString(props["lang"])
	textLines := strings.Split(text, "\n")
	lineCount := len(textLines)
	showNumbers := asBoolOr(props["numbers"], false)
	wrap := asBoolOr(props["wrap"], false)

	startNum := intOr(props["start"], 1)
	nums := make([]int, lineCount)
	if explicit := asArray(props["nums"]); len(explicit) == lineCount {
		ascending := true
		prev := 0
		for i, raw := range explicit {
			v, ok := asInt(raw)
			if !ok {
				ascending = false
				break
			}
			if i > 0 && v <= prev {
				ascending = false
			}
			nums[i] = v
			prev = v
		}
		if !ascending {
			for i := range nums {
				nums[i] = startNum + i
			}
		}
	} else {
		for i := range nums {
			nums[i] = startNum + i
		}
	}
	marks := map[int]codeLineMark{}
	for _, raw := range asArray(props["marks"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		if line, ok := asInt(rec["line"]); ok {
			marks[line] = codeLineMark{tone: toneOf(rec["tone"]), heat: numOr(rec["heat"], 0)}
		}
	}
	folds := map[int]codeFold{}
	for i, raw := range asArray(props["folds"]) {
		rec := asRecord(raw)
		if rec == nil {
			continue
		}
		from, okFrom := asInt(rec["from"])
		to, okTo := asInt(rec["to"])
		if !okFrom || !okTo || to < from {
			continue
		}
		label := asString(rec["label"])
		if label == "" {
			if from == to {
				label = fmt.Sprintf("… [%d]", from)
			} else {
				label = fmt.Sprintf("… [%d-%d]", from, to)
			}
		}
		_ = i
		folds[from] = codeFold{from: from, to: to, label: label, open: asBoolOr(rec["open"], false), tone: toneOf(rec["tone"])}
	}
	spansByLine := highlightCodeLines(text, lang, path)

	// Preview clipping.
	previewLines := -1
	if preview := asRecord(props["preview"]); preview != nil {
		if v, ok := asInt(preview["lines"]); ok && v >= 0 {
			previewLines = v
		}
	}
	clipped := previewLines >= 0 && previewLines < lineCount
	expanded := rc.loc.Bool("code-expanded:"+n.ID, false)

	codeEl := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS), s.Padding(spaceSM),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(codeBorder),
	)))
	codeEl = rc.applyNodeMeta(n, codeEl, firstString(path, lang, props["aria"], "code"), true)
	codeEl.Children(func() {
		if head := firstString(path, lang); head != "" {
			ui.Text(head).Style(monoSmallStyle)
		}
		var buildLines func(limit int)
		renderLines := func(limit int) {
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Overflow(s.ScrollX)).Children(func() {
				buildLines(limit)
			})
		}
		buildLines = func(limit int) {
			if limit > lineCount {
				limit = lineCount
			}
			lineW := float32(34)
			if showNumbers {
				lineW = float32(len(fmt.Sprint(nums[lineCount-1])))*8 + 14
			}
			for i := 0; i < limit; i++ {
				lineNo := nums[i]
				if fold, ok := folds[lineNo]; ok {
					openSig := rc.loc.Bool(fmt.Sprintf("fold:%s:%d", n.ID, lineNo), fold.open)
					// Find the index whose line number equals fold.to.
					endIdx := i
					for j := i; j < lineCount; j++ {
						if nums[j] == fold.to {
							endIdx = j
							break
						}
					}
					ui.Show(openSig, func() {
						for j := i; j <= endIdx && j < limit; j++ {
							rc.codeLineRow(n, nums[j], spansByLine[j], showNumbers, lineW, wrap, marks, false, nil, nil)
						}
					}, func() {
						ui.Button("").Style(
							s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Start), s.Gap(spaceSM),
							s.Padding(0, spaceXS), s.Radius(radiusSM), s.Background(backgroundColorForTone(folds[lineNo].tone)),
							s.BorderWidth(0), s.FontSize(fontSM), s.TextColor(s.Palette.Text),
						).Label(fold.label).OnClick(func() {
							openSig.Set(true)
						}).Children(func() {
							if showNumbers {
								ui.Text(fmt.Sprint(lineNo)).Style(s.Of(monoSmallStyle, s.Width(lineW), s.TextAlign(s.End), s.NoShrink(true)))
							}
							ui.Text(fold.label).Style(monoStyle)
						})
					})
					i = endIdx
					continue
				}
				rc.codeLineRow(n, lineNo, spansByLine[i], showNumbers, lineW, wrap, marks, false, nil, nil)
			}
		}
		if clipped {
			ui.Show(expanded, func() {
				renderLines(lineCount)
			}, func() {
				renderLines(previewLines)
				remaining := lineCount - previewLines
				ui.Button(fmt.Sprintf("%d more lines", remaining)).Style(buttonSmallStyle).OnClick(func() {
					expanded.Set(true)
				})
			})
		} else {
			renderLines(lineCount)
		}
	})
}

func backgroundColorForTone(tone Tone) s.Color {
	switch tone {
	case ToneNeutral, "":
		return s.Palette.Background
	default:
		return toneSoftBg(tone)
	}
}

func (rc *renderContext) codeLineRow(n *Node, lineNo int, spans []ui.Span, showNumbers bool, lineW float32, wrap bool, marks map[int]codeLineMark, isFold bool, _ any, __ any) {
	rowStyle := s.Of(s.Direction(s.Horizontal), s.Align(s.Start), s.Width(s.Fill), s.Padding(0, spaceXS))
	if mark, ok := marks[lineNo]; ok {
		if mark.tone != "" && mark.tone != ToneNeutral {
			rowStyle = s.Of(rowStyle, s.Background(toneSoftBg(mark.tone)))
		} else if mark.heat > 0 {
			h := mark.heat
			if h > 1 {
				h = 1
			}
			rowStyle = s.Of(rowStyle, s.Background(s.Palette.Accent.Alpha(float32(0.08+0.25*h))))
		}
	}
	ui.Row().Style(rowStyle).Children(func() {
		if showNumbers {
			ui.Text(fmt.Sprint(lineNo)).Style(s.Of(monoSmallStyle, s.Width(lineW), s.TextAlign(s.End), s.NoShrink(true), s.PaddingRight(spaceXS)))
		}
		lineStyle := s.Of(monoStyle)
		if !wrap {
			lineStyle = s.Of(lineStyle, s.NoWrap(true))
		}
		if len(spans) == 0 {
			ui.Text(" ").Style(lineStyle)
			return
		}
		lineEl := ui.Spans(spans).Style(lineStyle)
		_ = lineEl
	})
	_ = n
	_ = isFold
}

func (rc *renderContext) diffView(n *Node) {
	props := n.Props
	path := asString(props["path"])
	type diffRow struct {
		kind string
		text string
	}
	rowKind := func(line string) string {
		switch {
		case strings.HasPrefix(line, "+++"), strings.HasPrefix(line, "---"),
			strings.HasPrefix(line, "diff "), strings.HasPrefix(line, "index "), strings.HasPrefix(line, "@@"):
			return "meta"
		case strings.HasPrefix(line, "+"):
			return "add"
		case strings.HasPrefix(line, "-"):
			return "del"
		default:
			return "context"
		}
	}
	var rows []diffRow
	hunks := asArray(props["hunks"])
	if len(hunks) > 0 {
		for _, raw := range hunks {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			oldStart := intOr(rec["oldStart"], 0)
			newStart := intOr(rec["newStart"], 0)
			rows = append(rows, diffRow{kind: "meta", text: fmt.Sprintf("@@ -%d +%d @@", oldStart, newStart)})
			for _, rawLine := range asArray(rec["lines"]) {
				line := asString(rawLine)
				rows = append(rows, diffRow{kind: rowKind(line), text: line})
			}
		}
	} else {
		for _, line := range strings.Split(asString(props["text"]), "\n") {
			rows = append(rows, diffRow{kind: rowKind(line), text: line})
		}
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.Padding(spaceSM),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(codeBorder),
	)))
	el = rc.applyNodeMeta(n, el, firstString(path, "diff"), true)
	el.Children(func() {
		if path != "" {
			ui.Text(path).Style(monoSmallStyle)
		}
		ui.Box().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Overflow(s.ScrollX)).Children(func() {
			for _, row := range rows {
				base := s.Of(monoStyle, s.NoWrap(true), s.Padding(1, spaceXS), s.Width(s.Fill))
				text := row.text
				if text == "" {
					text = " "
				}
				switch row.kind {
				case "add":
					base = s.Of(base, s.Background(bgSuccess), s.TextColor(s.Palette.Success))
				case "del":
					base = s.Of(base, s.Background(bgError), s.TextColor(s.Palette.Danger))
				case "meta":
					base = s.Of(base, s.Background(s.Palette.Surface), s.TextColor(s.Palette.TextMuted))
				}
				ui.Text(text).Style(base)
			}
		})
	})
}

func (rc *renderContext) ansiView(n *Node) {
	props := n.Props
	text := asString(props["text"])
	spans := ansiSpans(text)
	box := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS), s.Padding(spaceSM),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(codeBorder),
		s.Overflow(s.ScrollBoth),
	)))
	if h, ok := rc.extentValue(props["height"]); ok {
		box = box.Style(s.MaxHeight(h))
	} else if h, ok := rc.extentValue(props["maxHeight"]); ok {
		box = box.Style(s.MaxHeight(h))
	} else if asBoolOr(props["follow"], false) {
		box = box.Style(s.MaxHeight(320))
	}
	box = rc.applyNodeMeta(n, box, firstString(props["aria"], props["title"], "output"), true)
	box.Children(func() {
		spansEl := ui.Spans(spans).Style(s.Of(monoStyle, s.NoWrap(true)))
		_ = spansEl
	})
}

func (rc *renderContext) rowsView(n *Node) {
	props := n.Props
	lines := make([]string, 0)
	for _, raw := range asArray(props["lines"]) {
		lines = append(lines, asString(raw))
	}
	if len(lines) == 0 {
		lines = strings.Split(asString(props["text"]), "\n")
	}
	spans := ansiSpans(strings.Join(lines, "\n"))
	box := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Padding(spaceSM),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(codeBorder),
		s.Overflow(s.ScrollBoth),
	)))
	box = rc.applyNodeMeta(n, box, firstString(props["aria"], props["title"], "rows"), true)
	box.Children(func() {
		ui.Spans(spans).Style(s.Of(monoStyle, s.NoWrap(true)))
	})
}

// ── kv / json ───────────────────────────────────────────────────────────────

func (rc *renderContext) kvView(n *Node, depth int) {
	props := n.Props
	items := asArray(props["items"])
	inline := asString(props["layout"]) == "inline"
	if len(items) == 0 {
		ui.Column().Style(rc.styleFor(n, s.Gap(spaceXS))).Children(func() {
			rc.children(n, depth)
		})
		return
	}
	if inline {
		row := ui.Row().Style(rc.styleFor(n, s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true))))
		row = rc.applyNodeMeta(n, row, firstString(props["aria"], props["title"], "details"), true)
		row.Children(func() {
			for _, raw := range items {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)).Children(func() {
					rc.richText(rec["k"], mutedTextStyle)
					rc.richText(rec["v"], baseTextStyle)
				})
			}
		})
		return
	}
	col := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusMD), s.Background(s.Palette.Surface),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	col = rc.applyNodeMeta(n, col, firstString(props["aria"], props["title"], "details"), true)
	col.Children(func() {
		for _, raw := range items {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceSM)).Children(func() {
				key := ui.Box().Style(s.Width(120), s.NoShrink(true)).Children(func() {
					rc.richText(rec["k"], mutedTextStyle)
				})
				_ = key
				val := ui.Box().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
					rc.richText(rec["v"], baseTextStyle)
				})
				_ = val
			})
		}
	})
}

func (rc *renderContext) jsonView(n *Node) {
	props := n.Props
	value := props["value"]
	open := intOr(props["open"], 0)
	if open < 0 {
		open = 0
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.Padding(spaceSM),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(codeBorder),
	)))
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "JSON"), true)
	el.Children(func() {
		entries := jsonEntries(value)
		if !jsonIsContainer(value) || len(entries) == 0 {
			ui.Text(jsonPreview(value)).Style(monoStyle)
			return
		}
		rc.jsonEntriesView(n, entries, 0, open)
	})
}

func (rc *renderContext) jsonEntriesView(n *Node, entries [][2]any, depth, open int) {
	for _, pair := range entries {
		name := asString(pair[0])
		val := pair[1]
		childEntries := jsonEntries(val)
		if jsonIsContainer(val) && len(childEntries) > 0 && depth < open && depth < 32 {
			key := fmt.Sprintf("json:%s:%d:%s", n.ID, depth, name)
			expand := rc.loc.Bool(key, true)
			row := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
				s.Cursor(s.CursorPointer), s.Padding(1, 2), s.Radius(3),
				s.Hover(s.Background(s.Palette.SurfaceHover))).Focusable().Role(ui.RoleButton)
			row = row.OnClick(func() {
				expand.Set(!expand.Peek())
			})
			row.Children(func() {
				disclosureElement(func() bool { return expand.Get() })
				ui.Text(name).Style(s.Of(monoStyle, s.TextColor(s.Palette.Accent)))
				ui.Text(jsonContainerSize(val)).Style(monoSmallStyle)
			})
			ui.Show(expand, func() {
				ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.PaddingLeft(spaceMD)).Children(func() {
					rc.jsonEntriesView(n, childEntries, depth+1, open)
				})
			})
			continue
		}
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(2)).Children(func() {
			ui.Text(name).Style(s.Of(monoStyle, s.TextColor(s.Palette.Accent)))
			ui.Text(":").Style(monoSmallStyle)
			ui.Text(jsonPreview(val)).Style(s.Of(monoSmallStyle, s.TextColor(s.Palette.Text)))
		})
	}
}

func jsonContainerSize(v any) string {
	entries := jsonEntries(v)
	if entries == nil {
		return "{}"
	}
	if _, ok := v.([]any); ok {
		return fmt.Sprintf("[%d]", len(entries))
	}
	switch fmt.Sprintf("%T", v) {
	case "[]interface {}":
		return fmt.Sprintf("[%d]", len(entries))
	}
	return fmt.Sprintf("{%d}", len(entries))
}

// ── trace / stacktrace / attachment ─────────────────────────────────────────

func (rc *renderContext) traceView(n *Node, depth int) {
	props := n.Props
	title := firstString(props["title"], props["summary"])
	status := asString(props["status"])
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusMD), s.Background(s.Palette.Surface),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, firstString(title, props["aria"], "trace"), true)
	el.Children(func() {
		if title != "" || status != "" {
			ui.Row().Style(rowCenterStyle).Children(func() {
				if title != "" {
					ui.Text(title).Style(s.Of(strongTextStyle, s.Grow(1)))
				}
				if status != "" {
					ui.Text(status).Style(s.Of(smallMutedStyle, s.TextColor(toneText(statusTone(status)))))
				}
			})
		}
		for i, raw := range asArray(props["lines"]) {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			lineTitle := asString(rec["title"])
			target := asString(rec["target"])
			lineStatus := asString(rec["status"])
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
				ui.Text(fmt.Sprintf("%d.", i+1)).Style(s.Of(monoSmallStyle, s.Width(24)))
				text := lineTitle
				if target != "" {
					if text != "" {
						text += " "
					}
					text += target
				}
				ui.Text(text).Style(s.Of(baseTextStyle, s.Grow(1), s.SingleLine(true)))
				if lineStatus != "" {
					ui.Text(lineStatus).Style(smallMutedStyle)
				}
			})
		}
		if len(n.Children) > 0 {
			ui.Column().Style(s.Gap(spaceXS)).Children(func() { rc.children(n, depth) })
		}
	})
}

func (rc *renderContext) stacktraceView(n *Node) {
	props := n.Props
	errRec := asRecord(props["error"])
	errType := asString(errRec["type"])
	errMsg := asString(errRec["message"])
	head := strings.TrimSpace(errType + ": " + errMsg)
	if errType != "" && errMsg == "" {
		head = errType
	} else if errType == "" {
		head = errMsg
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(4), s.Padding(spaceSM, spaceMD),
		s.Radius(radiusMD), s.Background(codeBg), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, firstString(head, props["aria"], "stack trace"), true)
	el.Children(func() {
		if head != "" {
			ui.Text(head).Style(s.Of(strongTextStyle, s.TextColor(s.Palette.Danger)))
		}
		for _, raw := range asArray(props["frames"]) {
			rec := asRecord(raw)
			if rec == nil {
				continue
			}
			fn := firstString(rec["fn"], "<anonymous>")
			file := asString(rec["file"])
			line, hasLine := asInt(rec["line"])
			col, hasCol := asInt(rec["col"])
			at := file
			if hasLine {
				at += fmt.Sprintf(":%d", line)
			}
			if hasCol {
				at += fmt.Sprintf(":%d", col)
			}
			if at != "" {
				at = " (" + at + ")"
			}
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceXS)).Children(func() {
				ui.Text("at").Style(monoSmallStyle)
				ui.Text(fn).Style(monoStyle)
				if at != "" {
					ui.Text(at).Style(monoSmallStyle)
				}
			})
		}
	})
}

func (rc *renderContext) attachmentView(n *Node) {
	props := n.Props
	path := asString(props["path"])
	base := ""
	if path != "" {
		parts := strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' })
		if len(parts) > 0 {
			base = parts[len(parts)-1]
		}
	}
	name := firstString(props["name"], props["title"], base, "attachment")
	mime := firstString(props["mime"], props["type"])
	ext := asString(props["ext"])
	if ext == "" {
		if i := strings.LastIndex(name, "."); i >= 0 && i+1 < len(name) {
			ext = strings.ToUpper(name[i+1:])
		}
	}
	var meta string
	if rawSize, ok := props["size"]; ok && rawSize != nil {
		if f, ok := asNumber(rawSize); ok {
			meta = formatFileSize(f)
		} else {
			meta = asString(rawSize)
		}
	}
	if m := asString(props["meta"]); m != "" {
		meta = m
	} else {
		parts := make([]string, 0, 2)
		if ext != "" {
			parts = append(parts, ext)
		} else if mime != "" {
			parts = append(parts, mime)
		}
		if meta != "" {
			parts = append(parts, meta)
		}
		meta = strings.Join(parts, " · ")
	}
	target := ""
	if href := asString(props["href"]); href != "" && strings.HasPrefix(strings.ToLower(href), "http") ||
		strings.HasPrefix(strings.ToLower(asString(props["href"])), "file:") {
		target = safeHref(props["href"])
	}
	if target == "" {
		target = absoluteFileURL(path)
	}
	if target == "" {
		if u := asString(props["url"]); u != "" && (strings.HasPrefix(strings.ToLower(u), "http") || strings.HasPrefix(strings.ToLower(u), "file:")) {
			target = safeHref(u)
		}
	}
	el := ui.Row().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceXS, spaceSM), s.Radius(radiusMD),
		s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, name, true)
	el.Children(func() {
		rc.iconGlyph("file", "")
		if target != "" {
			rc.linkText(name, target, s.Of(baseTextStyle, s.FontWeight(s.Medium)))
		} else {
			ui.Text(name).Style(s.Of(baseTextStyle, s.FontWeight(s.Medium)))
		}
		if meta != "" {
			ui.Text(meta).Style(smallMutedStyle)
		}
	})
}

// ── inline chrome: seg / badge / kbd / icon ─────────────────────────────────

func (rc *renderContext) segView(n *Node) {
	props := n.Props
	text := textProp(props, "spans", "text", "label")
	icon := asString(props["icon"])
	el := ui.Row().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4),
		s.Padding(1, 6), s.Radius(radiusSM), s.Background(s.Palette.Surface),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border), s.FontSize(fontSM),
	)))
	el = rc.applyNodeMeta(n, el, plainText(text), true)
	el.Children(func() {
		if icon != "" {
			rc.iconGlyph(icon, "")
		}
		rc.richText(text, s.Of(s.TextColor(s.Palette.TextMuted)))
	})
}

func (rc *renderContext) badgeView(n *Node) {
	props := n.Props
	text := textProp(props, "text", "label")
	if text == nil {
		text = "badge"
	}
	tone := toneOf(props["tone"])
	el := ui.Row().Style(rc.styleFor(n, badgeStyle(tone)))
	el = rc.applyNodeMeta(n, el, plainText(text), true)
	el.Children(func() {
		rc.richText(text, s.Of(s.FontSize(fontXS), s.TextColor(toneText(tone))))
	})
}

func (rc *renderContext) kbdView(n *Node) {
	keys := make([]string, 0)
	for _, raw := range asArray(n.Props["keys"]) {
		if k := asString(raw); k != "" {
			keys = append(keys, k)
		}
	}
	row := rc.kbdRow(keys)
	row = rc.applyNodeMeta(n, row, firstString(n.Props["aria"], n.Props["title"], "keys"), true)
	_ = row
}

func (rc *renderContext) kbdCaps(keys any) {
	arr := asArray(keys)
	list := make([]string, 0, len(arr))
	for _, raw := range arr {
		if k := asString(raw); k != "" {
			list = append(list, k)
		}
	}
	rc.kbdRow(list)
}

func (rc *renderContext) kbdRow(keys []string) ui.Element {
	row := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(3))
	row.Children(func() {
		for _, key := range keys {
			ui.Text(key).Style(keyCapStyle)
		}
		if len(keys) == 0 {
			ui.Icon(widgets.Icons.Keyboard).Style(iconStyle, s.Width(iconSize), s.Height(iconSize))
		}
	})
	return row
}

var iconGlyphs = map[string]string{
	"check":             "✓",
	"x":                 "✕",
	"plus":              "+",
	"minus":             "−",
	"arrow-up":          "↑",
	"arrow-down":        "↓",
	"arrow-left":        "←",
	"arrow-right":       "→",
	"chevron-up":        "⌃",
	"chevron-down":      "⌄",
	"chevron-left":      "‹",
	"chevron-right":     "›",
	"chev-up":           "⌃",
	"chev-down":         "⌄",
	"chev-l":            "‹",
	"chev-r":            "›",
	"chev":              "⌄",
	"cpu":               "▣",
	"users":             "☰",
	"brain":             "✦",
	"wand":              "✦",
	"sparkles":          "✦",
	"keyboard":          "⌨",
	"type":              "⌨",
	"corner-down-right": "↳",
	"commit":            "●",
	"open":              "↗",
	"search":            "⌕",
	"copy":              "⧉",
	"warning":           "⚠",
	"info":              "ℹ",
	"error":             "⊗",
	"success":           "✓",
	"clock":             "◷",
	"play":              "▶",
	"pause":             "❚❚",
	"stop":              "■",
	"send":              "➤",
	"settings":          "⚙",
	"folder":            "▤",
	"file":              "▤",
	"terminal":          ">_",
	"link":              "↗",
	"lock":              "⚿",
	"image":             "▧",
	"globe":             "◱",
	"web":               "◱",
	"close":             "×",
	"more":              "…",
	"retry":             "↻",
	"rewind":            "↶",
	"fork":              "⑂",
	"branch":            "⑂",
}

func iconGlyphFor(name string) string {
	if glyph, ok := iconGlyphs[name]; ok {
		return glyph
	}
	return ""
}

// iconGlyph creates an icon element in the current parent.
func (rc *renderContext) iconGlyph(name, label string) {
	if svg := widgets.NamedIcon(name); svg != nil {
		el := ui.Icon(svg).Style(iconStyle, s.Width(iconSize), s.Height(iconSize))
		if label != "" {
			el = el.Label(label)
		} else if name != "" {
			el = el.Label(name)
		}
		_ = el
		return
	}
	glyph := iconGlyphFor(name)
	if glyph == "" {
		glyph = name
		if label != "" {
			glyph = label
		}
	}
	el := ui.Text(glyph).Style(iconStyle)
	if label != "" {
		el = el.Label(label)
	} else if name != "" {
		el = el.Label(name)
	}
	_ = el
}

func disclosureElement(open func() bool) ui.Element {
	return ui.Icon(func() *ui.SVG {
		if open() {
			return widgets.Icons.ChevronDown
		}
		return widgets.Icons.ChevronRight
	}).Style(s.Of(s.Width(iconSize), s.Height(iconSize), s.TextColor(s.Palette.TextMuted)))
}

func chevronRightElement() ui.Element {
	return ui.Icon(widgets.Icons.ChevronRight).Style(
		s.Of(s.Width(iconSize), s.Height(iconSize), s.TextColor(s.Palette.TextMuted)),
	)
}

func closeIconElement() ui.Element {
	return ui.Icon(widgets.Icons.Close).Style(
		s.Of(s.Width(iconSize), s.Height(iconSize), s.TextColor(s.Palette.TextMuted)),
	)
}

func dotElement(color s.Color) ui.Element {
	return ui.Box().Style(
		s.Width(theme.DotSize), s.Height(theme.DotSize),
		s.Radius(radiusPill), s.Background(color),
	)
}

func (rc *renderContext) iconView(n *Node) {
	props := n.Props
	name := asString(props["name"])
	label := firstString(props["aria"], props["title"], name)
	if svg := widgets.NamedIcon(name); svg != nil {
		el := ui.Icon(svg).Style(rc.styleFor(n, s.Of(iconStyle, s.Width(iconSize), s.Height(iconSize))))
		if label != "" {
			el = el.Label(label)
		}
		el = rc.applyNodeMeta(n, el, label, true)
		_ = el
		return
	}
	glyph := iconGlyphFor(name)
	if glyph == "" {
		glyph = label
	}
	el := ui.Text(glyph).Style(rc.styleFor(n, iconStyle))
	if label != "" {
		el = el.Label(label)
	}
	el = rc.applyNodeMeta(n, el, label, true)
	_ = el
}

// ── shell ───────────────────────────────────────────────────────────────────

func (rc *renderContext) shellView(n *Node) {
	props := n.Props
	presentation := asRecord(props["presentation"])
	rows := asArray(presentation["rows"])
	if rows == nil {
		rows = asArray(props["rows"])
	}
	steps := asBoolOr(props["steps"], false)
	cwd := asString(props["cwd"])
	output := asString(presentation["output"])
	message := textProp(presentation, "message")
	if message == nil {
		message = textProp(props, "message")
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
		s.Padding(spaceSM), s.Radius(radiusMD), s.Background(codeBg),
		s.BorderWidth(1), s.BorderColor(codeBorder),
	)))
	el = rc.applyNodeMeta(n, el, firstString(cwd, props["aria"], props["title"], "shell"), true)
	el.Children(func() {
		if cwd != "" {
			ui.Text(cwd).Style(monoSmallStyle)
		}
		if len(rows) > 0 {
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2)).Role(ui.RoleTree).Children(func() {
				for i, raw := range rows {
					rec := asRecord(raw)
					if rec == nil {
						continue
					}
					rowID := firstString(rec["id"], fmt.Sprint(i))
					_ = rowID
					segments := asArray(rec["segments"])
					effects := asArray(rec["effects"])
					key := asString(rec["node"])
					if key == "" {
						for _, segRaw := range segments {
							seg := asRecord(segRaw)
							if seg == nil {
								continue
							}
							if k := firstString(seg["executionNode"], seg["node"]); k != "" {
								key = k
								break
							}
						}
					}
					depth := intOr(rec["depth"], 0)
					if depth < 0 {
						depth = 0
					}
					if depth > 12 {
						depth = 12
					}
					rowStyle := s.Of(
						s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
						s.Padding(2, spaceXS), s.PaddingLeft(float32(4+depth*16)),
						s.Radius(radiusSM), s.Width(s.Fill), s.Background(s.Palette.Background),
					)
					if asBoolOr(rec["active"], false) {
						rowStyle = s.Of(rowStyle, s.Background(s.Palette.SurfacePressed))
					}
					row := ui.Row().Style(rowStyle)
					if steps && key != "" {
						row = row.Focusable().Role(ui.RoleButton).OnClick(func() {
							rc.emitActionValue(n, "shell-viz", "select:"+key)
						})
					}
					row.Children(func() {
						if len(segments) > 0 {
							ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(0), s.Wrap(true)).Children(func() {
								for _, segRaw := range segments {
									seg := asRecord(segRaw)
									if seg == nil {
										continue
									}
									sp := textSpan{
										Text:  asString(seg["text"]),
										Style: asString(seg["style"]),
									}
									segStyle := spanAttr(sp.Style)
									if asString(seg["active"]) == "true" || asBoolOr(seg["active"], false) {
										segStyle = s.Of(segStyle, s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
									}
									if st := asString(seg["state"]); st != "" {
										switch st {
										case "error", "fail":
											segStyle = s.Of(segStyle, s.TextColor(s.Palette.Danger))
										case "ok", "done", "success":
											segStyle = s.Of(segStyle, s.TextColor(s.Palette.Success))
										}
									}
									sp.Style = ""
									text := ui.Text(sp.Text).Style(s.Of(monoSmallStyle, segStyle))
									if tip := asString(seg["tip"]); tip != "" {
										text = text.Tooltip(tip)
									}
									_ = text
								}
							})
						}
						for _, effRaw := range effects {
							eff := asRecord(effRaw)
							if eff == nil {
								continue
							}
							txt := strings.TrimSpace(asString(eff["glyph"]) + asString(eff["label"]))
							if txt == "" {
								txt = asString(eff["kind"])
							}
							if txt != "" {
								ui.Text(txt).Style(smallMutedStyle)
							}
						}
						if meta := asString(rec["meta"]); meta != "" {
							ui.Text(meta).Style(smallMutedStyle)
						}
						if detail := asString(rec["detail"]); detail != "" {
							ui.Text(detail).Style(s.Of(smallMutedStyle, s.SingleLine(true)))
						}
					})
				}
			})
		} else if output != "" {
			ui.Text(output).Style(s.Of(monoStyle, s.NoWrap(true)))
		}
		if message != nil && plainText(message) != "" {
			rc.richText(message, baseTextStyle)
		}
	})
}
