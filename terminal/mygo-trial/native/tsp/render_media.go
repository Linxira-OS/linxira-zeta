// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"fmt"
	"math"
	"os"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// zetaMark is the Zeta cluster mark: two rounded tiles with the letters
// knocked out, as assets/zeta-mark.svg draws them. It is the brand mark the
// builtin image node shows; a lockup adds the ZETA wordmark beside it.
var zetaMark = func() *ui.SVG {
	svg, err := ui.ParseSVG([]byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><mask id="zeta-cluster-l" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="#000"/><rect x="64" y="64" width="208" height="208" rx="72" fill="#fff"/><path d="M120 120V200H192" fill="none" stroke="#000" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/><rect x="236" y="236" width="232" height="232" rx="84" fill="#000"/></mask><mask id="zeta-cluster-z" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="#000"/><rect x="256" y="256" width="192" height="192" rx="64" fill="#fff"/><path d="M304 304H400L304 400H400" fill="none" stroke="#000" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/></mask></defs><rect x="64" y="64" width="208" height="208" fill="#2AC9C1" mask="url(#zeta-cluster-l)"/><rect x="256" y="256" width="192" height="192" fill="#F36F5D" mask="url(#zeta-cluster-z)"/></svg>`))
	if err != nil {
		return nil
	}
	return svg
}()

func imageElement(src ui.ImageSource) *ui.ImageElement {
	switch x := src.(type) {
	case *ui.Bitmap:
		return ui.Image(x)
	case *ui.SVG:
		return ui.Image(x)
	}
	return nil
}

func (rc *renderContext) blobImage(id string) (ui.ImageSource, bool) {
	if id == "" || rc.blobs == nil {
		return nil, false
	}
	blob, ok := rc.blobs[id]
	if !ok {
		return nil, false
	}
	return resolveBlobImage(blob)
}

// ImageSourceForNode resolves the drawable picture of an image node: the
// builtin Zeta mark or a content-addressed image blob. It returns false when
// the blob is missing or not a decodable image.
func ImageSourceForNode(n *Node, blobs map[string]Blob) (ui.ImageSource, bool) {
	if n == nil || n.Props == nil {
		return nil, false
	}
	if asString(n.Props["builtin"]) == "zeta" {
		if zetaMark == nil {
			return nil, false
		}
		return zetaMark, true
	}
	blobID := asString(n.Props["blob"])
	if blobID == "" || blobs == nil {
		return nil, false
	}
	blob, ok := blobs[blobID]
	if !ok {
		return nil, false
	}
	return resolveBlobImage(blob)
}

// ImageDisplayName returns the label an image viewer shows for a node: its
// alt, the basename of its href, its title, or fallback.
func ImageDisplayName(n *Node, fallback string) string {
	if n == nil || n.Props == nil {
		return fallback
	}
	if alt := asString(n.Props["alt"]); alt != "" {
		return alt
	}
	if href := asString(n.Props["href"]); href != "" {
		path := strings.TrimPrefix(href, "file://")
		parts := strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' })
		if len(parts) > 0 {
			return parts[len(parts)-1]
		}
	}
	if title := asString(n.Props["title"]); title != "" {
		return title
	}
	return fallback
}

func mediaCaption(props map[string]any) string {
	if alt := asString(props["alt"]); alt != "" {
		return alt
	}
	if path := asString(props["path"]); path != "" {
		parts := strings.FieldsFunc(path, func(r rune) bool { return r == '/' || r == '\\' })
		if len(parts) > 0 {
			return parts[len(parts)-1]
		}
		return path
	}
	if url := asString(props["url"]); url != "" {
		return url
	}
	if title := asString(props["title"]); title != "" {
		return title
	}
	return "media"
}

func mediaNote(props map[string]any) string {
	var notes []string
	if builtin := asString(props["builtin"]); builtin != "" {
		notes = append(notes, builtin)
	}
	if rev := asString(props["rev"]); rev != "" {
		notes = append(notes, "@"+rev)
	}
	if blob := asString(props["blob"]); blob != "" {
		if len(blob) > 12 {
			blob = blob[:12]
		}
		notes = append(notes, "blob "+blob)
	}
	w, hasW := asNumber(props["w"])
	h, hasH := asNumber(props["h"])
	if hasW || hasH {
		ws, hs := "?", "?"
		if hasW {
			ws = fmt.Sprint(int(w))
		}
		if hasH {
			hs = fmt.Sprint(int(h))
		}
		notes = append(notes, ws+"×"+hs)
	}
	return strings.Join(notes, " · ")
}

func (rc *renderContext) mediaFallback(n *Node, kind, glyph string) {
	props := n.Props
	caption := mediaCaption(props)
	note := mediaNote(props)
	el := ui.Row().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusMD),
		s.Background(s.Palette.Surface), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, caption, true)
	el.Children(func() {
		ui.Text(glyph).Style(s.Of(s.FontSize(fontXL), s.TextColor(s.Palette.TextMuted)))
		ui.Column().Style(s.Direction(s.Vertical), s.Gap(2), s.Align(s.Start), s.Grow(1)).Children(func() {
			ui.Text(caption).Style(s.Of(strongTextStyle, s.SingleLine(true)))
			if path := asString(props["path"]); path != "" && path != caption {
				ui.Text(path).Style(monoSmallStyle)
			}
			if note != "" {
				ui.Text(note).Style(smallMutedStyle)
			}
		})
	})
}

func (rc *renderContext) annotatable(n *Node) bool {
	if !rc.features["annotate"] || n.Props["builtin"] != nil {
		return false
	}
	role := asString(n.Props["role"])
	alt := asString(n.Props["alt"])
	if strings.Contains(strings.ToLower(role), "logo") || strings.Contains(strings.ToLower(alt), "logo") {
		return false
	}
	if role == "omp.reads.image" {
		return false
	}
	blobID := asString(n.Props["blob"])
	if blobID == "" || rc.blobs == nil {
		return false
	}
	blob, ok := rc.blobs[blobID]
	if !ok || !strings.HasPrefix(strings.ToLower(blob.Mime), "image/") {
		return false
	}
	if click := clickActionOf(n.Props); click != "" && click != "annotate" {
		return false
	}
	return true
}

func (rc *renderContext) imageView(n *Node) {
	props := n.Props
	builtin := asString(props["builtin"]) == "zeta"
	var src ui.ImageSource
	if builtin {
		src = zetaMark
	} else {
		src, _ = rc.blobImage(asString(props["blob"]))
	}
	if src == nil {
		rc.mediaFallback(n, "image", "▧")
		return
	}
	thumb := asString(props["role"]) == "omp.reads.image"
	zoom := thumb || clickActionOf(props) == "zoom"
	annotator := rc.annotatable(n) && rc.opts.OpenAnnotator != nil
	alt := firstString(props["alt"], props["title"])
	if alt == "" {
		if builtin {
			alt = "Zeta"
		} else {
			alt = "Image"
		}
	}
	// The builtin brand image is the Zeta lockup: the cluster mark beside the
	// ZETA wordmark, so the start screen reads as the product rather than a
	// thumbnail of two colored blobs.
	if builtin && !thumb {
		rc.renderZetaLockup(n, alt)
		return
	}
	fig := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Start), s.Gap(spaceXS),
		s.Padding(spaceXS), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	))).Label(alt)
	if w, ok := sizeValue(props["w"]); ok {
		fig = fig.Style(s.Width(w))
	}
	if h, ok := sizeValue(props["h"]); ok {
		fig = fig.Style(s.Height(h + 4))
	}
	if thumb {
		fig = fig.Style(s.MaxWidth(180), s.MaxHeight(140))
	}
	openAnnotate := func() {
		if rc.opts.OpenAnnotator != nil {
			rc.opts.OpenAnnotator(n)
		}
	}
	openViewer := func() {
		if rc.opts.OpenImage != nil {
			rc.opts.OpenImage(n)
		} else if act := clickActionOf(props); act != "" {
			rc.emitAction(n, act)
		}
	}
	if annotator || (zoom && rc.opts.OpenImage != nil) {
		fig = fig.Focusable().Role(ui.RoleButton).OnClick(func() {
			if annotator {
				openAnnotate()
			} else {
				openViewer()
			}
		})
	} else {
		fig = rc.applyNodeMeta(n, fig, alt, true)
	}
	fig.Children(func() {
		imgStyle := s.Of(s.Width(s.Fill), s.MinHeight(40))
		if thumb {
			imgStyle = s.Of(imgStyle, s.MaxWidth(172), s.MaxHeight(120))
		}
		if w, ok := sizeValue(props["w"]); ok && !thumb {
			imgStyle = s.Of(imgStyle, s.Width(w))
		} else if _, ok := sizeValue(props["w"]); !ok {
			imgStyle = s.Of(imgStyle, s.Width(s.Auto))
		}
		if h, ok := sizeValue(props["h"]); ok && !thumb {
			imgStyle = s.Of(imgStyle, s.Height(h))
		}
		img := imageElement(src)
		if img == nil {
			ui.Text(alt).Style(mutedTextStyle)
		} else {
			img.Fit(ui.Contain).Style(imgStyle)
		}
		if annotator {
			ui.Row().Style(rowCenterStyle, s.Width(s.Fill)).Children(func() {
				ui.Text("✎").Style(iconStyle)
				ui.Button("Annotate").Style(buttonSmallStyle).OnClick(openAnnotate)
			})
		}
	})
}

func (rc *renderContext) mediaView(n *Node) {
	props := n.Props
	var src ui.ImageSource
	if blobID := asString(props["blob"]); blobID != "" {
		src, _ = rc.blobImage(blobID)
	}
	path := asString(props["path"])
	if src == nil && path != "" && asString(props["rev"]) == "" {
		lower := strings.ToLower(path)
		isImage := false
		for _, ext := range []string{".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg"} {
			if strings.HasSuffix(lower, ext) {
				isImage = true
				break
			}
		}
		if isImage && (strings.HasPrefix(path, "/") || (len(path) > 2 && path[1] == ':')) {
			if data, err := os.ReadFile(path); err == nil {
				if strings.HasSuffix(lower, ".svg") {
					if svg, err := ui.ParseSVG(data); err == nil {
						src = svg
					}
				} else if bmp, err := ui.DecodeBitmap(data); err == nil {
					src = bmp
				}
			}
		}
	}
	if src == nil {
		rc.mediaFallback(n, "media", "▤")
		return
	}
	caption := mediaCaption(props)
	fig := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Start), s.Gap(spaceXS),
		s.Padding(spaceXS), s.Radius(radiusMD), s.Background(s.Palette.Background),
		s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	))).Label(caption)
	if w, ok := sizeValue(props["w"]); ok {
		fig = fig.Style(s.Width(w))
	}
	fig = rc.applyNodeMeta(n, fig, caption, true)
	fig.Children(func() {
		imgStyle := s.Of(s.Width(s.Fill), s.MinHeight(40))
		if h, ok := sizeValue(props["h"]); ok {
			imgStyle = s.Of(imgStyle, s.Height(h))
		}
		img := imageElement(src)
		if img == nil {
			ui.Text(caption).Style(mutedTextStyle)
		} else {
			img.Fit(ui.Contain).Style(imgStyle)
		}
		if path != "" {
			ui.Text(path).Style(monoSmallStyle)
		}
	})
}

func (rc *renderContext) webView(n *Node) {
	props := n.Props
	url := asString(props["url"])
	title := firstString(props["title"], url, "web")
	safe := safeHref(url)
	valid := safe != "" && (strings.HasPrefix(strings.ToLower(safe), "http://") ||
		strings.HasPrefix(strings.ToLower(safe), "https://") ||
		strings.HasPrefix(strings.ToLower(safe), "file:"))
	el := ui.Column().Style(rc.styleFor(n, s.Of(
		s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM),
		s.Padding(spaceSM, spaceMD), s.Radius(radiusLG),
		s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border),
	)))
	el = rc.applyNodeMeta(n, el, title, true)
	el.Children(func() {
		ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
			ui.Text("◱").Style(s.Of(s.FontSize(fontXL), s.TextColor(s.Palette.TextMuted)))
			ui.Column().Style(s.Direction(s.Vertical), s.Gap(2), s.Grow(1)).Children(func() {
				ui.Text(title).Style(s.Of(strongTextStyle, s.SingleLine(true)))
				if url != "" {
					if safe != "" && valid {
						rc.linkText(url, safe, s.Of(monoSmallStyle, s.SingleLine(true)))
					} else {
						ui.Text(url).Style(s.Of(monoSmallStyle, s.SingleLine(true)))
					}
				}
			})
			if valid {
				ui.Button("Open").Style(buttonSmallStyle).Label("Open " + title).OnClick(func() {
					if rc.opts.OpenWeb != nil {
						rc.opts.OpenWeb(n)
						return
					}
					rc.openURL(url)
				})
			}
		})
		ui.Text("Open in the native web view or system browser; pages are not embedded inline.").Style(smallMutedStyle)
	})
}

// ── indicators and chrome ───────────────────────────────────────────────────

func (rc *renderContext) spinnerView(n *Node) {
	props := n.Props
	label := textProp(props, "label")
	el := ui.Row().Style(rc.styleFor(n, rowCenterStyle))
	el = rc.applyNodeMeta(n, el, plainText(label), true)
	el.Children(func() {
		spinner := ui.Spinner().Style(s.Width(16), s.Height(16))
		if label != nil && plainText(label) != "" {
			spinner = spinner.Label(plainText(label))
		} else {
			spinner = spinner.Label("Loading")
		}
		_ = spinner
		if label != nil && plainText(label) != "" {
			rc.richText(label, s.Of(mutedTextStyle))
		}
	})
}

func (rc *renderContext) shimmerView(n *Node) {
	props := n.Props
	text := textProp(props, "spans", "text")
	if text == nil || plainText(text) == "" {
		el := ui.Box().Style(rc.styleFor(n, s.Of(
			s.Width(120), s.Height(12), s.Radius(radiusPill),
			s.Background(s.Palette.Surface), s.Opacity(0.75),
		))).Label(firstString(props["aria"], props["label"], "Loading"))
		_ = el
		return
	}
	el := rc.richText(text, rc.styleFor(n, s.Of(mutedTextStyle, s.Opacity(0.85))))
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["label"]), true)
	_ = el
}

func (rc *renderContext) skeletonView(n *Node) {
	props := n.Props
	text := textProp(props, "spans", "text")
	if text != nil && plainText(text) != "" {
		el := rc.richText(text, rc.styleFor(n, s.Of(mutedTextStyle, s.Opacity(0.8))))
		rc.applyNodeMeta(n, el, firstString(props["aria"], props["label"]), true)
		return
	}
	lines := intOr(props["lines"], intOr(props["rows"], 3))
	if lines <= 0 {
		lines = 1
	}
	if lines > 12 {
		lines = 12
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM)))).
		Label(firstString(props["aria"], props["label"], "Loading"))
	el.Children(func() {
		for i := range lines {
			w := s.Fill
			if i == lines-1 && lines > 1 {
				w = s.Percent(60)
			}
			ui.Box().Style(s.Width(w), s.Height(10), s.Radius(radiusPill),
				s.Background(s.Palette.Surface), s.Opacity(0.8))
		}
	})
}

func (rc *renderContext) elapsedView(n *Node) {
	props := n.Props
	format := asString(props["format"])
	if format != "clock" {
		format = "short"
	}
	textEl := func(sig *ui.Signal[float64], base float64) ui.Element {
		return ui.Text(func() string {
			return formatDurationMs(sig.Get(), format)
		}).Style(monoStyle)
	}
	if stopped, ok := asNumber(props["stopped"]); ok {
		el := ui.Text(formatDurationMs(stopped, format)).Style(rc.styleFor(n, monoStyle))
		el = rc.applyNodeMeta(n, el, "elapsed", true)
		_ = el
		return
	}
	age := numOr(props["age"], 0)
	if age < 0 {
		age = 0
	}
	sig := ui.NewSignal(age)
	c := ui.Current()
	var cancel func()
	var tick func()
	tick = func() {
		cancel = c.After(time.Second, func() {
			sig.Update(func(v float64) float64 { return v + 1000 })
			tick()
		})
	}
	tick()
	ui.OnCleanup(func() {
		if cancel != nil {
			cancel()
		}
	})
	_ = textEl
	el := ui.Text(func() string { return formatDurationMs(sig.Get(), format) }).Style(rc.styleFor(n, monoStyle))
	el = rc.applyNodeMeta(n, el, "elapsed", true)
	_ = el
}

func (rc *renderContext) progressView(n *Node) {
	props := n.Props
	raw, ok := asNumber(props["value"])
	val := -1.0
	if ok {
		val = math.Max(0, math.Min(1, raw))
	}
	label := textProp(props, "label")
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
	el = rc.applyNodeMeta(n, el, firstString(plainText(label), props["aria"], props["title"], "progress"), true)
	el.Children(func() {
		bar := ui.ProgressBar(val)
		if label != nil && plainText(label) != "" {
			bar = bar.Label(plainText(label))
		} else {
			bar = bar.Label("Progress")
		}
		if label != nil && plainText(label) != "" {
			rc.richText(label, smallMutedStyle)
		}
		_ = bar
	})
}

func (rc *renderContext) rateView(n *Node) {
	props := n.Props
	value, hasValue := asNumber(props["value"])
	unit := asString(props["unit"])
	el := ui.Row().Style(rc.styleFor(n, s.Of(s.Direction(s.Horizontal), s.Align(s.Baseline), s.Gap(3))))
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "rate"), true)
	el.Children(func() {
		if hasValue {
			ui.Text(formatNumber(value)).Style(s.Of(monoStyle, s.FontWeight(s.Medium)))
		} else {
			ui.Text("—").Style(s.Of(monoStyle, s.TextColor(s.Palette.TextMuted)))
		}
		if unit != "" {
			ui.Text(unit).Style(smallMutedStyle)
		}
	})
}

type meterPart struct {
	value float64
	label string
	hatch bool
}

type meterMark struct {
	at    float64
	tone  Tone
	title string
}

func (rc *renderContext) meterView(n *Node) {
	rc.renderMeter(n)
}

func (rc *renderContext) renderMeter(n *Node) {
	props := n.Props
	raw, hasValue := asNumber(props["value"])
	val := 0.0
	if hasValue {
		val = math.Max(0, math.Min(1, raw))
	}
	styleName := asString(props["style"])
	if styleName != "ring" && styleName != "blocks" {
		styleName = "bar"
	}
	parts := make([]meterPart, 0)
	for _, rawPart := range asArray(props["parts"]) {
		rec := asRecord(rawPart)
		if rec == nil {
			continue
		}
		if v, ok := asNumber(rec["value"]); ok {
			parts = append(parts, meterPart{
				value: math.Max(0, math.Min(1, v)),
				label: asString(rec["label"]),
				hatch: asBoolOr(rec["hatch"], false),
			})
		}
	}
	marks := make([]meterMark, 0)
	for _, rawMark := range asArray(props["marks"]) {
		rec := asRecord(rawMark)
		if rec == nil {
			continue
		}
		if at, ok := asNumber(rec["at"]); ok {
			marks = append(marks, meterMark{at: math.Max(0, math.Min(1, at)), tone: toneOf(rec["tone"]), title: asString(rec["title"])})
		}
	}
	thresholds := asRecord(props["thresholds"])
	warn, hasWarn := asNumber(thresholds["warn"])
	bad, hasBad := asNumber(thresholds["bad"])
	tone := ToneAccent
	if hasBad && val >= bad {
		tone = ToneError
	} else if hasWarn && val >= warn {
		tone = ToneWarning
	}
	label := textProp(props, "label")
	total := textProp(props, "total")
	steps := intOr(props["steps"], 10)
	if steps < 1 {
		steps = 1
	}
	if steps > 60 {
		steps = 60
	}
	size := asString(props["size"])
	barH := float32(8)
	ringSize := float32(22)
	plotH := float32(0)
	switch size {
	case "sm":
		barH = 6
		ringSize = 16
	case "lg":
		barH = 12
		ringSize = 32
	}
	_ = plotH
	fillColor := toneText(tone)
	if tone == ToneAccent {
		fillColor = s.Palette.Accent
	}

	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
	el = rc.applyNodeMeta(n, el, firstString(plainText(label), props["aria"], props["title"], "meter"), true)
	el.Role(ui.RoleMeter)
	el.Children(func() {
		switch styleName {
		case "blocks":
			filled := int(math.Round(val * float64(steps)))
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(2), s.Width(s.Fill)).Children(func() {
				for i := range steps {
					bg := s.Palette.Border
					if i < filled {
						bg = fillColor
					}
					ui.Box().Style(s.Grow(1), s.Height(barH), s.Radius(2), s.Background(bg))
				}
			})
		case "ring":
			ui.Box().Style(s.Width(ringSize), s.Height(ringSize)).Draw(func(p *ui.Painter, r ui.Rect) {
				cx, cy := r.X+r.W/2, r.Y+r.H/2
				radius := min(r.W, r.H)/2 - 2
				if radius < 1 {
					radius = 1
				}
				var track ui.Path
				track.Circle(cx, cy, radius)
				p.StrokePath(&track, 3, s.Palette.Border)
				if val > 0 {
					progress := track.Trim(0, float32(val))
					p.StrokePath(progress, 3, fillColor)
				}
			})
		default:
			ui.Box().Style(s.Height(barH+2), s.Width(s.Fill), s.MinWidth(40)).Draw(func(p *ui.Painter, r ui.Rect) {
				barRect := ui.Rect{X: r.X, Y: r.Y + 1, W: r.W, H: barH}
				p.Fill(barRect, s.Palette.Border, barH/2)
				if len(parts) > 0 {
					offset := float32(0)
					for i, part := range parts {
						w := barRect.W * float32(part.value)
						color := fillColor
						if color == s.Palette.Accent && i > 0 {
							color = s.Palette.BorderStrong
						}
						if w > 0 {
							p.Fill(ui.Rect{X: barRect.X + offset, Y: barRect.Y, W: w, H: barRect.H}, color, 0)
						}
						offset += w
					}
				} else if val > 0 {
					p.Fill(ui.Rect{X: barRect.X, Y: barRect.Y, W: barRect.W * float32(val), H: barRect.H}, fillColor, barH/2)
				}
				for _, mark := range marks {
					x := barRect.X + barRect.W*float32(mark.at)
					c := toneText(mark.tone)
					p.Line(x, barRect.Y-1, x, barRect.Y+barRect.H+1, 1.5, c)
				}
			})
		}
		if label != nil || total != nil {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS)).Children(func() {
				if label != nil {
					rc.richText(label, s.Of(mutedTextStyle, s.Grow(1)))
				}
				if total != nil {
					rc.richText(total, smallMutedStyle)
				}
			})
		}
	})
}

func (rc *renderContext) sliderView(n *Node) {
	props := n.Props
	styleName := asString(props["style"])
	readonly := asBoolOr(props["readonly"], false)
	hasMeterExtras := props["parts"] != nil || props["marks"] != nil || props["thresholds"] != nil ||
		styleName == "ring" || styleName == "blocks"
	if readonly || hasMeterExtras {
		rc.renderMeter(n)
		return
	}
	lo := numOr(props["min"], 0)
	hi := numOr(props["max"], 1)
	if hi <= lo {
		hi = lo + 1
	}
	value := numOr(props["value"], lo)
	if value < lo {
		value = lo
	}
	if value > hi {
		value = hi
	}
	sig := ui.NewSignal(value)
	step := numOr(props["step"], 0)
	label := firstString(plainText(textProp(props, "label", "text")), props["aria"], props["title"], "slider")
	disabled := asBoolOr(props["disabled"], false)
	item := firstString(props["item"], props["name"], "value")
	mountSlider := func() {
		var ctl ui.Element
		if step > 0 {
			ctl = ui.StepSlider(sig, lo, hi, step)
		} else {
			ctl = ui.Slider(sig, lo, hi)
		}
		ctl = ctl.Label(label).Style(s.Grow(1))
		if disabled {
			ctl = ctl.Disabled(true)
		} else {
			ctl.OnChange(func() {
				rc.emitChange(n, item, sig.Peek())
			})
		}
		_ = ctl
	}
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
	el.Children(func() {
		if labelText := textProp(props, "label", "text"); labelText != nil && plainText(labelText) != "" {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
				rc.richText(labelText, s.Of(mutedTextStyle, s.Grow(1)))
				ui.Text(func() string { return formatNumber(sig.Get()) }).Style(monoSmallStyle)
			})
		}
		if disabled {
			ui.Row().Style(s.Opacity(0.6)).Children(mountSlider)
			return
		}
		mountSlider()
	})
}

var effortLevels = map[string]int{
	"off": 0, "minimal": 1, "low": 2, "medium": 3, "high": 4, "xhigh": 5, "max": 6,
}

func (rc *renderContext) effortView(n *Node) {
	props := n.Props
	level := asString(props["level"])
	count, known := effortLevels[level]
	if !known {
		count = 0
	}
	label := firstString(plainText(textProp(props, "label", "text")), props["aria"], props["title"], level)
	el := ui.Row().Style(rc.styleFor(n, s.Of(s.Direction(s.Horizontal), s.Align(s.End), s.Gap(2))))
	el = rc.applyNodeMeta(n, el, label, true)
	el.Role(ui.RoleImage)
	el.Children(func() {
		for rung := range 6 {
			h := float32(4 + rung*2)
			bg := s.Palette.Border
			if known && rung < count {
				bg = s.Palette.Accent
			}
			ui.Box().Style(s.Width(3), s.Height(h), s.Radius(1.5), s.Background(bg))
		}
		if lbl := textProp(props, "label", "text"); lbl != nil && plainText(lbl) != "" {
			ui.Text(plainText(lbl)).Style(s.Of(smallMutedStyle, s.PaddingLeft(4)))
		}
	})
}

// ── chart ───────────────────────────────────────────────────────────────────

func (rc *renderContext) chartView(n *Node) {
	props := n.Props
	kind := asString(props["kind"])
	if kind != "heatmap" && kind != "bars" && kind != "spark" {
		kind = "spark"
	}
	size := asString(props["size"])
	summary := textProp(props, "summary")
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS))))
	el = rc.applyNodeMeta(n, el, firstString(plainText(summary), props["aria"], props["title"], "chart"), true)
	el.Role(ui.RoleImage)
	el.Children(func() {
		switch kind {
		case "heatmap":
			cells := asArray(props["cells"])
			rows := asArray(props["rows"])
			cols := asArray(props["cols"])
			tips := asArray(props["tips"])
			if len(cols) > 0 {
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(2), s.PaddingLeft(84)).Children(func() {
					for _, rawCol := range cols {
						rec := asRecord(rawCol)
						if rec == nil {
							continue
						}
						ui.Text(asString(rec["label"])).Style(smallMutedStyle)
					}
				})
			}
			for ri, rawRow := range cells {
				rowArr := asArray(rawRow)
				label := ""
				if ri < len(rows) {
					label = asString(rows[ri])
				}
				var rowTips []any
				if ri < len(tips) {
					rowTips = asArray(tips[ri])
				}
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS)).Children(func() {
					ui.Text(label).Style(s.Of(smallMutedStyle, s.Width(80), s.NoShrink(true), s.SingleLine(true)))
					ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(2)).Children(func() {
						for ci, rawCell := range rowArr {
							cell := ui.Box().Style(s.Width(14), s.Height(14), s.Radius(3))
							if v, ok := asNumber(rawCell); ok {
								a := math.Max(0, math.Min(1, v))
								cell = cell.Style(s.Background(s.Palette.Accent.Alpha(float32(0.15 + 0.85*a))))
								if ci < len(rowTips) {
									if tip := asString(rowTips[ci]); tip != "" {
										cell = cell.Tooltip(tip)
									}
								}
							} else {
								cell = cell.Style(s.Background(s.Palette.Background), s.BorderWidth(1), s.BorderColor(s.Palette.Border))
							}
							_ = cell
						}
					})
				})
			}
		case "bars":
			type seriesItem struct {
				label string
				value float64
				title string
				tone  Tone
			}
			var series []seriesItem
			values := make([]float64, 0)
			for _, raw := range asArray(props["series"]) {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				v, ok := asNumber(rec["value"])
				if !ok {
					continue
				}
				series = append(series, seriesItem{
					label: asString(rec["label"]),
					value: v,
					title: asString(rec["title"]),
					tone:  toneOf(rec["tone"]),
				})
				values = append(values, v)
			}
			marks := make([]meterMark, 0)
			for _, raw := range asArray(props["marks"]) {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				if v, ok := asNumber(rec["value"]); ok {
					marks = append(marks, meterMark{tone: toneOf(rec["tone"]), title: asString(rec["title"]), at: v})
				}
			}
			minV := numOr(props["min"], 0)
			maxV, hasMax := asNumber(props["max"])
			if !hasMax {
				maxV = 1
				for _, v := range values {
					if v > maxV {
						maxV = v
					}
				}
			}
			span := maxV - minV
			if span < 1e-9 {
				span = 1
			}
			ratio := func(v float64) float32 {
				r := (v - minV) / span
				if r < 0 {
					r = 0
				}
				if r > 1 {
					r = 1
				}
				return float32(r)
			}
			plotH := float32(80)
			switch size {
			case "sm":
				plotH = 48
			case "lg":
				plotH = 120
			}
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.End), s.Gap(spaceXS), s.Height(plotH+22), s.Width(s.Fill)).
				Draw(func(p *ui.Painter, r ui.Rect) {
					for _, mark := range marks {
						y := r.Y + 16 + (plotH - ratio(mark.at)*plotH)
						p.Line(r.X, y, r.X+r.W, y, 1, toneText(mark.tone))
					}
				}).Children(func() {
				for _, item := range series {
					tone := item.tone
					if tone == ToneNeutral {
						tone = ToneAccent
					}
					h := ratio(item.value) * plotH
					if h < 2 {
						h = 2
					}
					ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Center), s.Justify(s.End), s.Grow(1), s.Height(plotH+22)).Children(func() {
						bar := ui.Box().Style(s.Width(s.Fill), s.MaxWidth(42), s.Height(h), s.Radius(3),
							s.Background(toneText(tone)))
						if item.title != "" {
							bar = bar.Tooltip(item.title)
						} else if item.label != "" {
							bar = bar.Tooltip(fmt.Sprintf("%s: %s", item.label, formatNumber(item.value)))
						}
						_ = bar
						ui.Text(item.label).Style(s.Of(smallMutedStyle, s.SingleLine(true)))
					})
				}
			})
		default: // spark
			type point struct {
				value float64
				tone  Tone
			}
			var series []point
			for _, raw := range asArray(props["series"]) {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				if v, ok := asNumber(rec["value"]); ok {
					series = append(series, point{value: v, tone: toneOf(rec["tone"])})
				}
			}
			marks := make([]meterMark, 0)
			for _, raw := range asArray(props["marks"]) {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				if v, ok := asNumber(rec["value"]); ok {
					marks = append(marks, meterMark{tone: toneOf(rec["tone"]), at: v})
				}
			}
			minV := numOr(props["min"], 0)
			maxV, hasMax := asNumber(props["max"])
			if !hasMax {
				maxV = 1
				for _, pt := range series {
					if pt.value > maxV {
						maxV = pt.value
					}
				}
				for _, mark := range marks {
					if mark.at > maxV {
						maxV = mark.at
					}
				}
			}
			span := maxV - minV
			if span < 1e-9 {
				span = 1
			}
			ratio := func(v float64) float32 {
				r := (v - minV) / span
				if r < 0 {
					r = 0
				}
				if r > 1 {
					r = 1
				}
				return float32(r)
			}
			height := float32(32)
			switch size {
			case "sm":
				height = 20
			case "lg":
				height = 48
			}
			accent := toneText(ToneAccent)
			ui.Box().Style(s.Width(s.Fill), s.Height(height), s.MinWidth(80)).Draw(func(p *ui.Painter, r ui.Rect) {
				for _, mark := range marks {
					y := r.Y + r.H - ratio(mark.at)*r.H
					p.Line(r.X, y, r.X+r.W, y, 1, toneText(mark.tone))
				}
				if len(series) == 1 {
					x := r.X + r.W/2
					y := r.Y + r.H - ratio(series[0].value)*r.H
					p.Fill(ui.Rect{X: x - 2, Y: y - 2, W: 4, H: 4}, accent, 2)
					return
				}
				for i := 1; i < len(series); i++ {
					step := float32(1) / float32(len(series)-1)
					x0 := r.X + r.W*float32(i-1)*step
					x1 := r.X + r.W*float32(i)*step
					y0 := r.Y + r.H - ratio(series[i-1].value)*r.H
					y1 := r.Y + r.H - ratio(series[i].value)*r.H
					c := accent
					if series[i].tone != ToneNeutral {
						c = toneText(series[i].tone)
					}
					p.Line(x0, y0, x1, y1, 1.5, c)
				}
			})
		}
		if summary != nil && plainText(summary) != "" {
			rc.richText(summary, smallMutedStyle)
		}
	})
}

// ── tool / agent / checklist ────────────────────────────────────────────────

func (rc *renderContext) toolView(n *Node, depth int) {
	props := n.Props
	status := firstString(props["status"], "done")
	collapsible := asBoolOr(props["collapsible"], false)
	open := rc.disclosure(n, "tool-open:"+n.ID)
	inline := asString(props["frame"]) == "inline"
	title := textProp(props, "title", "name")
	target := textProp(props, "target", "activityTarget")
	href := safeHref(props["href"])
	changes := asRecord(props["changes"])
	meta := asArray(props["meta"])
	badges := asArray(props["badges"])
	actions := asArray(props["tools"])
	exit, hasExit := asNumber(props["exit"])
	note := textProp(props, "note")
	age, hasAge := asNumber(props["age"])
	took, hasTook := asNumber(props["took"])
	preview := asRecord(props["preview"])
	previewLines := intOr(nil, -1)
	if preview != nil {
		if v, ok := asInt(preview["lines"]); ok && v >= 0 {
			previewLines = v
		}
	}

	role := asString(props["role"])
	ircMessage := role == "zeta.tool.write" && plainText(title) == "IRC"
	base := cardStyle
	if inline {
		base = s.Of(
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS),
			s.Padding(spaceXS, spaceSM), s.Radius(radiusMD), s.Background(s.Palette.Background),
			s.BorderWidth(1), s.BorderColor(s.Palette.Border),
		)
	} else {
		base = s.Of(base, s.Gap(spaceXS))
	}
	if ircMessage {
		base = s.Of(base, s.BorderColor(s.Palette.Accent), s.Background(s.Palette.Surface))
	}
	el := ui.Column().Style(rc.styleFor(n, base))
	el = rc.applyNodeMeta(n, el, firstString(plainText(title), props["intent"], props["name"], "tool"), true)
	el.Children(func() {
		header := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Width(s.Fill))
		if collapsible {
			header = header.Focusable().Role(ui.RoleButton).Style(
				s.Hover(s.Background(s.Palette.SurfaceHover)),
				s.Cursor(s.CursorPointer), s.Radius(radiusSM),
			).OnClick(open.toggle)
		}
		header.Children(func() {
			dotColor := toneText(statusTone(status))
			dotElement(dotColor)
			if title != nil {
				titleStyle := s.Of(strongTextStyle, s.NoWrap(true))
				if ircMessage {
					titleStyle = s.Of(titleStyle, s.TextColor(s.Palette.Accent))
				}
				rc.richText(title, titleStyle)
			} else if name := asString(props["name"]); name != "" {
				ui.Text(name).Style(strongTextStyle)
			}
			if target != nil && plainText(target) != "" {
				if href != "" {
					rc.linkText(plainText(target), href, s.Of(monoSmallStyle, s.SingleLine(true)))
				} else {
					rc.richText(target, s.Of(monoSmallStyle, s.SingleLine(true)))
				}
			}
			if changes != nil {
				if added, ok := asNumber(changes["added"]); ok {
					ui.Text(fmt.Sprintf("+%d", int(added))).Style(s.Of(monoSmallStyle, s.TextColor(s.Palette.Success)))
				}
				if removed, ok := asNumber(changes["removed"]); ok {
					ui.Text(fmt.Sprintf("−%d", int(removed))).Style(s.Of(monoSmallStyle, s.TextColor(s.Palette.Danger)))
				}
			}
			for _, raw := range meta {
				if t, ok := raw.(string); ok && strings.HasPrefix(t, "+") || strings.HasPrefix(fmt.Sprint(raw), "−") {
					continue
				}
				rc.richText(raw, s.Of(smallMutedStyle, s.SingleLine(true)))
			}
			for _, rawBadge := range badges {
				rec := asRecord(rawBadge)
				if rec == nil {
					continue
				}
				text := asString(rec["text"])
				if text == "" {
					continue
				}
				b := ui.Text(text).Style(badgeStyle(toneOf(rec["tone"])))
				if title := asString(rec["title"]); title != "" {
					b = b.Tooltip(title)
				}
				_ = b
			}
			if hasExit && exit != 0 {
				ui.Text(fmt.Sprintf("exit %d", int(exit))).Style(s.Of(smallMutedStyle, s.TextColor(s.Palette.Danger)))
			}
			if note != nil && plainText(note) != "" {
				rc.richText(note, smallMutedStyle)
			}
			if status == "running" && hasAge {
				ui.Text(formatDurationMs(age, "")).Style(smallMutedStyle)
			} else if status != "running" && hasTook {
				ui.Text(formatDurationMs(took, "")).Style(smallMutedStyle)
			}
			if status == "running" {
				ui.Spinner().Style(s.Width(12), s.Height(12))
			}
			for _, rawAction := range actions {
				rec := asRecord(rawAction)
				if rec == nil {
					continue
				}
				aid := asString(rec["id"])
				label := firstString(rec["label"], rec["id"])
				icon := asString(rec["icon"])
				btn := ui.Button("").Label(label).Style(buttonQuietStyle, buttonSmallStyle)
				if disabledLong := asString(rec["disabled"]); disabledLong != "" {
					btn = btn.Disabled(true).Tooltip(disabledLong)
				} else if asBoolOr(rec["disabled"], false) {
					btn = btn.Disabled(true)
				} else {
					btn.OnClick(func() { rc.emitAction(n, aid) })
				}
				btn.Children(func() {
					if icon != "" {
						rc.iconGlyph(icon, "")
					} else {
						ui.Text(label)
					}
				})
			}
			if collapsible {
				disclosureElement(open.isOpen)
			}
		})
		open.body(func() {
			body := ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS), s.PaddingTop(spaceXS))
			body.Children(func() {
				rc.children(n, depth)
			})
			_ = previewLines
		})
	})
}

func (rc *renderContext) checklistView(n *Node) {
	props := n.Props
	phases := asArray(props["phases"])
	mode := firstString(props["mode"], "full")
	el := ui.Column().Style(rc.styleFor(n, s.Of(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceSM))))
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "checklist"), true)
	el.Children(func() {
		if note := textProp(props, "note"); note != nil && plainText(note) != "" {
			rc.richText(note, mutedTextStyle)
		}
		for pi, rawPhase := range phases {
			rec := asRecord(rawPhase)
			if rec == nil {
				continue
			}
			phaseID := firstString(rec["id"], fmt.Sprint(pi))
			items := asArray(rec["items"])
			collapsed, controlled := asBool(rec["collapsed"])
			closed := rc.loc.Bool("checklist:"+n.ID+":"+phaseID, collapsed)
			isClosed := func() bool {
				if controlled {
					return collapsed
				}
				return closed.Get()
			}
			toggle := func() {
				nextOpen := closed.Peek()
				if controlled {
					nextOpen = collapsed
				} else {
					closed.Set(!nextOpen)
				}
				rc.emitToggleOpen(n, nextOpen, phaseID)
			}
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS)).Children(func() {
				head := ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS), s.Padding(2, 4),
					s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)), s.Radius(radiusSM)).
					Focusable().Role(ui.RoleButton).OnClick(toggle)
				head.Children(func() {
					disclosureElement(func() bool { return !isClosed() })
					if title := textProp(rec, "title", "label"); title != nil {
						rc.richText(title, s.Of(strongTextStyle, s.Grow(1)))
					} else {
						ui.Box().Style(s.Grow(1))
					}
					ui.Text(fmt.Sprint(len(items))).Style(smallMutedStyle)
				})
				body := func() {
					ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(2), s.PaddingLeft(spaceSM)).Children(func() {
						for ii, rawItem := range items {
							irec := asRecord(rawItem)
							if irec == nil {
								continue
							}
							itemID := firstString(irec["id"], fmt.Sprint(ii))
							_ = itemID
							status := firstString(irec["status"], "pending")
							glyph := "○"
							tone := ToneMuted
							switch status {
							case "active":
								glyph, tone = "◐", ToneAccent
							case "done":
								glyph, tone = "✓", ToneSuccess
							case "dropped":
								glyph, tone = "–", ToneMuted
							case "blocked":
								glyph, tone = "!", ToneError
							}
							ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Start), s.Gap(spaceSM)).Children(func() {
								ui.Text(glyph).Style(s.Of(s.TextColor(toneText(tone)), s.Width(14)))
								ui.Column().Style(s.Direction(s.Vertical), s.Gap(2), s.Grow(1)).Children(func() {
									rc.richText(irec["text"], baseTextStyle)
									if mode != "compact" {
										if itemNote := textProp(irec, "note"); itemNote != nil && plainText(itemNote) != "" {
											rc.richText(itemNote, smallMutedStyle)
										}
									}
								})
							})
						}
					})
				}
				if controlled {
					if !collapsed {
						body()
					}
				} else {
					ui.Show(closed, nil, body)
				}
			})
		}
	})
}

func (rc *renderContext) agentView(n *Node, depth int) {
	props := n.Props
	status := firstString(props["status"], "idle")
	collapsible := asBoolOr(props["collapsible"], false)
	open := rc.disclosure(n, "agent-open:"+n.ID)
	name := firstString(props["name"], "Agent")
	openAction := clickActionOf(props)
	stats := asRecord(props["stats"])
	tool := asRecord(props["tool"])
	retry := asRecord(props["retry"])
	badges := asArray(props["badges"])
	nestDepth := intOr(props["depth"], 0)
	base := rc.styleFor(n, s.Of(cardStyle, s.Gap(spaceXS)))
	if nestDepth > 0 {
		if nestDepth > 8 {
			nestDepth = 8
		}
		base = s.Of(base, s.Margin(0, 0, 0, float32(nestDepth*10)))
	}
	el := ui.Column().Style(base)
	el = rc.applyNodeMeta(n, el, name, true)
	el.Children(func() {
		headStyle := s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Width(s.Fill))
		if collapsible {
			headStyle = s.Of(headStyle, s.Hover(s.Background(s.Palette.SurfaceHover)),
				s.Cursor(s.CursorPointer), s.Radius(radiusSM))
		}
		ui.Row().Style(headStyle).Children(func() {
			dotElement(toneText(statusTone(status)))
			if openAction != "" {
				ui.Button("").Label(name).Style(buttonQuietStyle, s.Padding(0, 2), s.FontWeight(s.Semibold)).
					OnClick(func() { rc.emitAction(n, openAction) }).Children(func() { ui.Text(name) })
			} else {
				ui.Text(name).Style(strongTextStyle)
			}
			if agent := asString(props["agent"]); agent != "" {
				ui.Text(agent).Style(badgeStyle(ToneAccent))
			}
			if model := asString(props["model"]); model != "" {
				ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)).Children(func() {
					if thinking := asString(props["thinking"]); thinking != "" {
						dotElement(toneText(toneOf(thinking)))
					}
					ui.Text(model).Style(smallMutedStyle)
				})
			}
			for _, raw := range badges {
				rec := asRecord(raw)
				if rec == nil {
					continue
				}
				if text := asString(rec["text"]); text != "" {
					ui.Text(text).Style(badgeStyle(toneOf(rec["tone"])))
				}
			}
			if task := textProp(props, "task"); task != nil && plainText(task) != "" {
				rc.richText(task, s.Of(mutedTextStyle, s.Grow(1), s.SingleLine(true)))
			} else {
				ui.Box().Style(s.Grow(1))
			}
			if collapsible {
				ui.Button("").Label("toggle "+name).Style(buttonQuietStyle, s.Padding(0, 4)).
					OnClick(open.toggle).Children(func() {
					disclosureElement(open.isOpen)
				})
			}
		})
		if tool != nil && asString(tool["name"]) != "" {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
				ui.Text(asString(tool["name"])).Style(monoSmallStyle)
				if intent := textProp(tool, "intent"); intent != nil {
					rc.richText(intent, s.Of(mutedTextStyle, s.Grow(1), s.SingleLine(true)))
				}
				if age, ok := asNumber(tool["age"]); ok {
					ui.Text(formatDurationMs(age, "")).Style(smallMutedStyle)
				}
			})
		}
		if retry != nil {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM)).Children(func() {
				attempt, hasA := asInt(retry["attempt"])
				maxAttempts, hasM := asInt(retry["max"])
				if hasA && hasM {
					ui.Text(fmt.Sprintf("%d/%d", attempt, maxAttempts)).Style(monoSmallStyle)
				}
				if errMsg := asString(retry["error"]); errMsg != "" {
					ui.Text(errMsg).Style(s.Of(smallMutedStyle, s.TextColor(s.Palette.Danger)))
				}
			})
		}
		if stats != nil {
			ui.Row().Style(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM), s.Wrap(true)).Children(func() {
				if v, ok := asNumber(stats["tools"]); ok {
					ui.Text(fmt.Sprintf("%d tools", int(v))).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["requests"]); ok {
					ui.Text(fmt.Sprintf("%d requests", int(v))).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["tokens"]); ok {
					ui.Text("tokens " + formatNumber(v)).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["context"]); ok {
					ui.Text(fmt.Sprintf("context %d%%", int(math.Round(v*100)))).Style(smallMutedStyle)
				}
				if cl := asString(stats["contextLabel"]); cl != "" {
					ui.Text(cl).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["cost"]); ok {
					ui.Text(fmt.Sprintf("$%.2f", v)).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["age"]); ok {
					ui.Text(formatDurationMs(v, "")).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["took"]); ok {
					ui.Text(formatDurationMs(v, "")).Style(smallMutedStyle)
				}
				if v, ok := asNumber(stats["done"]); ok && status == "running" {
					d := math.Max(0, math.Min(1, v))
					ui.Text(fmt.Sprintf("%d%%", int(math.Round(d*100)))).Style(monoSmallStyle)
					bar := ui.ProgressBar(d).Style(s.Height(4), s.Width(80))
					_ = bar
				}
			})
		}
		open.body(func() {
			ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(spaceXS), s.PaddingTop(spaceXS)).Children(func() {
				rc.children(n, depth)
			})
		})
	})
}

// ── avatars ─────────────────────────────────────────────────────────────────

func avatarNameFromProps(props map[string]any) (name string, blobID string) {
	mark := asRecord(props["mark"])
	if mark != nil {
		name = firstString(mark["text"], mark["name"])
		blobID = firstString(mark["blob"], mark["blobId"])
	}
	if name == "" {
		name = firstString(props["name"], props["label"], props["text"], props["alt"], props["title"])
	}
	if name == "" {
		if plain := plainText(textProp(props, "text", "label")); plain != "" {
			name = plain
		}
	}
	if name == "" {
		name = "?"
	}
	if blobID == "" {
		blobID = firstString(props["blob"], props["blobId"], props["avatarBlob"])
	}
	return name, blobID
}

func (rc *renderContext) avatarView(n *Node) {
	props := n.Props
	name, blobID := avatarNameFromProps(props)
	var bitmap *ui.Bitmap
	if src, ok := rc.blobImage(blobID); ok {
		if b, ok := src.(*ui.Bitmap); ok {
			bitmap = b
		}
	}
	size := float32(28)
	if f, ok := asNumber(props["size"]); ok && f > 0 {
		size = float32(f)
	}
	av := ui.Avatar(name, bitmap).Label(name).Style(rc.styleFor(n, s.Of(s.Width(size), s.Height(size))))
	av = rc.applyNodeMeta(n, av, name, true)
	_ = av
}

func (rc *renderContext) avatarsView(n *Node) {
	props := n.Props
	el := ui.Row().Style(rc.styleFor(n, s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(4)))).Role(ui.RoleGroup)
	el = rc.applyNodeMeta(n, el, firstString(props["aria"], props["title"], "avatars"), true)
	el.Children(func() {
		items := asArray(props["items"])
		if len(items) > 0 {
			for _, raw := range items {
				rec := asRecord(raw)
				if rec == nil {
					name := asString(raw)
					if name == "" {
						name = "?"
					}
					ui.Avatar(name, nil).Label(name).Style(s.Width(24), s.Height(24))
					continue
				}
				name, blobID := avatarNameFromProps(rec)
				var bitmap *ui.Bitmap
				if src, ok := rc.blobImage(blobID); ok {
					if b, ok := src.(*ui.Bitmap); ok {
						bitmap = b
					}
				}
				ui.Avatar(name, bitmap).Label(name).Style(s.Width(24), s.Height(24))
			}
			return
		}
		if len(n.Children) > 0 {
			rc.children(n, 0)
			return
		}
		if text := textProp(props, "text", "label"); text != nil {
			rc.richText(text, mutedTextStyle)
			return
		}
		ui.Avatar("?", nil).Label("avatar").Style(s.Width(24), s.Height(24))
	})
}

// zetaLockupSize is the mark's edge in the builtin lockup, in DIPs. The
// wordmark beside it carries the brand name at a size that reads at normal
// pane widths.
const zetaLockupSize = 34

// renderZetaLockup draws the builtin brand image: the cluster mark next to a
// solid ZETA wordmark with the product tagline under it.
func (rc *renderContext) renderZetaLockup(n *Node, alt string) {
	row := ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceSM),
		s.Padding(spaceXS, 0),
	).Label(alt)
	row = rc.applyNodeMeta(n, row, alt, true)
	row.Children(func() {
		if img := imageElement(zetaMark); img != nil {
			img.Fit(ui.Contain).Style(s.Width(zetaLockupSize), s.Height(zetaLockupSize), s.NoShrink(true))
		}
		ui.Column().Style(s.Direction(s.Vertical), s.Align(s.Start), s.Gap(0)).Children(func() {
			ui.Text("ZETA").Style(s.Of(
				s.FontSize(fontXL), s.FontWeight(s.Bold), s.TextColor(s.Palette.Text),
				s.SingleLine(true),
			))
			ui.Text("Zeta Code").Style(s.Of(s.FontSize(fontXS), s.TextColor(s.Palette.TextMuted), s.SingleLine(true)))
		})
	})
}
