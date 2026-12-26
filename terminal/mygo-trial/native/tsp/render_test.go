// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

func tnode(id, kind string, props map[string]any, children ...*Node) *Node {
	if props == nil {
		props = map[string]any{}
	}
	return &Node{ID: id, Kind: kind, Props: props, Children: children}
}

func tdoc(roots ...*Node) *Document {
	d := &Document{Roots: roots, Nodes: map[string]*Node{}}
	var visit func(*Node)
	visit = func(n *Node) {
		if n == nil {
			return
		}
		d.Nodes[n.ID] = n
		for _, c := range n.Children {
			visit(c)
		}
	}
	for _, r := range roots {
		visit(r)
	}
	return d
}

func collectEvents() (RenderOptions, *[]Event) {
	var events []Event
	opts := RenderOptions{
		Emit: func(ev Event) {
			events = append(events, ev)
		},
	}
	return opts, &events
}

func renderTester(t *testing.T, doc *Document, opts RenderOptions, w, h float32) *ui.Tester {
	t.Helper()
	tt := ui.NewTester(func() {
		RenderRoot(doc, opts)
	}, w, h)
	return tt
}

func TestIrcCardRoleRendersMessageWindow(t *testing.T) {
	doc := tdoc(tnode("irc", "card",
		map[string]any{
			"role": "zeta.irc.incoming", "tone": "info",
			"head": "IRC ⟵ Anna", "collapsible": true,
		},
		tnode("irc-body", "md", map[string]any{"text": "Review the parser"}),
	))
	tt := renderTester(t, doc, RenderOptions{}, 420, 320)
	defer tt.Close()
	for _, want := range []string{"IRC", "Anna", "Review the parser"} {
		if !tt.HasText(want) {
			t.Fatalf("IRC card missing %q; texts=%v", want, tt.Texts())
		}
	}
}

func hasEvent(events []Event, match func(Event) bool) bool {
	for _, ev := range events {
		if match(ev) {
			return true
		}
	}
	return false
}

func tinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 3))
	for y := range 3 {
		for x := range 4 {
			img.Set(x, y, color.RGBA{R: 40, G: 120, B: 220, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

// allKindNodes returns one representative node per TSP kind in sdk.Kinds.
func allKindNodes() []*Node {
	return []*Node{
		tnode("k-col", "col", map[string]any{"gap": "sm"}, tnode("k-col-text", "text", map[string]any{"text": "col child"})),
		tnode("k-row", "row", map[string]any{"gap": "xs"}, tnode("k-row-text", "text", map[string]any{"text": "row child"})),
		tnode("k-card", "card", map[string]any{"head": "Card head", "collapsible": true, "status": "running"},
			tnode("k-card-body", "text", map[string]any{"text": "card body"})),
		tnode("k-section", "section", map[string]any{"head": "Section head", "collapsible": true, "took": 1200},
			tnode("k-section-body", "text", map[string]any{"text": "section body"})),
		tnode("k-rule", "rule", map[string]any{"label": "rule label"}),
		tnode("k-spacer", "spacer", map[string]any{"size": "sm"}),
		tnode("k-text", "text", map[string]any{"text": "hello text"}),
		tnode("k-md", "md", map[string]any{"text": "## Release notes\n\nAll **checks** passed."}),
		tnode("k-code", "code", map[string]any{"text": "const a = 1;\nconst b = 2;", "lang": "ts", "numbers": true, "path": "a.ts"}),
		tnode("k-diff", "diff", map[string]any{"text": "-old\n+new", "path": "a.ts"}),
		tnode("k-ansi", "ansi", map[string]any{"text": "\x1b[32mok\x1b[0m"}),
		tnode("k-math", "math", map[string]any{"text": "E = mc^2", "display": true}),
		tnode("k-image", "image", map[string]any{"alt": "Zeta mark", "builtin": "zeta", "w": 64, "h": 32}),
		tnode("k-media", "media", map[string]any{"path": "C:\\shots\\before.png", "rev": "HEAD"}),
		tnode("k-web", "web", map[string]any{"title": "Docs", "url": "https://example.com/a"}),
		tnode("k-kv", "kv", map[string]any{"layout": "grid", "items": []any{
			map[string]any{"k": "Branch", "v": "main"},
			map[string]any{"k": "Changes", "v": []any{map[string]any{"t": "+3", "s": "success"}}},
		}}),
		tnode("k-stats", "stats", map[string]any{"layout": "inline", "items": []any{
			map[string]any{"k": "Lines", "v": "42"},
		}}),
		tnode("k-table", "table", map[string]any{
			"cols": []any{map[string]any{"id": "name", "head": "Name"}, map[string]any{"id": "status", "head": "Status", "align": "end"}},
			"rows": []any{map[string]any{"id": "r1", "cells": map[string]any{"name": "build", "status": "ok"}}},
		}),
		tnode("k-tree", "tree", map[string]any{"nodes": []any{
			map[string]any{"id": "a", "label": "parent", "open": true, "children": []any{
				map[string]any{"id": "b", "label": "child"},
			}},
		}}),
		tnode("k-json", "json", map[string]any{"value": map[string]any{"alpha": 1, "nested": map[string]any{"beta": 2}}, "open": 1}),
		tnode("k-badge", "badge", map[string]any{"text": "badge text", "tone": "success"}),
		tnode("k-kbd", "kbd", map[string]any{"keys": []any{"ctrl", "c"}}),
		tnode("k-icon", "icon", map[string]any{"name": "check", "aria": "done"}),
		tnode("k-spinner", "spinner", map[string]any{"style": "dots", "label": "working"}),
		tnode("k-shimmer", "shimmer", map[string]any{"text": "shimmer text"}),
		tnode("k-elapsed", "elapsed", map[string]any{"age": 1000, "stopped": 1250}),
		tnode("k-progress", "progress", map[string]any{"value": 0.4, "label": "progress 40%"}),
		tnode("k-rate", "rate", map[string]any{"value": 12.5, "unit": "tok/s"}),
		tnode("k-list", "list", map[string]any{"selected": "i2"},
			tnode("i1", "item", map[string]any{"label": "first item", "detail": "one"}),
			tnode("i2", "item", map[string]any{"label": "second item", "detail": "two"}),
		),
		tnode("k-item", "item", map[string]any{"label": "standalone item", "detail": "detail"}),
		tnode("k-tabs", "tabs", map[string]any{"active": "a", "items": []any{
			map[string]any{"id": "a", "label": "Tab A"}, map[string]any{"id": "b", "label": "Tab B"},
		}}),
		tnode("k-editor", "editor", map[string]any{"text": "editor draft", "cursor": 5, "mode": "NORMAL", "prompt": ">"}),
		tnode("k-input", "input", map[string]any{"text": "query", "placeholder": "Search", "aria": "Input"}),
		tnode("k-button", "button", map[string]any{"text": "Approve", "variant": "primary", "actions": map[string]any{"click": "approve"}}),
		tnode("k-buttons", "buttons", map[string]any{"variant": "joined"},
			tnode("k-btn-1", "button", map[string]any{"text": "Go", "actions": map[string]any{"click": "go"}}),
		),
		tnode("k-menu", "menu", map[string]any{"text": "More", "items": []any{
			"copy", "-", map[string]any{"id": "del", "label": "Delete", "checked": true},
		}}),
		tnode("k-doc", "doc", map[string]any{"text": "# Doc title\n\nBody text", "comments": []any{
			map[string]any{"id": "c1", "quote": "Body", "note": "note"},
		}}),
		tnode("k-status", "status", map[string]any{"transparent": true}, tnode("k-status-t", "text", map[string]any{"text": "status text"})),
		tnode("k-seg", "seg", map[string]any{"icon": "terminal", "spans": []any{map[string]any{"t": "terminal", "s": "muted"}}}),
		tnode("k-overlay", "overlay", map[string]any{"anchor": "center", "head": "Overlay head"},
			tnode("k-overlay-body", "text", map[string]any{"text": "Overlay body"})),
		tnode("k-toast", "toast", map[string]any{"text": "Saved", "action": "undo", "label": "Undo", "ttl": 5000}),
		tnode("k-rows", "rows", map[string]any{"cols": 20, "lines": []any{"row one", "row two"}}),
		tnode("k-picker", "picker", map[string]any{
			"title": "Models", "query": "",
			"items":   []any{map[string]any{"id": "m1", "label": "alpha", "detail": "first model"}},
			"scopes":  []any{map[string]any{"id": "all", "label": "All", "count": 1}},
			"actions": []any{map[string]any{"id": "close", "label": "Close", "keys": []any{"esc"}}},
		}),
		tnode("k-prefs", "prefs", map[string]any{
			"title": "Settings", "page": "general",
			"pages": []any{map[string]any{"id": "general", "label": "General"}},
			"sections": []any{map[string]any{"id": "s", "title": "Section", "rows": []any{
				map[string]any{"id": "theme", "label": "Theme", "control": map[string]any{"k": "switch", "on": true}},
				map[string]any{"id": "mode", "label": "Mode", "control": map[string]any{
					"k": "choice", "value": "a", "options": []any{
						map[string]any{"value": "a", "label": "Alpha"},
						map[string]any{"value": "b", "label": "Beta"},
					},
				}},
			}}},
		}),
		tnode("k-tool", "tool", map[string]any{
			"name": "bash", "title": "Bash", "target": "go test", "status": "done", "took": 800, "exit": 0,
			"actions": map[string]any{"click": "open"},
		}, tnode("k-tool-out", "ansi", map[string]any{"text": "ok"})),
		tnode("k-checklist", "checklist", map[string]any{"phases": []any{map[string]any{
			"id": "p", "title": "Phase", "items": []any{map[string]any{"id": "i", "text": "task", "status": "done"}},
		}}}),
		tnode("k-agent", "agent", map[string]any{
			"name": "Scout", "status": "running", "model": "fast",
			"stats": map[string]any{"tools": 2, "context": 0.3},
		}),
		tnode("k-chart", "chart", map[string]any{
			"kind": "bars", "series": []any{map[string]any{"label": "a", "value": 2}}, "summary": "chart summary 2",
		}),
		tnode("k-meter", "meter", map[string]any{"value": 0.6, "style": "bar", "label": "meter 60%"}),
		tnode("k-effort", "effort", map[string]any{"level": "high", "label": "high effort"}),
		tnode("k-el", "el", map[string]any{"tag": "section", "text": "el text"}, tnode("k-el-child", "text", map[string]any{"text": "el child"})),
		tnode("k-select", "select", map[string]any{"title": "Select models", "items": []any{map[string]any{"id": "s1", "label": "select alpha"}}, "query": ""}),
		tnode("k-switch", "switch", map[string]any{"text": "Enable sync", "on": true}),
		tnode("k-slider", "slider", map[string]any{"label": "Volume", "value": 0.5, "min": 0, "max": 1, "step": 0.1}),
		tnode("k-field", "field", map[string]any{"label": "Name", "text": "Ada"}),
		tnode("k-otp", "otp", map[string]any{"code": "123", "length": 6, "label": "Code"}),
		tnode("k-avatar", "avatar", map[string]any{"name": "Ada Lovelace"}),
		tnode("k-avatars", "avatars", map[string]any{"items": []any{"Ada", "Grace"}}),
		tnode("k-breadcrumb", "breadcrumb", map[string]any{"items": []any{"Home", "Docs", "Page"}}),
		tnode("k-pager", "pager", map[string]any{"page": 1, "total": 3}),
		tnode("k-empty", "empty", map[string]any{"text": "Nothing here"}),
		tnode("k-skeleton", "skeleton", map[string]any{"lines": 3}),
		tnode("k-calendar", "calendar", map[string]any{"date": "2026-12-18"}),
		tnode("k-date", "date", map[string]any{"date": "2026-12-18"}),
		tnode("k-menubar", "menubar", map[string]any{}, tnode("k-menubar-btn", "button", map[string]any{"text": "File"})),
		tnode("k-nav", "nav", map[string]any{"items": []any{map[string]any{"id": "home", "label": "Home", "active": true}}}),
		tnode("k-split", "split", map[string]any{"gap": "sm"}, tnode("k-split-a", "text", map[string]any{"text": "split a"})),
		tnode("k-scroll", "scroll", map[string]any{"height": "120px"}, tnode("k-scroll-t", "text", map[string]any{"text": "scroll text"})),
		tnode("k-carousel", "carousel", map[string]any{"items": []any{map[string]any{"id": "c1", "title": "Slide One", "detail": "detail"}}}),
		tnode("k-message", "message", map[string]any{"author": "Zeta", "time": "now", "status": "sent"},
			tnode("k-message-t", "text", map[string]any{"text": "hello message"})),
		tnode("k-attachment", "attachment", map[string]any{"name": "report.pdf", "path": "C:\\docs\\report.pdf", "size": 2048}),
		tnode("k-trace", "trace", map[string]any{"title": "Tool trace", "status": "ok", "lines": []any{
			map[string]any{"id": "l1", "title": "read", "target": "a.ts", "status": "done"},
		}}),
		tnode("k-stacktrace", "stacktrace", map[string]any{
			"error":  map[string]any{"type": "TypeError", "message": "boom"},
			"frames": []any{map[string]any{"fn": "run", "file": "a.ts", "line": 3, "col": 1}},
		}),
		tnode("k-suggestions", "suggestions", map[string]any{"items": []any{map[string]any{"id": "s1", "text": "Try again"}}}),
		tnode("k-questions", "questions", map[string]any{"items": []any{map[string]any{"id": "q1", "question": "Continue?"}}}),
		tnode("k-block", "block", map[string]any{}, tnode("k-block-t", "text", map[string]any{"text": "inside block"})),
		tnode("k-shell", "shell", map[string]any{
			"cwd": "/repo", "steps": true,
			"presentation": map[string]any{
				"rows": []any{map[string]any{
					"id": "r1", "node": "n1", "depth": 0,
					"segments": []any{map[string]any{"text": "go test", "style": "strong"}},
					"meta":     "1ms",
				}},
				"message": "done",
			},
		}),
	}
}

func TestAllKindsRender(t *testing.T) {
	nodes := allKindNodes()
	if len(nodes) != len(sdk.Kinds) {
		t.Fatalf("allKindNodes has %d nodes, Kinds has %d", len(nodes), len(sdk.Kinds))
	}
	seen := map[string]bool{}
	for _, n := range nodes {
		if seen[n.Kind] {
			t.Errorf("duplicate kind in coverage doc: %s", n.Kind)
		}
		seen[n.Kind] = true
	}
	for _, kind := range sdk.Kinds {
		if !seen[kind] {
			t.Errorf("missing kind coverage: %s", kind)
		}
	}
	doc := tdoc(tnode("root", "col", map[string]any{"gap": "md"}, nodes...))
	opts, _ := collectEvents()
	tt := renderTester(t, doc, opts, 1000, 12000)
	if tt.HasText("Unsupported content") {
		t.Errorf("coverage doc rendered an unsupported fallback: %v", tt.Texts())
	}
	want := []string{
		"hello text", "Release notes", "old", "new", "E = mc^2", "Zeta mark", "before.png",
		"Branch", "main", "build", "parent", "alpha", "badge text", "working", "Saved",
		"progress 40%", "first item", "standalone item", "Tab A", "NORMAL",
		"Approve", "More", "Doc title", "Overlay body", "Models", "Settings", "Bash",
		"Phase", "Scout", "chart summary 2", "meter 60%", "Enable sync", "Volume",
		"Home", "Slide One", "hello message", "report.pdf", "Tool trace", "TypeError: boom",
		"Try again", "Continue?", "inside block", "go test", "Nothing here",
	}
	for _, text := range want {
		if !tt.HasText(text) {
			t.Errorf("coverage doc missing text %q", text)
		}
	}
	if untracked := tt.Untracked(); len(untracked) > 0 {
		t.Errorf("untracked reads in renderer: %v", untracked)
	}
}

func TestUnknownKindFallback(t *testing.T) {
	doc := tdoc(tnode("future", "quantum-tabs", map[string]any{"title": "Future"},
		tnode("known", "text", map[string]any{"text": "known child"})))
	tt := renderTester(t, doc, RenderOptions{}, 400, 200)
	if !tt.HasText("Unsupported content: quantum-tabs") {
		t.Errorf("missing unknown fallback: %v", tt.Texts())
	}
	if !tt.HasText("known child") {
		t.Errorf("missing unknown fallback child: %v", tt.Texts())
	}
}

func TestButtonActionAndDisabled(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("root", "col", nil,
		tnode("b1", "button", map[string]any{"text": "Run", "actions": map[string]any{"click": "go"}, "on": true}),
		tnode("b2", "button", map[string]any{"text": "Blocked", "disabled": "locked", "actions": map[string]any{"click": "nope"}}),
	))
	tt := renderTester(t, doc, opts, 400, 200)
	if err := tt.Click("Run"); err != nil {
		t.Fatalf("click Run: %v", err)
	}
	if len(*events) != 1 {
		t.Fatalf("events = %+v", *events)
	}
	ev := (*events)[0]
	if ev.Ev != "action" || ev.ID != "b1" || ev.Act != "go" {
		t.Errorf("unexpected action event: %+v", ev)
	}
	if ev.Checked == nil || *ev.Checked != false {
		t.Errorf("button toggle checked = %v, want false (from on=true)", ev.Checked)
	}
	_ = tt.Click("Blocked") // disabled: no event
	if len(*events) != 1 {
		t.Errorf("disabled button emitted: %+v", *events)
	}
}

func TestQuestionSuggestionSelect(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("root", "col", nil,
		tnode("q", "questions", map[string]any{"items": []any{map[string]any{
			"id": "q1", "question": "Continue?", "options": []any{
				map[string]any{"id": "yes", "label": "Yes"},
				map[string]any{"id": "no", "label": "No"},
			},
		}}}),
		tnode("s", "suggestions", map[string]any{"items": []any{map[string]any{"id": "s1", "text": "Try again"}}}),
	))
	tt := renderTester(t, doc, opts, 500, 300)
	if err := tt.Click("Yes"); err != nil {
		t.Fatalf("click Yes: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "select" && ev.ID == "q" && ev.Item == "yes" }) {
		t.Errorf("missing question select event: %+v", *events)
	}
	if err := tt.Click("Try again"); err != nil {
		t.Fatalf("click suggestion: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "select" && ev.ID == "s" && ev.Item == "s1" }) {
		t.Errorf("missing suggestion select event: %+v", *events)
	}
}

func TestInputChangeFocusAndPaste(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("in1", "input", map[string]any{"text": "hello", "cursor": 5, "aria": "Search"}))
	tt := renderTester(t, doc, opts, 400, 200)
	if err := tt.Focus("Search"); err != nil {
		t.Fatalf("focus input: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "focus" && ev.ID == "in1" }) {
		t.Errorf("missing focus event: %+v", *events)
	}
	tt.Type("!")
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "change" && ev.ID == "in1" && ev.Text == "hello!" }) {
		t.Errorf("missing change event with text hello!: %+v", *events)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "edit" && ev.ID == "in1" && ev.Text == "!" }) {
		t.Errorf("missing edit event: %+v", *events)
	}
	tt.SetClipboard(" world")
	tt.Key(ui.Cmd, ui.KeyV)
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "paste" && ev.ID == "in1" && ev.Text == " world" }) {
		t.Errorf("missing paste event: %+v", *events)
	}
}

