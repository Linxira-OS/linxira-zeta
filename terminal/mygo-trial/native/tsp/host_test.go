// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"encoding/base64"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"
)

type fakeTimer struct {
	delay   time.Duration
	fn      func()
	stopped bool
}

func (f *fakeTimer) AfterFunc(d time.Duration, fn func()) func() {
	f.delay = d
	f.fn = fn
	return func() { f.stopped = true }
}

func (f *fakeTimer) Fire() {
	if f.fn != nil {
		fn := f.fn
		f.fn = nil
		fn()
	}
}

func guest(verb string, body any) string {
	encoded, err := json.Marshal(body)
	if err != nil {
		panic(err)
	}
	return esc + "_tsp;" + verb + ";" + string(encoded) + esc + `\`
}

func guestParams(verb string, params map[string]string, body string) string {
	var head strings.Builder
	head.WriteString(esc + "_tsp;" + verb + ";")
	for key, value := range params {
		head.WriteString(key + "=" + value + ";")
	}
	head.WriteString(body + esc + `\`)
	return head.String()
}

func testHost(t *testing.T, mutate func(*HostOptions)) (*Host, *[]string, *fakeTimer) {
	t.Helper()
	sent := &[]string{}
	timer := &fakeTimer{}
	options := HostOptions{
		Send:              func(data string) { *sent = append(*sent, data) },
		Cols:              func() int { return 100 },
		Dark:              true,
		ReduceMotion:      false,
		ActivationTimeout: DefaultActivationTimeout,
		AfterFunc:         timer.AfterFunc,
	}
	if mutate != nil {
		mutate(&options)
	}
	host := NewHost(options)
	t.Cleanup(host.Dispose)
	return host, sent, timer
}

func hello(host *Host) {
	host.Accept([]byte(guest("q", map[string]any{"q": "hello", "v": []int{1}, "app": "zetacode"})))
}

func decodeRaw(sent []string) []RawTspMessage {
	parser := &TspStreamParser{}
	reader := &TspChunkReader{}
	out := make([]RawTspMessage, 0)
	for _, chunk := range sent {
		parsed := parser.Accept([]byte(chunk))
		for _, message := range parsed.Messages {
			if whole := reader.Feed(message); whole != nil {
				out = append(out, *whole)
			}
		}
	}
	return out
}

func decodeSent(t *testing.T, sent []string) []RawTspMessage {
	t.Helper()
	return decodeRaw(sent)
}

func toJSONValue(value any) any {
	encoded, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	var out any
	if err := json.Unmarshal(encoded, &out); err != nil {
		panic(err)
	}
	return out
}

func bodyMap(t *testing.T, message RawTspMessage) map[string]any {
	t.Helper()
	var out map[string]any
	if err := json.Unmarshal([]byte(message.Body), &out); err != nil {
		t.Fatalf("body %q: %v", message.Body, err)
	}
	return out
}

func sentObjects(t *testing.T, sent []string) []map[string]any {
	t.Helper()
	messages := decodeSent(t, sent)
	out := make([]map[string]any, 0, len(messages))
	for _, message := range messages {
		out = append(out, bodyMap(t, message))
	}
	return out
}

func objectMatches(got map[string]any, want map[string]any) bool {
	for key, value := range want {
		gotValue, present := got[key]
		if !present || !reflect.DeepEqual(gotValue, toJSONValue(value)) {
			return false
		}
	}
	return true
}

func containsObject(objects []map[string]any, want map[string]any) bool {
	for _, object := range objects {
		if objectMatches(object, want) {
			return true
		}
	}
	return false
}

func TestHelloAdvertisesCapabilities(t *testing.T) {
	host, sent, _ := testHost(t, func(options *HostOptions) {
		options.Features = []string{"adopt", "", "scroll"}
	})
	hello(host)
	if len(*sent) != 1 {
		t.Fatalf("sent = %d", len(*sent))
	}
	if !strings.HasPrefix((*sent)[0], esc+"_tsp;r;") {
		t.Fatalf("reply = %q", (*sent)[0])
	}
	reply := bodyMap(t, decodeSent(t, *sent)[0])
	if !objectMatches(reply, map[string]any{
		"r":            "hello",
		"v":            sdk.ProtocolVersion,
		"term":         "zeta",
		"features":     []string{"adopt", "scroll"},
		"cell":         map[string]any{"w": 8, "h": 16},
		"hour12":       false,
		"apc":          sdk.DefaultAPC,
		"credits":      sdk.DefaultCredits,
		"cols":         100,
		"dark":         true,
		"reduceMotion": false,
		"kinds":        sdk.Kinds,
	}) {
		t.Fatalf("unexpected hello: %#v", reply)
	}
	ver, _ := reply["ver"].(string)
	if !strings.HasPrefix(ver, "1.5.") {
		t.Fatalf("ver = %q", ver)
	}
	snapshot := host.Snapshot()
	if !snapshot.HelloSeen || snapshot.Active || len(snapshot.Surfaces) != 0 {
		t.Fatalf("snapshot = %#v", snapshot)
	}
}

func TestHelloFramingOSCAndConPTY(t *testing.T) {
	host, sent, _ := testHost(t, func(options *HostOptions) { options.ReplyFraming = FramingOSC })
	hello(host)
	host.Resize(120)
	if len(*sent) != 2 {
		t.Fatalf("sent = %d", len(*sent))
	}
	for _, message := range *sent {
		if !strings.HasPrefix(message, esc+"]877;tsp;") || !strings.HasSuffix(message, esc+`\`) {
			t.Fatalf("osc message = %q", message)
		}
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"r": "hello", "v": 1, "term": "zeta"}) {
		t.Fatalf("missing hello: %#v", sentObjects(t, *sent))
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"ev": "resize", "cols": 120}) {
		t.Fatalf("missing resize: %#v", sentObjects(t, *sent))
	}

	conptyHost, conptySent, _ := testHost(t, func(options *HostOptions) { options.ReplyFraming = FramingConPTY })
	hello(conptyHost)
	if len(*conptySent) != 1 {
		t.Fatalf("conpty sent = %d", len(*conptySent))
	}
	message := (*conptySent)[0]
	if !strings.HasPrefix(message, ConPTYEscape+"]877;tsp;r;") || !strings.HasSuffix(message, ConPTYEscape+`\`) {
		t.Fatalf("conpty message = %q", message)
	}
	decoded := decodeRaw([]string{strings.ReplaceAll(message, ConPTYEscape, esc)})
	if len(decoded) != 1 || !objectMatches(bodyMap(t, decoded[0]), map[string]any{"r": "hello", "term": "zeta"}) {
		t.Fatalf("decoded conpty hello = %#v", decoded)
	}
}

func TestHelloSplitAtEveryByteAndChunked(t *testing.T) {
	encoded := guest("q", map[string]any{"q": "hello", "v": []int{1}, "app": "zetacode"})
	for split := 0; split <= len(encoded); split++ {
		sent := &[]string{}
		host := NewHost(HostOptions{
			Send:              func(data string) { *sent = append(*sent, data) },
			Cols:              func() int { return 100 },
			ActivationTimeout: DefaultActivationTimeout,
			AfterFunc:         (&fakeTimer{}).AfterFunc,
		})
		host.Accept([]byte(encoded[:split]))
		host.Accept([]byte(encoded[split:]))
		replies := decodeRaw(*sent)
		if len(replies) != 1 || !objectMatches(bodyMap(t, replies[0]), map[string]any{"r": "hello", "v": 1, "term": "zeta"}) {
			t.Fatalf("split %d: replies=%#v", split, replies)
		}
		host.Dispose()
	}

	query := `{"q":"hello","v":[1],"app":"zetacode"}`
	split := len(query) / 2
	firstChunk := esc + "_tsp;q;c=1;m=1;" + query[:split] + esc + `\`
	secondChunk := esc + "_tsp;q;c=1;" + query[split:] + esc + `\`
	host, sent, _ := testHost(t, nil)
	host.Accept([]byte(firstChunk))
	if len(*sent) != 0 {
		t.Fatalf("chunked hello replied early: %d", len(*sent))
	}
	host.Accept([]byte(secondChunk))
	replies := decodeSent(t, *sent)
	if len(replies) != 1 || !objectMatches(bodyMap(t, replies[0]), map[string]any{"r": "hello", "v": 1, "term": "zeta"}) {
		t.Fatalf("chunked hello replies = %#v", replies)
	}
}

func TestHelloAndFrameFromOneWrite(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	host.Accept([]byte(
		guest("q", map[string]any{"q": "hello", "v": []int{1}, "app": "zetacode"}) +
			guest("o", map[string]any{"id": "main", "mode": "screen"}) +
			guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{
				[]any{"add", "n1", "main", nil, map[string]any{"id": "n1", "k": "text", "p": map[string]any{"text": "hi"}}},
			}}),
	))
	messages := decodeSent(t, *sent)
	if len(messages) == 0 || messages[0].Verb != "r" {
		t.Fatalf("messages = %#v", messages)
	}
	objects := sentObjects(t, *sent)
	if !containsObject(objects, map[string]any{"ev": "ack", "sf": "main", "s": 1}) {
		t.Fatalf("missing ack: %#v", objects)
	}
	snapshot := host.Snapshot()
	if !snapshot.Active || snapshot.ActiveSurfaceID != "main" || len(snapshot.Surfaces) != 1 {
		t.Fatalf("snapshot = %#v", snapshot)
	}
	document := snapshot.Surfaces[0].Document
	if document.Roots[0].ID != "main" || document.Nodes["n1"] == nil || document.Nodes["n1"].Props["text"] != "hi" {
		t.Fatalf("document = %#v", document)
	}
}

func TestApplyOpsAndImmutableSnapshots(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "screen", "title": "Zeta"})))
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{
		[]any{"add", "n1", "main", nil, map[string]any{"id": "n1", "k": "text", "p": map[string]any{"text": "one"}}},
		[]any{"add", "n2", "main", nil, map[string]any{"id": "n2", "k": "card", "p": map[string]any{"title": "two"}}},
		[]any{"move", "n2", "main", "n1"},
		[]any{"set", "n1", map[string]any{"text": "hello", "tone": "accent"}},
		[]any{"settle", "n1"},
		[]any{"reveal", "n1", "end"},
		[]any{"scroll", "n1", "page-down"},
		[]any{"focus", "n2"},
	}})))
	old := host.Snapshot()
	if !old.Active || old.ActiveSurfaceID != "main" || len(old.Surfaces) != 1 {
		t.Fatalf("snapshot = %#v", old)
	}
	surface := old.Surfaces[0]
	if surface.Mode != SurfaceScreen || surface.Title != "Zeta" || surface.Seq != 1 || surface.FocusedID != "n2" {
		t.Fatalf("surface = %#v", surface)
	}
	root := surface.Document.Nodes["main"]
	if root == nil || !reflect.DeepEqual(root.Children[0].ID, "n2") || root.Children[1].ID != "n1" {
		t.Fatalf("root children = %#v", root)
	}
	node1 := surface.Document.Nodes["n1"]
	if node1 == nil || node1.Props["text"] != "hello" || node1.Props["tone"] != "accent" || node1.Reveal != "end" || node1.Scroll != "page-down" {
		t.Fatalf("n1 = %#v", node1)
	}
	// The root is the surface root and the document index includes every reachable node.
	if len(surface.Document.Roots) != 1 || surface.Document.Roots[0].ID != "main" || len(surface.Document.Nodes) != 3 {
		t.Fatalf("document = %#v", surface.Document)
	}

	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 2, "ops": []any{[]any{"del", "n1"}}})))
	current := host.Snapshot().Surfaces[0]
	if current.Document.Nodes["n1"] != nil {
		t.Fatal("n1 still present")
	}
	if ids := current.Document.Nodes["main"].Children; len(ids) != 1 || ids[0].ID != "n2" {
		t.Fatalf("current children = %#v", ids)
	}
	// The snapshot handed out before the delete still owns its own document.
	if old.Surfaces[0].Document.Nodes["n1"] == nil || old.Surfaces[0].Document.Nodes["n1"].Reveal != "end" {
		t.Fatalf("old snapshot mutated: %#v", old.Surfaces[0].Document.Nodes["n1"])
	}
}

func TestTextSpliceAndFocusOps(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{
		[]any{"add", "n", "main", nil, map[string]any{"id": "n", "k": "text", "p": map[string]any{"text": "hello"}}},
		[]any{"text", "n", "append", " world"},
		[]any{"text", "n", "replace", "a🧲b"},
		[]any{"splice", "n", 1, 2, ""},
		[]any{"splice", "n", 2, 0, "!"},
		[]any{"focus", "n"},
	}})))
	if text := host.Snapshot().Surfaces[0].Document.Nodes["n"].Props["text"]; text != "ab!" {
		t.Fatalf("text = %#v", text)
	}
	if host.Snapshot().Surfaces[0].FocusedID != "n" {
		t.Fatal("focus not set")
	}
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 2, "ops": []any{
		[]any{"focus", nil},
		[]any{"focus", "missing"},
		[]any{"focus"},
		[]any{"suspend"},
	}})))
	if host.Snapshot().Surfaces[0].FocusedID != "" || !host.Snapshot().Surfaces[0].Suspended {
		t.Fatalf("surface = %#v", host.Snapshot().Surfaces[0])
	}
	objects := sentObjects(t, *sent)
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 2, "op": 1, "msg": "invalid focus"}) != 1 {
		t.Fatalf("missing invalid focus error: %#v", objects)
	}
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 2, "op": 2, "msg": "invalid focus"}) != 1 {
		t.Fatalf("missing missing-focus error: %#v", objects)
	}
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 3, "ops": []any{[]any{"resume"}}})))
	if host.Snapshot().Surfaces[0].Suspended {
		t.Fatal("resume did not clear suspended")
	}
}

func countObjects(objects []map[string]any, want map[string]any) int {
	count := 0
	for _, object := range objects {
		if objectMatches(object, want) {
			count++
		}
	}
	return count
}

func TestFlowSurface(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "flow", "mode": "flow", "listen": false})))
	surface := host.Snapshot().Surfaces[0]
	if surface.Mode != SurfaceFlow || surface.Listen {
		t.Fatalf("surface = %#v", surface)
	}
}

func TestActivateSurfaceTabStrip(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "first", "mode": "inline"})))
	host.Accept([]byte(guest("o", map[string]any{"id": "second", "mode": "screen", "title": "Second"})))
	host.Accept([]byte(guest("o", map[string]any{"id": "third", "mode": "screen", "title": "Third"})))
	if host.Snapshot().ActiveSurfaceID != "third" {
		t.Fatal("third not active")
	}
	host.ActivateSurface("second")
	if host.Snapshot().ActiveSurfaceID != "second" {
		t.Fatal("second not activated")
	}
	host.ActivateSurface("first")
	if host.Snapshot().ActiveSurfaceID != "second" {
		t.Fatal("inline covered the screen surface")
	}
}

func TestCloseSurfaceChromeAndGone(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "first", "mode": "inline", "closable": true})))
	host.Accept([]byte(guest("o", map[string]any{"id": "second", "mode": "screen", "closable": true})))
	host.CloseSurface("second")
	snapshot := host.Snapshot()
	if len(snapshot.Surfaces) != 1 || snapshot.Surfaces[0].ID != "first" || snapshot.ActiveSurfaceID != "first" {
		t.Fatalf("snapshot = %#v", snapshot)
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"ev": "gone", "sf": "second", "ids": []string{"second"}}) {
		t.Fatalf("missing gone event: %#v", sentObjects(t, *sent))
	}
}

func TestStylesheetsStayOnTheirSurface(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "first", "mode": "inline"})))
	host.Accept([]byte(guest("o", map[string]any{"id": "second", "mode": "screen"})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "first", "name": "theme", "css": ".a{color:red}"})))
	// Omitting sf targets the active surface.
	host.Accept([]byte(guest("s", map[string]any{"name": "theme", "css": ".a{color:blue}"})))
	if got := surfaceByID(host.Snapshot(), "first").Styles["theme"]; got != ".a{color:red}" {
		t.Fatalf("first = %q", got)
	}
	if got := surfaceByID(host.Snapshot(), "second").Styles["theme"]; got != ".a{color:blue}" {
		t.Fatalf("second = %q", got)
	}
}

func TestStylesheetsStoreRemoveAndLimits(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "styled", "mode": "inline"})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "theme", "css": ".x{color:red}"})))
	if got := host.Snapshot().Surfaces[0].Styles["theme"]; got != ".x{color:red}" {
		t.Fatalf("css = %q", got)
	}
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "theme"})))
	if _, present := host.Snapshot().Surfaces[0].Styles["theme"]; present {
		t.Fatal("stylesheet not removed")
	}

	chunk := strings.Repeat("a", 60*1024)
	for index := 0; index < 4; index++ {
		host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "sheet-" + string(rune('0'+index)), "css": chunk})))
	}
	if len(host.Snapshot().Surfaces[0].Styles) != 4 {
		t.Fatal("four sheets should fit")
	}
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "sheet-4", "css": chunk})))
	if _, present := host.Snapshot().Surfaces[0].Styles["sheet-4"]; present || len(host.Snapshot().Surfaces[0].Styles) != 4 {
		t.Fatal("fifth sheet should be dropped")
	}
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "sheet-0"})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "sheet-4", "css": chunk})))
	if _, present := host.Snapshot().Surfaces[0].Styles["sheet-4"]; !present {
		t.Fatal("sheet-4 should fit after removal")
	}
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "huge", "css": strings.Repeat("b", MaxStylesheetBytes+1)})))
	if _, present := host.Snapshot().Surfaces[0].Styles["huge"]; present {
		t.Fatal("oversized sheet should be dropped")
	}

	host.Accept([]byte(guest("o", map[string]any{"id": "unicode", "mode": "inline"})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "unicode", "name": "fits", "css": strings.Repeat("界", 20*1024)})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "unicode", "name": "wide", "css": strings.Repeat("界", 22*1024)})))
	unicodeSurface := surfaceByID(host.Snapshot(), "unicode")
	if _, present := unicodeSurface.Styles["fits"]; !present {
		t.Fatal("unicode sheet within limit should fit")
	}
	if _, present := unicodeSurface.Styles["wide"]; present {
		t.Fatal("unicode wide sheet should be rejected")
	}

	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": "bad name", "css": ".x{}"})))
	host.Accept([]byte(guest("s", map[string]any{"sf": "styled", "name": strings.Repeat("x", 65), "css": ".x{}"})))
	if _, present := host.Snapshot().Surfaces[0].Styles["bad name"]; present {
		t.Fatal("bad name accepted")
	}
}

func surfaceByID(snapshot HostSnapshot, id string) Surface {
	for _, surface := range snapshot.Surfaces {
		if surface.ID == id {
			return surface
		}
	}
	return Surface{}
}

func TestSurfaceRegionsAndDocumentShape(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "term-1", "mode": "inline"})))
	host.Accept([]byte(guest("f", map[string]any{"sf": "term-1", "s": 1, "ops": []any{
		[]any{"add", "main", "term-1", nil, map[string]any{"id": "main", "k": "col"}},
		[]any{"add", "dock", "term-1", nil, map[string]any{"id": "dock", "k": "col"}},
		[]any{"add", "layer", "term-1", nil, map[string]any{"id": "layer", "k": "col"}},
		[]any{"add", "text-1", "main", nil, map[string]any{"id": "text-1", "k": "text", "p": map[string]any{"text": "hi"}}},
	}})))
	surface := host.Snapshot().Surfaces[0]
	if surface.RootID != "term-1" {
		t.Fatalf("rootId = %q", surface.RootID)
	}
	root := surface.Document.Nodes["term-1"]
	if len(root.Children) != 3 || root.Children[0].ID != "main" || root.Children[1].ID != "dock" || root.Children[2].ID != "layer" {
		t.Fatalf("root children = %#v", root.Children)
	}
	main := surface.Document.Nodes["main"]
	if len(main.Children) != 1 || main.Children[0].ID != "text-1" || main.Children[0].Props["text"] != "hi" {
		t.Fatalf("main children = %#v", main.Children)
	}
	if surface.Document.Roots[0] != root {
		t.Fatal("document root mismatch")
	}
}

func TestAckAndBadOps(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 4, "ops": []any{[]any{"bogus"}}})))
	objects := sentObjects(t, *sent)
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 4, "op": 0, "msg": "unknown op bogus"}) != 1 {
		t.Fatalf("missing error: %#v", objects)
	}
	if countObjects(objects, map[string]any{"ev": "ack", "sf": "main", "s": 4}) != 1 {
		t.Fatalf("missing ack: %#v", objects)
	}
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 5, "ops": []any{}})))
	objects = sentObjects(t, *sent)
	if len(objects) != 1 || !reflect.DeepEqual(objects[0], toJSONValue(map[string]any{"ev": "ack", "sf": "main", "s": 5})) {
		t.Fatalf("empty frame events = %#v", objects)
	}
}

func TestFrameAutoAdoptAndMalformedFrames(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{}})))
	snapshot := host.Snapshot()
	if !snapshot.Active || len(snapshot.Surfaces) != 1 || snapshot.Surfaces[0].RootID != "main" {
		t.Fatalf("snapshot = %#v", snapshot)
	}
	if root := snapshot.Surfaces[0].Document.Nodes["main"]; root == nil || root.Kind != "col" {
		t.Fatalf("root = %#v", root)
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"ev": "ack", "sf": "main", "s": 1}) {
		t.Fatal("auto-adopted frame was not acknowledged")
	}

	host2, sent2, _ := testHost(t, nil)
	hello(host2)
	before := len(*sent2)
	host2.Accept([]byte(esc + "_tsp;f;;not-json" + esc + `\`))
	host2.Accept([]byte(guest("f", map[string]any{"sf": "main"})))
	host2.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": "nope"})))
	if len(*sent2) != before || host2.Snapshot().Active {
		t.Fatalf("malformed frames changed state: sent=%d active=%v", len(*sent2), host2.Snapshot().Active)
	}
}

func TestCloseSurfaceAndKeepAdopt(t *testing.T) {
	host, _, _ := testHost(t, nil)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "screen"})))
	if !host.Snapshot().Active {
		t.Fatal("not active after open")
	}
	host.Accept([]byte(guest("x", map[string]any{"id": "main", "keep": false})))
	snapshot := host.Snapshot()
	if snapshot.Active || len(snapshot.Surfaces) != 0 {
		t.Fatalf("snapshot after close = %#v", snapshot)
	}

	host2, _, _ := testHost(t, nil)
	hello(host2)
	host2.Accept([]byte(guest("o", map[string]any{"id": "inline-1", "mode": "inline"})))
	host2.Accept([]byte(guest("o", map[string]any{"id": "screen-1", "mode": "screen"})))
	if host2.Snapshot().ActiveSurfaceID != "screen-1" {
		t.Fatal("screen not active")
	}
	host2.Accept([]byte(guest("f", map[string]any{"sf": "inline-1", "s": 1, "ops": []any{
		[]any{"add", "background-1", "inline-1", nil, map[string]any{"id": "background-1", "k": "text"}},
	}})))
	if host2.Snapshot().ActiveSurfaceID != "screen-1" {
		t.Fatal("background inline frame covered screen")
	}
	if surfaceByID(host2.Snapshot(), "inline-1").Document.Nodes["background-1"] == nil {
		t.Fatal("background frame not applied")
	}
	host2.Accept([]byte(guest("x", map[string]any{"id": "screen-1", "keep": false})))
	snapshot2 := host2.Snapshot()
	if !snapshot2.Active || snapshot2.ActiveSurfaceID != "inline-1" || len(snapshot2.Surfaces) != 1 {
		t.Fatalf("after closing screen = %#v", snapshot2)
	}
	host2.Accept([]byte(guest("x", map[string]any{"id": "inline-1", "keep": true})))
	snapshot2 = host2.Snapshot()
	if snapshot2.Active || snapshot2.ActiveSurfaceID != "" {
		t.Fatalf("keep close left active: %#v", snapshot2)
	}
}

func TestKeepMainAndAdopt(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "term-1", "mode": "inline", "title": "Zeta"})))
	host.Accept([]byte(guest("f", map[string]any{"sf": "term-1", "s": 1, "ops": []any{
		[]any{"add", "main", "term-1", nil, map[string]any{"id": "main", "k": "col"}},
		[]any{"add", "dock", "term-1", nil, map[string]any{"id": "dock", "k": "col"}},
		[]any{"add", "layer", "term-1", nil, map[string]any{"id": "layer", "k": "col"}},
		[]any{"add", "text-1", "main", nil, map[string]any{"id": "text-1", "k": "text", "p": map[string]any{"text": "kept"}}},
		[]any{"focus", "text-1"},
	}})))
	host.Accept([]byte(guest("x", map[string]any{"id": "term-1", "keep": true})))
	snapshot := host.Snapshot()
	if snapshot.Active || snapshot.ActiveSurfaceID != "" {
		t.Fatalf("keep close active: %#v", snapshot)
	}
	kept := snapshot.Surfaces[0]
	if !kept.Kept || kept.FocusedID != "" || kept.Document.Nodes["main"] == nil || kept.Document.Nodes["text-1"] == nil || kept.Document.Nodes["dock"] != nil || kept.Document.Nodes["layer"] != nil {
		t.Fatalf("kept surface = %#v", kept)
	}
	host.Accept([]byte(guest("o", map[string]any{"id": "term-1", "mode": "inline", "adopt": true})))
	snapshot = host.Snapshot()
	if !snapshot.Active || snapshot.ActiveSurfaceID != "term-1" || snapshot.Surfaces[0].Kept || snapshot.Surfaces[0].Title != "Zeta" || snapshot.Surfaces[0].Document.Nodes["text-1"].Props["text"] != "kept" {
		t.Fatalf("adopted surface = %#v", snapshot)
	}
	host.Accept([]byte(guest("f", map[string]any{"sf": "term-1", "s": 2, "ops": []any{
		[]any{"add", "dock", "term-1", nil, map[string]any{"id": "dock", "k": "col"}},
	}})))
	if host.Snapshot().Surfaces[0].Document.Nodes["dock"] == nil {
		t.Fatal("adopted surface could not add dock")
	}
}

func TestResetAndDispose(t *testing.T) {
	host, sent, timer := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{}})))
	if !host.Snapshot().Active {
		t.Fatal("not active")
	}
	host.Reset()
	snapshot := host.Snapshot()
	if snapshot.Active || snapshot.HelloSeen || len(snapshot.Surfaces) != 0 {
		t.Fatalf("after reset = %#v", snapshot)
	}
	timer.Fire()
	if host.Snapshot().Fallback {
		t.Fatal("reset did not cancel fallback timer")
	}
	hello(host)
	*sent = (*sent)[:0]
	host.Dispose()
	snapshot = host.Snapshot()
	if !snapshot.Disposed || snapshot.Active || len(host.Blobs()) != 0 {
		t.Fatalf("after dispose = %#v", snapshot)
	}
	timer.Fire()
	host.SetTheme(false)
	host.Resize(200)
	if len(*sent) != 0 {
		t.Fatalf("disposed host sent %#v", *sent)
	}
	host.Dispose()
}

func TestLimits(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))

	// Frame op limit.
	*sent = (*sent)[:0]
	ops := make([]any, MaxOpsPerFrame+1)
	for index := range ops {
		ops[index] = []any{}
	}
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": ops})))
	objects := sentObjects(t, *sent)
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 1, "msg": "frame op limit"}) != 1 {
		t.Fatalf("missing op limit error: %#v", objects)
	}
	if countObjects(objects, map[string]any{"ev": "ack"}) != 0 {
		t.Fatalf("op limit frame acknowledged: %#v", objects)
	}

	// Oversized subtree is rejected without applying.
	*sent = (*sent)[:0]
	children := make([]any, MaxNodesPerSurface)
	for index := range children {
		children[index] = map[string]any{"id": "n" + itoa(index), "k": "text"}
	}
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 2, "ops": []any{
		[]any{"add", "tree", "main", nil, map[string]any{"id": "tree", "k": "col", "c": children}},
	}})))
	objects = sentObjects(t, *sent)
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 2, "op": 0, "msg": "node limit"}) != 1 {
		t.Fatalf("missing node limit error: %#v", objects)
	}
	if countObjects(objects, map[string]any{"ev": "ack", "sf": "main", "s": 2}) != 1 {
		t.Fatalf("missing ack: %#v", objects)
	}
	document := host.Snapshot().Surfaces[0].Document
	if document.Nodes["tree"] != nil || document.Nodes["n0"] != nil {
		t.Fatal("oversized subtree applied")
	}

	// Duplicate id outside the replaced subtree.
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 3, "ops": []any{
		[]any{"add", "n1", "main", nil, map[string]any{"id": "n1", "k": "text", "p": map[string]any{"text": "one"}}},
	}})))
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 4, "ops": []any{
		[]any{"add", "n2", "main", nil, map[string]any{"id": "n2", "k": "col", "c": []any{map[string]any{"id": "n1", "k": "text"}}}},
	}})))
	objects = sentObjects(t, *sent)
	if countObjects(objects, map[string]any{"ev": "error", "sf": "main", "s": 4, "op": 0}) != 1 {
		t.Fatalf("missing duplicate error: %#v", objects)
	}
	document = host.Snapshot().Surfaces[0].Document
	if document.Nodes["n2"] != nil || document.Nodes["n1"].Props["text"] != "one" {
		t.Fatal("duplicate add changed document")
	}

	// Ninth surface is refused; frame reports surface limit.
	host2, sent2, _ := testHost(t, nil)
	hello(host2)
	for index := 0; index < MaxSurfaces; index++ {
		host2.Accept([]byte(guest("o", map[string]any{"id": "sf-" + itoa(index), "mode": "inline"})))
	}
	host2.Accept([]byte(guest("o", map[string]any{"id": "sf-extra", "mode": "inline"})))
	if len(host2.Snapshot().Surfaces) != MaxSurfaces {
		t.Fatal("expected surface limit")
	}
	*sent2 = (*sent2)[:0]
	host2.Accept([]byte(guest("f", map[string]any{"sf": "sf-extra", "s": 1, "ops": []any{}})))
	objects = sentObjects(t, *sent2)
	if len(objects) != 1 || !objectMatches(objects[0], map[string]any{"ev": "error", "sf": "sf-extra", "msg": "surface limit"}) {
		t.Fatalf("ninth surface frame = %#v", objects)
	}

	// Depth limit and bad ids are rejected.
	host3, sent3, _ := testHost(t, nil)
	hello(host3)
	host3.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	deep := map[string]any{"id": "d0", "k": "col"}
	root := deep
	for index := 1; index <= MaxNodeDepth+1; index++ {
		child := map[string]any{"id": "d" + itoa(index), "k": "col"}
		root["c"] = []any{child}
		root = child
	}
	*sent3 = (*sent3)[:0]
	host3.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{
		[]any{"add", "d0", "main", nil, deep},
	}})))
	objects = sentObjects(t, *sent3)
	if countObjects(objects, map[string]any{"ev": "error", "msg": "malformed add node"}) != 1 {
		t.Fatalf("depth limit error = %#v", objects)
	}
	*sent3 = (*sent3)[:0]
	host3.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 2, "ops": []any{
		[]any{"add", strings.Repeat("i", 1025), "main", nil, map[string]any{"id": strings.Repeat("i", 1025), "k": "text"}},
	}})))
	objects = sentObjects(t, *sent3)
	if countObjects(objects, map[string]any{"ev": "error", "msg": "malformed add"}) != 1 {
		t.Fatalf("long id error = %#v", objects)
	}
}

func itoa(value int) string {
	if value == 0 {
		return "0"
	}
	var digits [20]byte
	index := len(digits)
	for value > 0 {
		index--
		digits[index] = byte('0' + value%10)
		value /= 10
	}
	return string(digits[index:])
}

func TestEventsOnlyWhenChanged(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	*sent = (*sent)[:0]
	host.Resize(120)
	host.Resize(120)
	host.SetTheme(false)
	host.SetTheme(false)
	host.SetReduceMotion(true)
	host.SetReduceMotion(true)
	host.SetVisible(false)
	host.SetVisible(false)
	host.SetFeatures([]string{"alpha", "beta"})
	host.SetFeatures([]string{"alpha", "beta"})
	objects := sentObjects(t, *sent)
	want := []map[string]any{
		{"ev": "resize", "cols": 120},
		{"ev": "theme", "dark": false},
		{"ev": "motion", "reduce": true},
		{"ev": "visible", "visible": false},
		{"ev": "features", "features": []string{"alpha", "beta"}},
	}
	if len(objects) != len(want) {
		t.Fatalf("events = %#v", objects)
	}
	for index := range want {
		if !reflect.DeepEqual(objects[index], toJSONValue(want[index])) {
			t.Fatalf("event %d = %#v want %#v", index, objects[index], want[index])
		}
	}
	// Resize before hello updates the cached width without sending.
	host2, sent2, _ := testHost(t, nil)
	host2.Resize(120)
	if host2.Snapshot().Cols != 120 || len(*sent2) != 0 {
		t.Fatalf("pre-hello resize: cols=%d sent=%d", host2.Snapshot().Cols, len(*sent2))
	}
	hello(host2)
	if !containsObject(sentObjects(t, *sent2), map[string]any{"r": "hello", "cols": 120}) {
		t.Fatal("hello did not report resized cols")
	}
	*sent2 = (*sent2)[:0]
	host2.Resize(100)
	if objects := sentObjects(t, *sent2); len(objects) != 1 || !objectMatches(objects[0], map[string]any{"ev": "resize", "cols": 100}) {
		t.Fatalf("resize after hello = %#v", objects)
	}
}

func TestFallbackAfterHelloTimeout(t *testing.T) {
	host, sent, timer := testHost(t, nil)
	hello(host)
	if timer.delay != DefaultActivationTimeout {
		t.Fatalf("timer delay = %v", timer.delay)
	}
	if host.Snapshot().Fallback {
		t.Fatal("fallback before timeout")
	}
	timer.Fire()
	snapshot := host.Snapshot()
	if !snapshot.Fallback || snapshot.Active {
		t.Fatalf("after timeout = %#v", snapshot)
	}
	if len(decodeSent(t, *sent)) != 1 {
		t.Fatalf("timeout sent extra messages: %#v", *sent)
	}
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	snapshot = host.Snapshot()
	if !snapshot.Active || snapshot.Fallback {
		t.Fatalf("open after fallback = %#v", snapshot)
	}
}

func TestFallbackCancelledByOpen(t *testing.T) {
	host, _, timer := testHost(t, nil)
	host.Accept([]byte(
		guest("q", map[string]any{"q": "hello", "v": []int{1}}) +
			guest("o", map[string]any{"id": "main", "mode": "inline"}),
	))
	if !timer.stopped {
		t.Fatal("open did not stop activation timer")
	}
	timer.Fire()
	if host.Snapshot().Fallback {
		t.Fatal("stale timer fired fallback")
	}
}

func TestPassesANSIToTerminal(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	input := "\x1b[1;31mred\x1b[0m\r\nplain text\n"
	passthrough, dropped := host.Accept([]byte(input))
	if string(passthrough) != input || dropped != 0 || len(*sent) != 0 || host.Snapshot().Active {
		t.Fatalf("passthrough=%q sent=%d active=%v", passthrough, len(*sent), host.Snapshot().Active)
	}
}

func uploadBlob(t *testing.T, host *Host, id string, data []byte, mime string) {
	t.Helper()
	params := map[string]string{"id": id, "mime": mime}
	host.Accept([]byte(guestParams("b", params, base64.StdEncoding.EncodeToString(data))))
}

func TestBlobsStoreQueryChunkAndConPTY(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	blobID := strings.Repeat("a", 64)
	uploadBlob(t, host, blobID, []byte{137, 80, 78, 71}, "image/png")
	stored, present := host.Blobs()[blobID]
	if !present || stored.Mime != "image/png" || !reflect.DeepEqual(stored.Bytes, []byte{137, 80, 78, 71}) {
		t.Fatalf("stored = %#v", stored)
	}
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("q", map[string]any{"q": "blobs", "ids": []any{blobID, "missing", blobID}})))
	objects := sentObjects(t, *sent)
	if len(objects) != 1 || !reflect.DeepEqual(objects[0], toJSONValue(map[string]any{"r": "blobs", "have": []string{blobID}})) {
		t.Fatalf("blobs query = %#v", objects)
	}

	// Chunked blob upload.
	bytes := []byte("chunked-image-bytes")
	body := base64.StdEncoding.EncodeToString(bytes)
	half := len(body) / 2
	host.Accept([]byte(guestParams("b", map[string]string{"id": blobID + "c", "mime": "image/webp", "c": "z", "m": "1"}, body[:half])))
	host.Accept([]byte(guestParams("b", map[string]string{"c": "z"}, body[half:])))
	if got := host.Blobs()[blobID+"c"].Bytes; !reflect.DeepEqual(got, bytes) {
		t.Fatalf("chunked blob = %#v", got)
	}

	// Blob hash id when the producer omits id.
	hashParams := map[string]string{"mime": "image/png"}
	host.Accept([]byte(guestParams("b", hashParams, base64.StdEncoding.EncodeToString([]byte{1, 2, 3}))))
	if got := host.Blobs()[SHA256Hex([]byte{1, 2, 3})].Bytes; !reflect.DeepEqual(got, []byte{1, 2, 3}) {
		t.Fatalf("hashed blob = %#v", got)
	}

	conptyHost, conptySent, _ := testHost(t, func(options *HostOptions) { options.ReplyFraming = FramingConPTY })
	hello(conptyHost)
	uploadBlob(t, conptyHost, blobID, []byte{1, 2, 3}, "image/png")
	*conptySent = (*conptySent)[:0]
	conptyHost.Accept([]byte(guest("q", map[string]any{"q": "blobs", "ids": []any{blobID}})))
	if len(*conptySent) != 1 {
		t.Fatalf("conpty blob sent = %d", len(*conptySent))
	}
	decoded := decodeRaw([]string{strings.ReplaceAll((*conptySent)[0], ConPTYEscape, esc)})
	if len(decoded) != 1 || !objectMatches(bodyMap(t, decoded[0]), map[string]any{"r": "blobs", "have": []string{blobID}}) {
		t.Fatalf("conpty blob reply = %#v", decoded)
	}
}

func TestBlobsLimitsEvictionAndMalformed(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	blobID := strings.Repeat("a", 64)
	host.Accept([]byte(guestParams("b", map[string]string{"id": blobID, "mime": "image/png"}, "not base64!")))
	host.Accept([]byte(guestParams("b", map[string]string{"id": "b2", "mime": "not a mime"}, "AAAA")))
	host.Accept([]byte(guestParams("b", map[string]string{"id": "b3", "mime": "image/png"}, "")))
	oversized := make([]byte, sdk.MaxBlob+1)
	uploadBlob(t, host, "b4", oversized, "image/png")
	if len(host.Blobs()) != 0 {
		t.Fatalf("malformed blobs stored: %d", len(host.Blobs()))
	}

	for index := 0; index <= MaxBlobs; index++ {
		uploadBlob(t, host, "blob-"+itoa(index), []byte{byte(index)}, "image/png")
	}
	blobs := host.Blobs()
	if len(blobs) != MaxBlobs {
		t.Fatalf("blob count = %d", len(blobs))
	}
	if _, present := blobs["blob-0"]; present {
		t.Fatal("oldest blob not evicted")
	}
	if _, present := blobs["blob-"+itoa(MaxBlobs)]; !present {
		t.Fatal("newest blob missing")
	}

	// Duplicate id is ignored (first bytes stay).
	uploadBlob(t, host, "dup", []byte{1}, "image/png")
	uploadBlob(t, host, "dup", []byte{2}, "image/png")
	if got := host.Blobs()["dup"].Bytes; !reflect.DeepEqual(got, []byte{1}) {
		t.Fatalf("duplicate blob overwritten: %#v", got)
	}

	host.Reset()
	if len(host.Blobs()) != 0 {
		t.Fatal("reset did not clear blobs")
	}
	uploadBlob(t, host, "again", []byte{9}, "image/png")
	host.Dispose()
	if len(host.Blobs()) != 0 {
		t.Fatal("dispose did not clear blobs")
	}
}

func TestSendKeyAndSurfaceInput(t *testing.T) {
	host, sent, _ := testHost(t, func(options *HostOptions) {
		options.Features = []string{SurfaceInputFeature}
		options.ReplyFraming = FramingConPTY
	})
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "first"})))
	host.Accept([]byte(guest("o", map[string]any{"id": "second"})))
	*sent = (*sent)[:0]
	host.SendKey("first", "x")
	host.SendKey("second", "\r")
	if !reflect.DeepEqual(*sent, []string{"\r"}) {
		t.Fatalf("legacy sendKey = %#v", *sent)
	}
	host.Accept([]byte(guest("q", map[string]any{"q": "hello", "v": []int{1}, "app": "zetacode", "features": []string{SurfaceInputFeature}})))
	if !host.SupportsSurfaceInput() {
		t.Fatal("surface input not negotiated")
	}
	*sent = (*sent)[:0]
	host.SendKey("first", "\r")
	if len(*sent) != 1 || !strings.Contains((*sent)[0], ConPTYEscape+"]877;tsp;e;") {
		t.Fatalf("addressed key sent = %#v", *sent)
	}
	decoded := decodeRaw([]string{strings.ReplaceAll((*sent)[0], ConPTYEscape, esc)})
	if len(decoded) != 1 || !reflect.DeepEqual(bodyMap(t, decoded[0]), toJSONValue(map[string]any{"ev": "key", "sf": "first", "seq": "\r"})) {
		t.Fatalf("key event = %#v", decoded)
	}
	// A non-listening surface ignores keys.
	host.Accept([]byte(guest("o", map[string]any{"id": "quiet", "mode": "screen", "listen": false})))
	*sent = (*sent)[:0]
	host.SendKey("quiet", "a")
	if len(*sent) != 0 {
		t.Fatalf("non-listening surface got key: %#v", *sent)
	}
}

func TestPageOwnership(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "page", "mode": "screen", "title": "Details", "closable": true})))
	host.Accept([]byte(guest("o", map[string]any{"id": "plain", "mode": "screen", "title": "Plain"})))
	if len(host.Snapshot().Surfaces) != 2 {
		t.Fatal("expected two surfaces")
	}
	if !host.AttachPagePane("page", "block-a") {
		t.Fatal("attach block-a failed")
	}
	if host.AttachPagePane("page", "block-b") {
		t.Fatal("attach block-b should fail")
	}
	if host.Snapshot().Detached["page"] != "block-a" {
		t.Fatal("detached owner wrong")
	}
	host.ReleasePagePane("page", "block-b")
	if host.Snapshot().Detached["page"] != "block-a" {
		t.Fatal("release by wrong owner changed owner")
	}
	host.ReleasePagePane("page", "block-a")
	if _, detached := host.Snapshot().Detached["page"]; detached {
		t.Fatal("page still detached")
	}
	*sent = (*sent)[:0]
	host.CloseSurface("plain")
	if surfaceByID(host.Snapshot(), "plain").ID != "plain" {
		t.Fatal("non-closable surface closed")
	}
	host.CloseSurface("page")
	if surfaceByID(host.Snapshot(), "page").ID == "page" {
		t.Fatal("closable surface not closed")
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"ev": "gone", "sf": "page", "ids": []string{"page"}}) {
		t.Fatalf("missing gone: %#v", sentObjects(t, *sent))
	}
	// A queued frame for the closed page must not resurrect it as inline.
	*sent = (*sent)[:0]
	host.Accept([]byte(guest("f", map[string]any{"sf": "page", "s": 90, "ops": []any{}})))
	if surfaceByID(host.Snapshot(), "page").ID == "page" {
		t.Fatal("closed page resurrected")
	}
	if !containsObject(sentObjects(t, *sent), map[string]any{"ev": "error", "sf": "page", "msg": "unknown surface page"}) {
		t.Fatalf("missing unknown surface error: %#v", sentObjects(t, *sent))
	}
	host.Accept([]byte(guest("o", map[string]any{"id": "page", "mode": "screen", "title": "Details", "closable": true})))
	if !host.AttachPagePane("page", "block-a") {
		t.Fatal("reattach failed")
	}
	host.ActivateSurface("plain")
	if host.Snapshot().ActiveSurfaceID != "page" {
		t.Fatal("split-owned page was switched")
	}
	host.ReleasePagePane("page", "block-a")
}

func TestTransferPagePaneBetweenBlocks(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "page", "mode": "screen", "title": "Details"})))
	if !host.AttachPagePane("page", "dead-block") {
		t.Fatal("attach failed")
	}
	// A live owner keeps the page: transfer only moves a dead block's claim.
	if host.TransferPagePane("page", "other-block", "block-b") {
		t.Fatal("transfer from a non-owner succeeded")
	}
	if got := host.Snapshot().Detached["page"]; got != "dead-block" {
		t.Fatalf("non-owner transfer changed owner to %q", got)
	}
	if !host.TransferPagePane("page", "dead-block", "block-b") {
		t.Fatal("transfer from the owner failed")
	}
	if got := host.Snapshot().Detached["page"]; got != "block-b" {
		t.Fatalf("owner after transfer = %q, want block-b", got)
	}
	// The new owner keeps its claim and can release it after the transfer.
	if !host.AttachPagePane("page", "block-b") {
		t.Fatal("transferred page did not attach")
	}
	host.ReleasePagePane("page", "dead-block")
	if got := host.Snapshot().Detached["page"]; got != "block-b" {
		t.Fatalf("release by the old owner changed owner to %q", got)
	}
	host.ReleasePagePane("page", "block-b")
	if _, detached := host.Snapshot().Detached["page"]; detached {
		t.Fatal("page still detached after owner release")
	}
	// Kept and inline surfaces are never transferable.
	host.Accept([]byte(guest("o", map[string]any{"id": "inline", "mode": "inline"})))
	if host.TransferPagePane("inline", "", "block-c") {
		t.Fatal("inline surface transferred")
	}
	if _, detached := host.Snapshot().Detached["inline"]; detached {
		t.Fatal("inline surface became detached")
	}
}

func TestSendEventConPTYAstralAndC1Escaping(t *testing.T) {
	host, sent, _ := testHost(t, func(options *HostOptions) { options.ReplyFraming = FramingConPTY })
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "screen"})))
	*sent = (*sent)[:0]
	text := "a\u0085🧲\x7f"
	host.SendEvent(Event{Ev: "paste", ID: "edit", Text: text})
	if len(*sent) != 1 {
		t.Fatalf("sent = %d", len(*sent))
	}
	if strings.Contains((*sent)[0], "🧲") {
		t.Fatal("raw astral rune leaked through ConPTY framing")
	}
	decoded := decodeRaw([]string{strings.ReplaceAll((*sent)[0], ConPTYEscape, esc)})
	if len(decoded) != 1 || bodyMap(t, decoded[0])["text"] != text {
		t.Fatalf("conpty event decoded = %#v", decoded)
	}
}

func TestResizeCellSize(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	if got := host.Snapshot().Cell; got != (CellSize{W: 8, H: 16}) {
		t.Fatalf("default snapshot cell = %+v", got)
	}
	host.Resize(120, CellSize{W: 9, H: 18})
	if got := host.Snapshot().Cell; got != (CellSize{W: 9, H: 18}) {
		t.Fatalf("snapshot cell = %+v, want 9x18", got)
	}
	hello(host)
	if !containsObject(sentObjects(t, *sent), map[string]any{"r": "hello", "cols": 120, "cell": map[string]any{"w": 9, "h": 18}}) {
		t.Fatalf("hello cell = %#v", sentObjects(t, *sent))
	}
	*sent = (*sent)[:0]
	host.Resize(120, CellSize{W: 9, H: 18})
	if len(*sent) != 0 {
		t.Fatalf("unchanged resize sent %#v", *sent)
	}
	host.Resize(120, CellSize{W: 10, H: 20})
	objects := sentObjects(t, *sent)
	if len(objects) != 1 || !objectMatches(objects[0], map[string]any{"ev": "resize", "cols": 120, "cell": map[string]any{"w": 10, "h": 20}}) {
		t.Fatalf("cell change resize = %#v", objects)
	}
	if got := host.Snapshot().Cell; got != (CellSize{W: 10, H: 20}) {
		t.Fatalf("snapshot cell after resize = %+v, want 10x20", got)
	}
}

func TestSendEventWireVocabulary(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	// Not engaged yet: dropped.
	host.SendEvent(Event{Ev: "action", ID: "n1", Act: "copy"})
	if len(*sent) != 0 {
		t.Fatal("sent before hello")
	}
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "screen"})))
	*sent = (*sent)[:0]
	cursor, anchor := 7, 3
	on := true
	host.SendEvent(Event{
		Ev:     "paste",
		ID:     "edit",
		Text:   "hi 🧲",
		Cursor: &cursor,
		Anchor: &anchor,
		On:     &on,
		Value:  false,
		Mods:   []string{"ctrl"},
		Fields: map[string]any{"sf": "ignored-because-explicit", "collapsed": true, "id": "fields-id"},
	})
	decoded := decodeSent(t, *sent)
	if len(decoded) != 1 || decoded[0].Verb != "e" {
		t.Fatalf("decoded = %#v", decoded)
	}
	body := bodyMap(t, decoded[0])
	want := map[string]any{
		"ev":        "paste",
		"id":        "edit",
		"text":      "hi 🧲",
		"cursor":    7,
		"anchor":    3,
		"on":        true,
		"value":     false,
		"mods":      []string{"ctrl"},
		"sf":        "ignored-because-explicit",
		"collapsed": true,
	}
	if !reflect.DeepEqual(body, toJSONValue(want)) {
		t.Fatalf("event body = %#v want %#v", body, toJSONValue(want))
	}

	*sent = (*sent)[:0]
	host.SendSurfaceEvent("other", Event{Ev: "select", ID: "list", Item: "row"})
	body = bodyMap(t, decodeSent(t, *sent)[0])
	if !objectMatches(body, map[string]any{"ev": "select", "sf": "other", "id": "list", "item": "row"}) {
		t.Fatalf("surface event = %#v", body)
	}
	// Active surface is attached when Fields omits sf.
	*sent = (*sent)[:0]
	host.SendEvent(Event{Ev: "focus", ID: "edit"})
	body = bodyMap(t, decodeSent(t, *sent)[0])
	if !objectMatches(body, map[string]any{"ev": "focus", "sf": "main", "id": "edit"}) {
		t.Fatalf("auto-sf event = %#v", body)
	}
	// Empty event names are ignored.
	*sent = (*sent)[:0]
	host.SendEvent(Event{})
	if len(*sent) != 0 {
		t.Fatal("empty event sent")
	}
}

func TestUnknownKindAndPropsRoundTripSafely(t *testing.T) {
	host, _, _ := testHost(t, nil)
	hello(host)
	host.Accept([]byte(guest("o", map[string]any{"id": "main", "mode": "inline"})))
	props := map[string]any{
		"text":   "future",
		"nested": map[string]any{"a": []any{1, "two", true}},
		"future": map[string]any{"x": "y"},
	}
	host.Accept([]byte(guest("f", map[string]any{"sf": "main", "s": 1, "ops": []any{
		[]any{"add", "w", "main", nil, map[string]any{"id": "w", "k": "future-widget", "p": props}},
		[]any{"set", "w", map[string]any{"extra": 42}},
	}})))
	node := host.Snapshot().Surfaces[0].Document.Nodes["w"]
	if node == nil || node.Kind != "future-widget" {
		t.Fatalf("node = %#v", node)
	}
	if !reflect.DeepEqual(node.Props, toJSONValue(map[string]any{
		"text":   "future",
		"nested": map[string]any{"a": []any{1, "two", true}},
		"future": map[string]any{"x": "y"},
		"extra":  42,
	})) {
		t.Fatalf("props = %#v", node.Props)
	}
}

func TestSubscribeAndOnSnapshotOrder(t *testing.T) {
	var calls []string
	sent := &[]string{}
	timer := &fakeTimer{}
	host := NewHost(HostOptions{
		Send:              func(data string) { *sent = append(*sent, data) },
		ActivationTimeout: DefaultActivationTimeout,
		AfterFunc:         timer.AfterFunc,
		OnSnapshot: func(HostSnapshot) {
			calls = append(calls, "on")
		},
	})
	defer host.Dispose()
	if len(calls) != 0 || host.Snapshot().Revision != 0 {
		t.Fatalf("initial calls=%v revision=%d", calls, host.Snapshot().Revision)
	}
	unsubscribe1 := host.Subscribe(func(snapshot HostSnapshot) {
		calls = append(calls, "one")
	})
	unsubscribe2 := host.Subscribe(func(snapshot HostSnapshot) {
		calls = append(calls, "two")
		panic("listener panic must not break later listeners")
	})
	_ = unsubscribe2
	hello(host)
	if !reflect.DeepEqual(calls, []string{"on", "one", "two"}) {
		t.Fatalf("calls = %#v", calls)
	}
	if host.Snapshot().Revision != 1 {
		t.Fatalf("revision = %d", host.Snapshot().Revision)
	}
	unsubscribe1()
	calls = nil
	host.Resize(120)
	if !reflect.DeepEqual(calls, []string{"on", "two"}) {
		t.Fatalf("calls after unsubscribe = %#v", calls)
	}
}
