// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// ── Prop readers ────────────────────────────────────────────────────────────
// Wire props arrive as JSON-decoded values (float64, string, bool, []any,
// map[string]any), but tests and adapters may pass typed Go values. Every
// reader accepts both and never panics on a missing or wrong-typed prop.

func asRecord(v any) map[string]any {
	switch x := v.(type) {
	case nil:
		return nil
	case map[string]any:
		return x
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() == reflect.Map && rv.Type().Key().Kind() == reflect.String {
		out := make(map[string]any, rv.Len())
		iter := rv.MapRange()
		for iter.Next() {
			out[iter.Key().String()] = iter.Value().Interface()
		}
		return out
	}
	return nil
}

func asArray(v any) []any {
	switch x := v.(type) {
	case nil:
		return nil
	case []any:
		return x
	}
	rv := reflect.ValueOf(v)
	if rv.Kind() == reflect.Slice || rv.Kind() == reflect.Array {
		out := make([]any, rv.Len())
		for i := range out {
			out[i] = rv.Index(i).Interface()
		}
		return out
	}
	return nil
}

func asString(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func asNumber(v any) (float64, bool) {
	switch x := v.(type) {
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return 0, false
		}
		return x, true
	case float32:
		f := float64(x)
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return 0, false
		}
		return f, true
	case int:
		return float64(x), true
	case int8:
		return float64(x), true
	case int16:
		return float64(x), true
	case int32:
		return float64(x), true
	case int64:
		return float64(x), true
	case uint:
		return float64(x), true
	case uint8:
		return float64(x), true
	case uint16:
		return float64(x), true
	case uint32:
		return float64(x), true
	case uint64:
		return float64(x), true
	case json.Number:
		f, err := x.Float64()
		if err == nil && !math.IsNaN(f) && !math.IsInf(f, 0) {
			return f, true
		}
	}
	return 0, false
}

func asInt(v any) (int, bool) {
	f, ok := asNumber(v)
	if !ok {
		return 0, false
	}
	return int(math.Trunc(f)), true
}

func numOr(v any, def float64) float64 {
	if f, ok := asNumber(v); ok {
		return f
	}
	return def
}

func intOr(v any, def int) int {
	if f, ok := asInt(v); ok {
		return f
	}
	return def
}

func boolOr(v any, def bool) bool {
	if b, ok := asBool(v); ok {
		return b
	}
	return def
}

func firstString(vals ...any) string {
	for _, v := range vals {
		if s := asString(v); s != "" {
			return s
		}
	}
	return ""
}

func propString(props map[string]any, keys ...string) string {
	for _, k := range keys {
		if s := asString(props[k]); s != "" {
			return s
		}
	}
	return ""
}

// ── TspText (plain string or styled spans) ──────────────────────────────────

type textSpan struct {
	Text  string
	Style string
	FX    string
	Href  string
}

func normalizeText(v any) (segs []textSpan, plain bool) {
	switch x := v.(type) {
	case nil:
		return nil, true
	case string:
		return []textSpan{{Text: x}}, true
	case Span:
		return []textSpan{{Text: x.Text, Style: x.Style, FX: x.Effect, Href: x.Href}}, false
	case *Span:
		if x == nil {
			return nil, true
		}
		return []textSpan{{Text: x.Text, Style: x.Style, FX: x.Effect, Href: x.Href}}, false
	case []Span:
		out := make([]textSpan, 0, len(x))
		for _, sp := range x {
			out = append(out, textSpan{Text: sp.Text, Style: sp.Style, FX: sp.Effect, Href: sp.Href})
		}
		return out, false
	case []textSpan:
		return x, false
	}
	if arr := asArray(v); arr != nil {
		out := make([]textSpan, 0, len(arr))
		for _, item := range arr {
			switch sp := item.(type) {
			case string:
				out = append(out, textSpan{Text: sp})
			case Span:
				out = append(out, textSpan{Text: sp.Text, Style: sp.Style, FX: sp.Effect, Href: sp.Href})
			default:
				rec := asRecord(item)
				if rec == nil {
					continue
				}
				out = append(out, textSpan{
					Text:  firstString(rec["t"], rec["text"]),
					Style: firstString(rec["s"], rec["style"], rec["class"]),
					FX:    firstString(rec["fx"], rec["effect"]),
					Href:  asString(rec["href"]),
				})
			}
		}
		return out, false
	}
	return []textSpan{{Text: fmt.Sprint(v)}}, true
}