func TestTreeToggle(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("tr", "tree", map[string]any{"nodes": []any{map[string]any{
		"id": "a", "label": "parent", "open": false, "children": []any{map[string]any{"id": "b", "label": "child"}},
	}}}))
	tt := renderTester(t, doc, opts, 400, 300)
	if err := tt.Click("parent"); err != nil {
		t.Fatalf("click parent: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "toggle" && ev.ID == "tr" && ev.Item == "a" && ev.Fields["open"] == true
	}) {
		t.Errorf("missing tree toggle event: %+v", *events)
	}
	if !tt.HasText("child") {
		t.Errorf("child not revealed after expand: %v", tt.Texts())
	}
}

func TestMarkdownCodeDiff(t *testing.T) {
	doc := tdoc(tnode("root", "col", nil,
		tnode("md", "md", map[string]any{"text": "## Release notes\n\nAll **checks** passed.\n\n```go\nfmt.Println(1)\n```"}),
		tnode("code", "code", map[string]any{"text": "const a = 1;\nconst b = 2;", "lang": "ts", "numbers": true}),
		tnode("diff", "diff", map[string]any{"text": "-old line\n+new line", "path": "a.ts"}),
	))
	tt := renderTester(t, doc, RenderOptions{}, 600, 500)
	for _, text := range []string{"Release notes", "checks", "fmt.Println(1)", "const", "a", "2", "old line", "new line", "a.ts"} {
		if !tt.HasText(text) {
			t.Errorf("missing %q; texts=%v", text, tt.Texts())
		}
	}
}

func TestPickerSelectionActions(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("p", "picker", map[string]any{
		"title": "Models", "query": "", "scope": "all",
		"items": []any{
			map[string]any{"id": "m1", "label": "alpha"},
			map[string]any{"id": "m2", "label": "beta"},
		},
		"scopes":  []any{map[string]any{"id": "all", "label": "All", "count": 2}},
		"actions": []any{map[string]any{"id": "close", "label": "Close"}},
	}))
	tt := renderTester(t, doc, opts, 700, 500)
	if err := tt.Click("alpha"); err != nil {
		t.Fatalf("click alpha: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "select" && ev.ID == "p" && ev.Item == "m1" }) {
		t.Errorf("missing picker select: %+v", *events)
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("click Close: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.ID == "p" && ev.Act == "close" }) {
		t.Errorf("missing picker action: %+v", *events)
	}
	if err := tt.Click("All"); err != nil {
		t.Fatalf("click scope: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "action" && ev.ID == "p" && ev.Act == "scope" && ev.Value == "all"
	}) {
		t.Errorf("missing picker scope action: %+v", *events)
	}
}

func TestPrefsControls(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("pr", "prefs", map[string]any{
		"title": "Settings", "page": "general",
		"pages": []any{map[string]any{"id": "general", "label": "General"}},
		"sections": []any{map[string]any{"id": "s", "rows": []any{
			map[string]any{"id": "theme", "label": "Theme", "control": map[string]any{"k": "switch", "on": true}},
			map[string]any{"id": "mode", "label": "Mode", "control": map[string]any{
				"k": "choice", "value": "light", "options": []any{
					map[string]any{"value": "light", "label": "Light"},
					map[string]any{"value": "dark", "label": "Dark"},
				},
			}},
			map[string]any{"id": "name", "label": "Name", "control": map[string]any{"k": "text", "value": "Ada"}},
		}}},
	}))
	tt := renderTester(t, doc, opts, 700, 500)
	if err := tt.Click("Dark"); err != nil {
		t.Fatalf("click Dark: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "change" && ev.ID == "pr" && ev.Item == "mode" && ev.Value == "dark"
	}) {
		t.Errorf("missing choice change: %+v", *events)
	}
	if err := tt.Click("Theme"); err != nil {
		t.Fatalf("click Theme switch: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		v, ok := ev.Value.(bool)
		return ev.Ev == "change" && ev.ID == "pr" && ev.Item == "theme" && ok && v == false
	}) {
		t.Errorf("missing switch change: %+v", *events)
	}
	if err := tt.Focus("Name"); err != nil {
		t.Fatalf("focus name: %v", err)
	}
	tt.Type("!")
	if !hasEvent(*events, func(ev Event) bool {
		s, _ := ev.Value.(string)
		return ev.Ev == "change" && ev.ID == "pr" && ev.Item == "name" && strings.HasSuffix(s, "!")
	}) {
		t.Errorf("missing text change: %+v", *events)
	}
}