func plainText(v any) string {
	segs, _ := normalizeText(v)
	if len(segs) == 0 {
		return ""
	}
	var b strings.Builder
	for _, sp := range segs {
		b.WriteString(sp.Text)
	}
	return b.String()
}

func textProp(props map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := props[k]; ok && v != nil {
			return v
		}
	}
	return nil
}

// safeHref returns href when it is a link a surface may open; every scheme
// but http, https, mailto and file is rejected, as are control characters.
func safeHref(v any) string {
	href := asString(v)
	if href == "" {
		return ""
	}
	for _, r := range href {
		if r < 0x20 || r == 0x7f {
			return ""
		}
	}
	if strings.HasPrefix(href, "#") || strings.HasPrefix(href, "?") || strings.HasPrefix(href, "/") ||
		strings.HasPrefix(href, "./") || strings.HasPrefix(href, "../") {
		return href
	}
	if i := strings.IndexByte(href, ':'); i > 0 {
		scheme := strings.ToLower(href[:i])
		for _, r := range scheme {
			if !(r >= 'a' && r <= 'z') && !(r >= '0' && r <= '9') && r != '+' && r != '.' && r != '-' {
				return ""
			}
		}
		switch scheme {
		case "http", "https", "mailto", "file":
			return href
		default:
			return ""
		}
	}
	return href
}

func absoluteFileURL(path string) string {
	path = strings.ReplaceAll(path, "\\", "/")
	switch {
	case strings.HasPrefix(strings.ToLower(path), "file:"):
		return safeHref(path)
	case strings.HasPrefix(path, "//"):
		return "file:" + path
	case strings.HasPrefix(path, "/"):
		return "file://" + path
	case len(path) >= 3 && isDrive(path[0]) && path[1] == ':' && path[2] == '/':
		return "file:///" + path
	}
	return ""
}

func isDrive(b byte) bool {
	return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z')
}

// ── Style building helpers ──────────────────────────────────────────────────

// spanAttr translates a TspSpan token list into MyGo text styles.
func spanAttr(tokenList string) s.Attr {
	if strings.TrimSpace(tokenList) == "" {
		return s.Attr{}
	}
	attrs := make([]s.Attr, 0, 4)
	for _, tok := range strings.Fields(tokenList) {
		switch tok {
		case "muted", "dim":
			attrs = append(attrs, s.TextColor(s.Palette.TextMuted))
		case "strong":
			attrs = append(attrs, s.FontWeight(s.Semibold), s.TextColor(s.Palette.Text))
		case "em", "italic":
			attrs = append(attrs, s.Italic(true))
		case "accent", "link", "path":
			attrs = append(attrs, s.TextColor(s.Palette.Accent))
		case "success":
			attrs = append(attrs, s.TextColor(s.Palette.Success))
		case "ins":
			attrs = append(attrs, s.TextColor(s.Palette.Success), s.Underline(true))
		case "warning":
			attrs = append(attrs, s.TextColor(s.Palette.Warning))
		case "error":
			attrs = append(attrs, s.TextColor(s.Palette.Danger))
		case "del":
			attrs = append(attrs, s.TextColor(s.Palette.Danger), s.Strikethrough(true))
		case "strike":
			attrs = append(attrs, s.Strikethrough(true))
		case "info":
			attrs = append(attrs, s.TextColor(colorInfo))
		case "pending":
			attrs = append(attrs, s.TextColor(colorPending))
		case "user":
			attrs = append(attrs, s.TextColor(colorUser))
		case "code":
			attrs = append(attrs, s.Font("monospace"), s.FontSize(fontSM), s.Padding(0, 3), s.Radius(3), s.Background(codeBg))
		case "key":
			attrs = append(attrs, s.Font("monospace"), s.FontSize(fontSM), s.Padding(0, 3), s.Radius(3), s.Background(s.Palette.Surface))
		case "mono", "num":
			attrs = append(attrs, s.Font("monospace"), s.FontSize(fontSM))
		case "underline":
			attrs = append(attrs, s.Underline(true))
		case "hide":
			attrs = append(attrs, s.Opacity(0))
		case "mark":
			attrs = append(attrs, s.Background(bgWarning))
		}
	}
	if len(attrs) == 0 {
		return s.Attr{}
	}
	return s.Of(attrs...)
}

// withCommonStyle adds the wire's common layout props (grow, shrink, basis,
// min, max) over base.
func (rc *renderContext) withCommonStyle(props map[string]any, base s.Attr) s.Attr {
	attrs := []s.Attr{}
	if base != (s.Attr{}) {
		attrs = append(attrs, base)
	}
	if g, ok := asNumber(props["grow"]); ok {
		attrs = append(attrs, s.Grow(float32(g)))
	}
	if sh, ok := asNumber(props["shrink"]); ok {
		attrs = append(attrs, s.Shrink(float32(sh)))
	}
	switch b := props["basis"].(type) {
	case float64:
		attrs = append(attrs, rc.basisAttr(b))
	case float32:
		attrs = append(attrs, rc.basisAttr(float64(b)))
	case int:
		attrs = append(attrs, rc.basisAttr(float64(b)))
	case string:
		if b == "auto" || b == "content" {
			attrs = append(attrs, s.Basis(s.Auto))
		} else if b != "" {
			if l, ok := rc.parseExtent(b); ok {
				attrs = append(attrs, s.Basis(l))
			}
		}
	}
	if min := asRecord(props["min"]); min != nil {
		if l, ok := rc.extentValue(min["w"]); ok {
			attrs = append(attrs, s.MinWidth(l))
		}
		if l, ok := rc.extentValue(min["h"]); ok {
			attrs = append(attrs, s.MinHeight(l))
		}
	}
	if max := asRecord(props["max"]); max != nil {
		if l, ok := rc.extentValue(max["w"]); ok {
			attrs = append(attrs, s.MaxWidth(l))
		}
		if l, ok := rc.extentValue(max["h"]); ok {
			attrs = append(attrs, s.MaxHeight(l))
		}
	}
	if len(attrs) == 0 {
		return s.Attr{}
	}
	return s.Of(attrs...)
}

// basisAttr resolves a numeric basis. Outside the side rail a value at or
// below 1 is a fraction of the available extent; a value above 1 is a count
// of terminal cells, as the TS renderer reads it. Inside the side rail every
// numeric basis counts cells, so the one-cell divider stays one column wide.
func (rc *renderContext) basisAttr(amount float64) s.Attr {
	amount = math.Max(0, amount)
	if amount > 1 || rc.sideCells {
		return s.Of(s.Width(rc.cells(amount)), s.NoShrink(true), s.MaxWidth(s.Percent(100)))
	}
	return s.Basis(s.Percent(float32(amount * 100)))
}

// cells converts a count of terminal cells to DIPs at the renderer's cell
// size.
func (rc *renderContext) cells(count float64) float32 {
	return float32(math.Max(0, count)) * rc.cellW
}

func (rc *renderContext) extentValue(v any) (s.Length, bool) {
	if f, ok := asNumber(v); ok {
		return s.Percent(float32(math.Max(0, f) * 100)), true
	}
	if str, ok := v.(string); ok {
		return rc.parseExtent(str)
	}
	return 0, false
}

func (rc *renderContext) parseExtent(str string) (s.Length, bool) {
	return parseExtentWithCell(str, rc.cellW)
}

// parseExtentWithCell parses a wire extent string. `ch` resolves at the real
// terminal cell width, `lines` at the theme's body line height, and the
// remaining CSS-like units at the theme font size.
func parseExtentWithCell(str string, cellW float32) (s.Length, bool) {
	str = strings.TrimSpace(str)
	if str == "" {
		return 0, false
	}
	if strings.HasSuffix(str, "lines") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "lines"), 64); err == nil {
			return s.Px(float32(math.Max(0, f) * 20)), true
		}
	} else if strings.HasSuffix(str, "ch") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "ch"), 64); err == nil {
			return s.Px(float32(math.Max(0, f)) * maxCellWidth(cellW)), true
		}
	} else if strings.HasSuffix(str, "px") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "px"), 64); err == nil {
			return s.Px(float32(math.Max(0, f))), true
		}
	} else if strings.HasSuffix(str, "%") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "%"), 64); err == nil {
			return s.Percent(float32(math.Max(0, f))), true
		}
	} else if strings.HasSuffix(str, "rem") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "rem"), 64); err == nil {
			return s.Px(float32(math.Max(0, f) * fontMD)), true
		}
	} else if strings.HasSuffix(str, "em") {
		if f, err := strconv.ParseFloat(strings.TrimSuffix(str, "em"), 64); err == nil {
			return s.Px(float32(math.Max(0, f) * fontMD)), true
		}
	}
	return 0, false
}