func TestMenuAction(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("m", "menu", map[string]any{"text": "More", "items": []any{
		map[string]any{"id": "del", "label": "Delete", "checked": true},
		map[string]any{"id": "copy", "label": "Copy"},
	}}))
	tt := renderTester(t, doc, opts, 500, 400)
	if err := tt.Click("More"); err != nil {
		t.Fatalf("click trigger: %v", err)
	}
	if !tt.HasText("Delete") {
		t.Fatalf("menu popup not showing: %v", tt.Texts())
	}
	if err := tt.Click("Delete"); err != nil {
		t.Fatalf("click item: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "action" && ev.ID == "m" && ev.Act == "del" && ev.Checked != nil && !*ev.Checked
	}) {
		t.Errorf("missing menu action checked false: %+v", *events)
	}
}

func TestImageAnnotatorAndWebCard(t *testing.T) {
	pngBytes := tinyPNG(t)
	opts, _ := collectEvents()
	var annotated, openedWeb *Node
	opts.Blobs = map[string]Blob{"img-1": {Mime: "image/png", Bytes: pngBytes}}
	opts.Features = []string{"annotate"}
	opts.OpenAnnotator = func(n *Node) { annotated = n }
	opts.OpenWeb = func(n *Node) { openedWeb = n }
	doc := tdoc(tnode("root", "col", nil,
		tnode("img", "image", map[string]any{"blob": "img-1", "alt": "Screenshot"}),
		tnode("web", "web", map[string]any{"title": "Docs", "url": "https://example.com/a"}),
		tnode("missing", "image", map[string]any{"blob": "absent", "alt": "Gone"}),
	))
	tt := renderTester(t, doc, opts, 600, 400)
	if !tt.HasText("Gone") {
		t.Errorf("missing fallback alt: %v", tt.Texts())
	}
	if err := tt.Click("Annotate"); err != nil {
		t.Fatalf("click annotate: %v", err)
	}
	if annotated == nil || annotated.ID != "img" {
		t.Errorf("annotate hook = %v", annotated)
	}
	if err := tt.Click("Open Docs"); err != nil {
		t.Fatalf("click web open: %v", err)
	}
	if openedWeb == nil || openedWeb.ID != "web" {
		t.Errorf("web hook = %v", openedWeb)
	}
}