// maxCellWidth keeps a zero or negative cell from collapsing `ch` extents.
func maxCellWidth(cellW float32) float32 {
	if cellW > 0 {
		return cellW
	}
	return 8
}

func gapValue(v any, def float32) float32 {
	switch v {
	case "none":
		return 0
	case "xs":
		return spaceXS
	case "sm":
		return spaceSM
	case "md":
		return spaceMD
	case "lg":
		return spaceLG
	case "xl":
		return spaceXL
	}
	if f, ok := asNumber(v); ok {
		return float32(math.Max(0, f))
	}
	return def
}

func alignValue(v any, def s.Alignment) s.Alignment {
	switch asString(v) {
	case "start":
		return s.Start
	case "center":
		return s.Center
	case "end":
		return s.End
	case "stretch":
		return s.Stretch
	case "baseline":
		return s.Baseline
	}
	return def
}

func justifyValue(v any, def s.Alignment) s.Alignment {
	switch asString(v) {
	case "start":
		return s.Start
	case "center":
		return s.Center
	case "end":
		return s.End
	case "between":
		return s.SpaceBetween
	case "around":
		return s.SpaceAround
	case "evenly":
		return s.SpaceEvenly
	}
	return def
}

func sizeValue(v any) (float32, bool) {
	if f, ok := asNumber(v); ok && f > 0 {
		return float32(f), true
	}
	return 0, false
}

// ── Typography / formatting ──────────────────────────────────────���──────────

func formatDurationMs(ms float64, format string) string {
	if math.IsNaN(ms) || math.IsInf(ms, 0) || ms < 0 {
		return "0ms"
	}
	if format == "clock" {
		total := int(math.Floor(ms / 1000))
		return fmt.Sprintf("%d:%02d", total/60, total%60)
	}
	if ms < 1000 {
		return fmt.Sprintf("%dms", int(math.Round(ms)))
	}
	if ms < 10_000 {
		return fmt.Sprintf("%.1fs", ms/1000)
	}
	if ms < 60_000 {
		return fmt.Sprintf("%ds", int(math.Round(ms/1000)))
	}
	total := int(math.Floor(ms / 1000))
	return fmt.Sprintf("%dm %ds", total/60, total%60)
}

func formatNumber(v float64) string {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return ""
	}
	if v == math.Trunc(v) {
		return strconv.FormatInt(int64(v), 10)
	}
	out := strconv.FormatFloat(v, 'f', 2, 64)
	out = strings.TrimRight(out, "0")
	out = strings.TrimRight(out, ".")
	return out
}

func formatFileSize(bytes float64) string {
	if math.IsNaN(bytes) || bytes < 0 {
		return ""
	}
	if bytes < 1024 {
		return fmt.Sprintf("%d B", int64(math.Round(bytes)))
	}
	units := []string{"KB", "MB", "GB", "TB"}
	v := bytes / 1024
	unit := 0
	for v >= 1024 && unit < len(units)-1 {
		v /= 1024
		unit++
	}
	if v < 10 {
		txt := strconv.FormatFloat(v, 'f', 1, 64)
		txt = strings.TrimSuffix(txt, ".0")
		return txt + " " + units[unit]
	}
	return fmt.Sprintf("%d %s", int64(math.Round(v)), units[unit])
}

func actionProp(props map[string]any, name string) string {
	actions := asRecord(props["actions"])
	if actions == nil {
		return ""
	}
	return asString(actions[name])
}

func clickActionOf(props map[string]any) string {
	return actionProp(props, "click")
}

// ── UTF-16 offset helpers (wire editors use UTF-16 code units) ──────────────