func TestReactiveRendererRebuilds(t *testing.T) {
	opts, events := collectEvents()
	first := tdoc(tnode("root", "col", nil, tnode("btn", "button", map[string]any{"text": "First", "actions": map[string]any{"click": "one"}})))
	second := tdoc(tnode("root", "col", nil, tnode("txt", "text", map[string]any{"text": "Second"})))
	r := NewRenderer(first, opts)
	tt := ui.NewTester(func() { r.Mount() }, 400, 300)
	if !tt.HasText("First") {
		t.Fatalf("initial render missing First: %v", tt.Texts())
	}
	if err := tt.Click("First"); err != nil {
		t.Fatalf("click First: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.ID == "btn" && ev.Act == "one" }) {
		t.Errorf("missing action: %+v", *events)
	}
	r.SetDocument(second)
	tt.Frame()
	if !tt.HasText("Second") {
		t.Errorf("reactive render missing Second: %v", tt.Texts())
	}
	if tt.HasText("First") {
		t.Errorf("reactive render kept First: %v", tt.Texts())
	}
}

func TestConversationToolGrouping(t *testing.T) {
	opts, _ := collectEvents()
	opts.Conversation = true
	doc := tdoc(tnode("main", "col", nil,
		tnode("t1", "tool", map[string]any{"title": "Bash", "name": "bash", "status": "done"}),
		tnode("t2", "tool", map[string]any{"title": "Read", "name": "read", "status": "done"}),
	))
	tt := renderTester(t, doc, opts, 500, 400)
	if !tt.HasText("2 tool calls") {
		t.Errorf("missing grouped tool label: %v", tt.Texts())
	}
	if tt.HasText("Bash") {
		t.Errorf("grouped tools should start collapsed: %v", tt.Texts())
	}
	if err := tt.Click("2 tool calls"); err != nil {
		t.Fatalf("expand group: %v", err)
	}
	if !tt.HasText("Bash") || !tt.HasText("Read") {
		t.Errorf("tools not shown after expand: %v", tt.Texts())
	}
}

func TestEditorChangeEmitsEvents(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("ed", "editor", map[string]any{"text": "abc", "cursor": 3, "aria": "Prompt"}))
	tt := renderTester(t, doc, opts, 500, 300)
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("focus editor: %v", err)
	}
	active, noIME := tt.TextInputActive()
	t.Logf("focused=%v textInputActive=%v noIME=%v texts=%v", tt.Focused("Prompt"), active, noIME, tt.Texts())
	tt.Type("!")
	t.Logf("after type events=%+v", *events)
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "change" && ev.ID == "ed" && ev.Text == "abc!"
	}) {
		t.Errorf("missing editor change event: %+v", *events)
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "edit" && ev.ID == "ed" && ev.Text == "!" && ev.Cursor != nil && *ev.Cursor == 4
	}) {
		t.Errorf("missing editor edit event: %+v", *events)
	}
}

// disclosureDoc builds one tool, card and section whose `collapsed` prop is
// either present or absent, for the controlled/uncontrolled disclosure tests.
func disclosureDoc(collapsed bool, withProp bool) *Document {
	props := func(head string) map[string]any {
		p := map[string]any{"head": head, "collapsible": true}
		if withProp {
			p["collapsed"] = collapsed
		}
		return p
	}
	toolProps := map[string]any{"title": "Tool head", "name": "tool", "status": "done", "collapsible": true}
	if withProp {
		toolProps["collapsed"] = collapsed
	}
	return tdoc(tnode("root", "col", nil,
		tnode("tool", "tool", toolProps,
			tnode("tool-body", "text", map[string]any{"text": "tool body line"})),
		tnode("card", "card", props("Card head"),
			tnode("card-body", "text", map[string]any{"text": "card body line"})),
		tnode("section", "section", props("Section head"),
			tnode("section-body", "text", map[string]any{"text": "section body line"})),
	))
}

// TestCollapsedPropIsControlled pins the disclosure contract: when the wire
// carries `collapsed`, the prop wins over any local state, so Ctrl+O,
// default-expanded writers and whole-turn folding take effect after the
// first paint. Clicking still reports the new collapsed state to the guest.
func TestCollapsedPropIsControlled(t *testing.T) {
	opts, events := collectEvents()
	r := NewRenderer(disclosureDoc(true, true), opts)
	tt := ui.NewTester(func() { r.Mount() }, 640, 520)
	defer tt.Close()

	for _, body := range []string{"tool body line", "card body line", "section body line"} {
		if tt.HasText(body) {
			t.Fatalf("%q visible while collapsed=true: %v", body, tt.Texts())
		}
	}
	r.SetDocument(disclosureDoc(false, true))
	tt.Frame()
	for _, body := range []string{"tool body line", "card body line", "section body line"} {
		if !tt.HasText(body) {
			t.Fatalf("%q hidden after collapsed=false: %v", body, tt.Texts())
		}
	}
	// Folding again through the document hides the bodies once more.
	r.SetDocument(disclosureDoc(true, true))
	tt.Frame()
	if tt.HasText("card body line") {
		t.Fatalf("card body stayed visible after the prop folded again: %v", tt.Texts())
	}
	// A controlled header click asks the guest to fold; local state must not
	// pretend the document changed.
	r.SetDocument(disclosureDoc(false, true))
	tt.Frame()
	if err := tt.Click("Card head"); err != nil {
		t.Fatalf("click controlled card head: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool {
		ev2 := ev
		return ev2.Ev == "toggle" && ev2.ID == "card" && ev2.Fields["collapsed"] == true
	}) {
		t.Fatalf("controlled toggle event = %+v", *events)
	}
}

// TestCollapsibleWithoutPropKeepsLocalToggle covers the uncontrolled form:
// without `collapsed` the renderer owns the state and toggles repaint in place.
func TestCollapsibleWithoutPropKeepsLocalToggle(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("card", "card", map[string]any{"head": "Local head", "collapsible": true},
		tnode("body", "text", map[string]any{"text": "local body"})))
	tt := renderTester(t, doc, opts, 480, 320)
	defer tt.Close()
	if !tt.HasText("local body") {
		t.Fatalf("local card starts open: %v", tt.Texts())
	}
	if err := tt.Click("Local head"); err != nil {
		t.Fatalf("click local head: %v", err)
	}
	if tt.HasText("local body") {
		t.Fatalf("local card did not fold in place: %v", tt.Texts())
	}
	if !hasEvent(*events, func(ev Event) bool {
		return ev.Ev == "toggle" && ev.ID == "card" && ev.Fields["collapsed"] == true
	}) {
		t.Fatalf("local toggle event = %+v", *events)
	}
}

// TestFoldedComposerHidesChrome covers `col.folded`: a folded composer keeps
// its compact line row (and therefore the editor) while the context, chips
// and status bar stay out, and unfolds when the prop clears.
func TestFoldedComposerHidesChrome(t *testing.T) {
	opts, _ := collectEvents()
	doc := func(folded bool) *Document {
		return tdoc(tnode("composer", "col", map[string]any{
			"role": "zeta.editor", "folded": folded,
		},
			tnode("context", "text", map[string]any{"text": "context slot"}),
			tnode("chips", "text", map[string]any{"text": "chips slot"}),
			tnode("line", "row", map[string]any{"role": "zeta.composer.line"},
				tnode("editor", "editor", map[string]any{"text": "draft", "cursor": 5, "aria": "Prompt"})),
			tnode("bar", "row", map[string]any{"role": "zeta.composer.bar"},
				tnode("bar-text", "text", map[string]any{"text": "bar slot"})),
			tnode("info", "text", map[string]any{"text": "info slot"}),
		))
	}
	r := NewRenderer(doc(true), opts)
	tt := ui.NewTester(func() { r.Mount() }, 560, 320)
	defer tt.Close()
	for _, hidden := range []string{"context slot", "chips slot", "bar slot", "info slot"} {
		if tt.HasText(hidden) {
			t.Fatalf("folded composer kept %q: %v", hidden, tt.Texts())
		}
	}
	if err := tt.Focus("Prompt"); err != nil {
		t.Fatalf("folded composer lost its editor: %v", err)
	}
	r.SetDocument(doc(false))
	tt.Frame()
	for _, shown := range []string{"context slot", "chips slot", "bar slot", "info slot"} {
		if !tt.HasText(shown) {
			t.Fatalf("unfolded composer missing %q: %v", shown, tt.Texts())
		}
	}
}

// pixelsDifferIn reports whether the two frames differ inside r.
func pixelsDifferIn(a, b *image.RGBA, r ui.Rect) bool {
	x0, y0 := int(r.X), int(r.Y)
	x1, y1 := int(r.X+r.W), int(r.Y+r.H)
	bounds := a.Bounds()
	x0 = max(x0, bounds.Min.X)
	y0 = max(y0, bounds.Min.Y)
	x1 = min(x1, bounds.Max.X)
	y1 = min(y1, bounds.Max.Y)
	for y := y0; y < y1; y++ {
		for x := x0; x < x1; x++ {
			if a.RGBAAt(x, y) != b.RGBAAt(x, y) {
				return true
			}
		}
	}
	return false
}

// TestCollapsibleHeadersReactToHover pins the hover reaction of folded
// tool/card/section headers, which previously only the tool-group header had.
func TestCollapsibleHeadersReactToHover(t *testing.T) {
	doc := disclosureDoc(true, true)
	tt := renderTester(t, doc, RenderOptions{}, 640, 520)
	defer tt.Close()
	for _, label := range []string{"Card head", "Section head", "Tool head"} {
		tt.MoveTo(ui.Point{X: 1, Y: 1})
		before := tt.Image()
		rect, ok := tt.Find(label)
		if !ok {
			t.Fatalf("header %q not found: %v", label, tt.Texts())
		}
		if err := tt.Hover(label); err != nil {
			t.Fatalf("hover %q: %v", label, err)
		}
		after := tt.Image()
		if !pixelsDifferIn(before, after, rect) {
			t.Fatalf("header %q did not react to hover", label)
		}
	}
}