func utf16Len(str string) int {
	n := 0
	for _, r := range str {
		if r > 0xffff {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// byteToUTF16 converts a byte offset in str to a UTF-16 code unit offset.
func byteToUTF16(str string, byteOff int) int {
	if byteOff <= 0 {
		return 0
	}
	if byteOff > len(str) {
		byteOff = len(str)
	}
	n := 0
	for i, r := range str {
		if i >= byteOff {
			break
		}
		if r > 0xffff {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// runeToUTF16 converts a rune offset to a UTF-16 code unit offset.
func runeToUTF16(str string, runeOff int) int {
	if runeOff <= 0 {
		return 0
	}
	n, seen := 0, 0
	for _, r := range str {
		if seen >= runeOff {
			break
		}
		seen++
		if r > 0xffff {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// validUTF8Trim protects against invalid UTF-8 byte offsets before slicing.
func prevRuneStart(str string, off int) int {
	if off <= 0 {
		return 0
	}
	off = min(off, len(str))
	for off > 0 && !utf8.RuneStart(str[off]) && off < len(str) {
		off--
	}
	return off
}

func wireMods() []string {
	c := ui.Current()
	if c == nil {
		return nil
	}
	m := c.Modifiers()
	var out []string
	if m&ui.Alt != 0 {
		out = append(out, "alt")
	}
	if m&ui.Ctrl != 0 {
		out = append(out, "ctrl")
	}
	if m&ui.Super != 0 {
		out = append(out, "meta")
	}
	if m&ui.Shift != 0 {
		out = append(out, "shift")
	}
	return out
}

// ── ANSI SGR parser ─────────────────────────────────────────────────────────

type ansiState struct {
	fg, bg                                        int // -1 unset; 0-15 indexed; 100+ raw RGB marker not used
	hasFG, hasBG                                  bool
	bold, dim, italic, underline, strike, inverse bool
}

type ansiSegment struct {
	Text  string
	State ansiState
}

func parseANSI(source string) []ansiSegment {
	var segments []ansiSegment
	state := ansiState{fg: -1, bg: -1}
	var buf strings.Builder
	flush := func() {
		if buf.Len() == 0 {
			return
		}
		segments = append(segments, ansiSegment{Text: buf.String(), State: state})
		buf.Reset()
	}
	i := 0
	for i < len(source) {
		ch := source[i]
		if ch != 0x1b {
			if ch != '\r' {
				buf.WriteByte(ch)
			}
			i++
			continue
		}
		if i+1 >= len(source) {
			break
		}
		next := source[i+1]
		switch next {
		case '[':
			end := i + 2
			for end < len(source) && !(source[end] >= 0x40 && source[end] <= 0x7e) {
				end++
			}
			if end < len(source) && source[end] == 'm' {
				flush()
				params := source[i+2 : end]
				if params == "" {
					params = "0"
				}
				for _, raw := range strings.Split(params, ";") {
					if raw == "" {
						raw = "0"
					}
					code, err := strconv.Atoi(raw)
					if err != nil {
						continue
					}
					applySGR(&state, code)
				}
			}
			if end < len(source) {
				i = end + 1
			} else {
				i = len(source)
			}
		case ']':
			end := i + 2
			for end < len(source) {
				if source[end] == 0x07 {
					end++
					break
				}
				if source[end] == 0x1b && end+1 < len(source) && source[end+1] == '\\' {
					end += 2
					break
				}
				end++
			}
			i = end
		case '(', ')':
			i += 3
		default:
			i += 2
		}
	}
	flush()
	return segments
}

func applySGR(st *ansiState, code int) {
	switch {
	case code == 0:
		*st = ansiState{fg: -1, bg: -1}
	case code == 1:
		st.bold = true
	case code == 2:
		st.dim = true
	case code == 3:
		st.italic = true
	case code == 4:
		st.underline = true
	case code == 7:
		st.inverse = true
	case code == 9:
		st.strike = true
	case code == 22:
		st.bold, st.dim = false, false
	case code == 23:
		st.italic = false
	case code == 24:
		st.underline = false
	case code == 27:
		st.inverse = false
	case code == 29:
		st.strike = false
	case code >= 30 && code <= 37:
		st.fg, st.hasFG = code-30, true
	case code >= 90 && code <= 97:
		st.fg, st.hasFG = code-90+8, true
	case code >= 40 && code <= 47:
		st.bg, st.hasBG = code-40, true
	case code >= 100 && code <= 107:
		st.bg, st.hasBG = code-100+8, true
	case code == 39:
		st.fg, st.hasFG = -1, false
	case code == 49:
		st.bg, st.hasBG = -1, false
	}
}

func ansiSpans(text string) []ui.Span {
	segs := parseANSI(text)
	out := make([]ui.Span, 0, len(segs))
	for _, seg := range segs {
		attrs := make([]s.Attr, 0, 6)
		st := seg.State
		fg, fgSet := st.fg, st.hasFG
		bg, bgSet := st.bg, st.hasBG
		if st.inverse {
			fg, bg = bg, fg
			fgSet, bgSet = bgSet, fgSet
			if !fgSet {
				fg, fgSet = 7, true
			}
		}
		if fgSet && fg >= 0 && fg < len(ansiColors) {
			attrs = append(attrs, s.TextColor(ansiColors[fg]))
		}
		if bgSet && bg >= 0 && bg < len(ansiColors) {
			attrs = append(attrs, s.Background(ansiColors[bg]))
		}
		if st.bold {
			attrs = append(attrs, s.FontWeight(s.Bold))
		}
		if st.dim {
			attrs = append(attrs, s.Opacity(0.7))
		}
		if st.italic {
			attrs = append(attrs, s.Italic(true))
		}
		if st.underline {
			attrs = append(attrs, s.Underline(true))
		}
		if st.strike {
			attrs = append(attrs, s.Strikethrough(true))
		}
		sp := ui.Span{Text: seg.Text}
		if len(attrs) > 0 {
			sp.Style = s.Of(attrs...)
		}
		out = append(out, sp)
	}
	return out
}

// ── JSON helpers ────────────────────────────────────────────────────────────

func jsonPreview(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprint(v)
	}
	out := string(b)
	if out == "" {
		return fmt.Sprint(v)
	}
	if len(out) > 240 {
		out = out[:240] + "…"
	}
	return out
}

func jsonEntries(v any) [][2]any {
	if v == nil {
		return nil
	}
	switch x := v.(type) {
	case map[string]any:
		out := make([][2]any, 0, len(x))
		for k, val := range x {
			out = append(out, [2]any{k, val})
		}
		// Deterministic order for tests and predictable layouts.
		sortPairs(out)
		return out
	}
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.Map:
		out := make([][2]any, 0, rv.Len())
		iter := rv.MapRange()
		for iter.Next() {
			out = append(out, [2]any{fmt.Sprint(iter.Key().Interface()), iter.Value().Interface()})
		}
		sortPairs(out)
		return out
	case reflect.Slice, reflect.Array:
		out := make([][2]any, rv.Len())
		for i := range out {
			out[i] = [2]any{strconv.Itoa(i), rv.Index(i).Interface()}
		}
		return out
	}
	return nil
}

func sortPairs(pairs [][2]any) {
	// Insertion sort: object maps are small and this avoids importing sort just
	// for one hot path.
	for i := 1; i < len(pairs); i++ {
		for j := i; j > 0 && asString(pairs[j][0]) < asString(pairs[j-1][0]); j-- {
			pairs[j], pairs[j-1] = pairs[j-1], pairs[j]
		}
	}
}

func jsonIsContainer(v any) bool {
	if v == nil {
		return false
	}
	k := reflect.ValueOf(v).Kind()
	return k == reflect.Map || k == reflect.Slice || k == reflect.Array
}

// ── Date helpers ────────────────────────────────────────────────────────────

func parseDateValue(v any) (time.Time, bool) {
	switch x := v.(type) {
	case time.Time:
		return x, true
	case float64:
		return unixToTime(x), true
	case int64:
		return unixToTime(float64(x)), true
	case int:
		return unixToTime(float64(x)), true
	case string:
		str := strings.TrimSpace(x)
		if str == "" {
			return time.Time{}, false
		}
		for _, layout := range []string{
			time.RFC3339, "2006-01-02", "2006-01-02T15:04:05", "2006-01-02 15:04:05",
			"15:04", "2006/01/02", "Jan 2, 2006",
		} {
			if t, err := time.ParseInLocation(layout, str, time.Local); err == nil {
				return t, true
			}
		}
		return time.Time{}, false
	}
	return time.Time{}, false
}

func unixToTime(f float64) time.Time {
	// Values above 1e11 are milliseconds; below are seconds.
	if math.Abs(f) > 1e11 {
		return time.UnixMilli(int64(f))
	}
	return time.Unix(int64(f), 0)
}

// ── Misc ────────────────────────────────────────────────────────────────────

func yesNo(b bool) string {
	if b {
		return "true"
	}
	return "false"
}

// resolveBlobImage decodes blob bytes into an ImageSource once per render.
func resolveBlobImage(blob Blob) (ui.ImageSource, bool) {
	mime := strings.ToLower(blob.Mime)
	if strings.Contains(mime, "svg") {
		if svg, err := ui.ParseSVG(blob.Bytes); err == nil {
			return svg, true
		}
		return nil, false
	}
	if bitmap, err := ui.DecodeBitmap(blob.Bytes); err == nil && bitmap != nil {
		return bitmap, true
	}
	return nil, false
}