// TestTurnActionIconsResolve covers the retry/rewind/fork icon names the
// restored turn footer sends: they must draw a glyph, never their literal
// name.
func TestTurnActionIconsResolve(t *testing.T) {
	for _, name := range []string{"retry", "rewind", "fork", "branch"} {
		if widgets.NamedIcon(name) == nil {
			t.Fatalf("NamedIcon(%q) is nil", name)
		}
	}
	doc := tdoc(tnode("row", "row", nil,
		tnode("retry", "icon", map[string]any{"name": "retry", "aria": "Retry"}),
		tnode("rewind", "icon", map[string]any{"name": "rewind", "aria": "Rewind"}),
		tnode("branch", "icon", map[string]any{"name": "branch", "aria": "Fork"}),
	))
	tt := renderTester(t, doc, RenderOptions{}, 360, 120)
	defer tt.Close()
	for _, literal := range []string{"retry", "rewind", "branch"} {
		if tt.HasText(literal) {
			t.Fatalf("icon name %q drawn as text: %v", literal, tt.Texts())
		}
	}
}

// TestColCloseAction covers closeAction on a col root (Ask, Approval and
// html-form subpages): a visible top-right close sends the addressed action.
func TestColCloseAction(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("ask", "col", map[string]any{
		"role": "zeta.ask.card", "closeAction": "cancel", "gap": "md",
	}, tnode("body", "text", map[string]any{"text": "question body"})))
	tt := renderTester(t, doc, opts, 520, 360)
	defer tt.Close()
	if !tt.HasText("question body") {
		t.Fatalf("ask body missing: %v", tt.Texts())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("click col close: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.ID == "ask" && ev.Act == "cancel" }) {
		t.Fatalf("missing col close action: %+v", *events)
	}
}

// waitForPixel waits for fn to hold while pumping frames (markdown images
// load on a goroutine and post their result to the view context).
func waitForPixel(t *testing.T, tt *ui.Tester, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		tt.Frame()
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s: %v", what, tt.Texts())
}

// imageHasColor reports whether img shows a pixel close to c.
func imageHasColor(img *image.RGBA, c color.RGBA) bool {
	b := img.Bounds()
	for y := b.Min.Y; y < b.Max.Y; y++ {
		for x := b.Min.X; x < b.Max.X; x++ {
			p := img.RGBAAt(x, y)
			if absDiff(p.R, c.R) < 12 && absDiff(p.G, c.G) < 12 && absDiff(p.B, c.B) < 12 {
				return true
			}
		}
	}
	return false
}

func absDiff(a, b uint8) int {
	if a > b {
		return int(a - b)
	}
	return int(b - a)
}

// TestMarkdownImagesLoad covers the missing `LoadImage`: a relative markdown
// image resolves against the base directory and replaces its alt text, while
// a missing file keeps the alt fallback visible.
func TestMarkdownImagesLoad(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "pic.png"), tinyPNG(t), 0o600); err != nil {
		t.Fatalf("write image: %v", err)
	}
	doc := tdoc(tnode("md", "md", map[string]any{"text": "![shot](pic.png)\n\n![gone](missing.png)"}))
	tt := renderTester(t, doc, RenderOptions{BaseDir: dir}, 420, 300)
	defer tt.Close()
	blue := color.RGBA{R: 40, G: 120, B: 220, A: 255}
	waitForPixel(t, tt, "loaded markdown image", func() bool { return imageHasColor(tt.Image(), blue) })
	if !tt.HasText("gone") {
		t.Fatalf("missing markdown image lost its alt fallback: %v", tt.Texts())
	}
	if _, ok := tt.Find("shot"); !ok {
		t.Fatalf("loaded markdown image has no accessible label: %v", tt.Texts())
	}
}

// TestElImagesAndFigures covers the el allowlist extension: figure and
// figcaption keep their content, an img draws its file, and a missing src
// keeps the alt text visible.
func TestElImagesAndFigures(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "diagram.png"), tinyPNG(t), 0o600); err != nil {
		t.Fatalf("write image: %v", err)
	}
	doc := tdoc(tnode("root", "col", nil,
		tnode("fig", "el", map[string]any{"tag": "figure"},
			tnode("pic", "el", map[string]any{"tag": "img", "attrs": map[string]any{"src": "diagram.png", "alt": "diagram"}}),
			tnode("cap", "el", map[string]any{"tag": "figcaption", "text": "Figure 1 · diagram"}),
		),
		tnode("missing", "el", map[string]any{"tag": "img", "attrs": map[string]any{"src": "nope.png", "alt": "missing diagram"}}),
	))
	tt := renderTester(t, doc, RenderOptions{BaseDir: dir}, 460, 360)
	defer tt.Close()
	if !tt.HasText("Figure 1 · diagram") {
		t.Fatalf("figcaption dropped: %v", tt.Texts())
	}
	if _, ok := tt.Find("diagram"); !ok {
		t.Fatalf("el img has no accessible label: %v", tt.Texts())
	}
	if !tt.HasText("missing diagram") {
		t.Fatalf("unloadable el img lost its alt fallback: %v", tt.Texts())
	}
}

func TestModalOverlayCloseAction(t *testing.T) {
	opts, events := collectEvents()
	doc := tdoc(tnode("ov", "overlay", map[string]any{
		"modal": true, "head": "Confirm", "closeAction": "cancel",
	}, tnode("body", "text", map[string]any{"text": "overlay body"})))
	tt := renderTester(t, doc, opts, 500, 400)
	if !tt.HasText("overlay body") {
		t.Fatalf("modal body missing: %v", tt.Texts())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("click close: %v", err)
	}
	if !hasEvent(*events, func(ev Event) bool { return ev.Ev == "action" && ev.ID == "ov" && ev.Act == "cancel" }) {
		t.Errorf("missing close action: %+v", *events)
	}
}
