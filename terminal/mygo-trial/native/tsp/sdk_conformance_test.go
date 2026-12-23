// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"bytes"
	"encoding/json"
	"slices"
	"testing"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"
)

// The tests in this file pin the native host's wire vocabulary to the TSP SDK,
// the single source for protocol constants. They fail when the SDK and MyGo
// disagree, not merely when MyGo drifts from a copy.

// TestSDKProtocolLimits drives the host's own bounds with the SDK's values, so
// a limit MyGo states and the SDK does not is caught here rather than by a
// guest whose message is dropped.
func TestSDKProtocolLimits(t *testing.T) {
	if sdk.ProtocolVersion != 1 {
		t.Fatalf("sdk.ProtocolVersion = %d, want 1", sdk.ProtocolVersion)
	}
	if sdk.DefaultAPC != 65_536 || sdk.DefaultCredits != 2 {
		t.Fatalf("sdk.DefaultAPC = %d, sdk.DefaultCredits = %d", sdk.DefaultAPC, sdk.DefaultCredits)
	}
	if sdk.MaxBlob != 2<<20 || sdk.MaxMessage != 4<<20 {
		t.Fatalf("sdk.MaxBlob = %d, sdk.MaxMessage = %d", sdk.MaxBlob, sdk.MaxMessage)
	}
	if sdk.MaxInputMessage != sdk.MaxMessage {
		t.Fatalf("sdk.MaxInputMessage = %d, sdk.MaxMessage = %d", sdk.MaxInputMessage, sdk.MaxMessage)
	}

	// The parser drops a framed message one byte over the SDK's bound.
	over := esc + "_tsp;f;;" + string(bytes.Repeat([]byte("x"), sdk.MaxMessage+1)) + esc + `\`
	if parsed := (&TspStreamParser{}).Accept([]byte(over)); parsed.Dropped != 1 || len(parsed.Messages) != 0 {
		t.Fatalf("over-limit message: dropped=%d messages=%d", parsed.Dropped, len(parsed.Messages))
	}

	// The chunk reader evicts the oldest entry at the SDK's pending bound.
	reader := &TspChunkReader{}
	for i := range sdk.MaxPendingChunks {
		reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": string(rune('a' + i)), "m": "1"}, Body: "x"})
	}
	if reader.PendingCount() != sdk.MaxPendingChunks {
		t.Fatalf("pending = %d, want sdk.MaxPendingChunks = %d", reader.PendingCount(), sdk.MaxPendingChunks)
	}
	reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": "z", "m": "1"}, Body: "x"})
	if reader.PendingCount() != sdk.MaxPendingChunks {
		t.Fatalf("pending after eviction = %d, want %d", reader.PendingCount(), sdk.MaxPendingChunks)
	}

	// The blob decoder refuses one decoded byte over the SDK's blob bound.
	host, _, _ := testHost(t, nil)
	hello(host)
	uploadBlob(t, host, "over", make([]byte, sdk.MaxBlob+1), "image/png")
	if len(host.Blobs()) != 0 {
		t.Fatalf("host stored a blob over sdk.MaxBlob")
	}
}

// TestSDKHelloKindsInOrder asserts the hello reply advertises exactly sdk.Kinds
// in the SDK's order: kinds is a capability list guests compare positionally.
func TestSDKHelloKindsInOrder(t *testing.T) {
	host, sent, _ := testHost(t, nil)
	hello(host)
	if len(*sent) != 1 {
		t.Fatalf("sent = %d", len(*sent))
	}
	reply := bodyMap(t, decodeSent(t, *sent)[0])
	raw, present := reply["kinds"]
	if !present {
		t.Fatal("hello reply has no kinds")
	}
	encoded, err := json.Marshal(raw)
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	if err := json.Unmarshal(encoded, &kinds); err != nil {
		t.Fatalf("kinds %s: %v", encoded, err)
	}
	if !slices.Equal(kinds, sdk.Kinds) {
		t.Fatalf("hello kinds = %v\nsdk.Kinds = %v", kinds, sdk.Kinds)
	}
}

// TestSDKFeatureConstants asserts every feature name this package exports is an
// SDK constant, or the one documented exception the SDK does not export yet.
func TestSDKFeatureConstants(t *testing.T) {
	if AnnotateFeature != sdk.TermFeatureAnnotate {
		t.Fatalf("AnnotateFeature = %q, sdk.TermFeatureAnnotate = %q", AnnotateFeature, sdk.TermFeatureAnnotate)
	}
	sdkFeatures := []string{
		sdk.FeatureEdit, sdk.FeatureUndo, sdk.FeatureSend,
		sdk.TermFeatureBlobs, sdk.TermFeatureSettle, sdk.TermFeatureAdopt,
		sdk.TermFeatureDock, sdk.TermFeatureReduceMotion, sdk.TermFeatureAside,
		sdk.TermFeatureScroll, sdk.TermFeatureStyles, sdk.TermFeatureFlow,
		sdk.TermFeatureFont, sdk.TermFeaturePace, sdk.TermFeatureAnnotate,
		sdk.TermFeatureWindow, sdk.TermFeatureInline,
	}
	if slices.Contains(sdkFeatures, SurfaceInputFeature) {
		t.Fatalf("SurfaceInputFeature %q is now an SDK constant: drop the exception and use it", SurfaceInputFeature)
	}
	// The SDK's TypeScript reference lists zeta-input in both its program and
	// terminal feature vocabularies; the Go constant has not caught up.
	if SurfaceInputFeature != "zeta-input" {
		t.Fatalf("SurfaceInputFeature = %q, want the reference's %q", SurfaceInputFeature, "zeta-input")
	}
}

// TestSDKHelloFeaturesAccepted asserts the host advertises a feature list of
// SDK spellings unchanged: hello normalizes the list but must not respell it.
func TestSDKHelloFeaturesAccepted(t *testing.T) {
	features := []string{
		sdk.TermFeatureBlobs, sdk.TermFeatureSettle, sdk.TermFeatureAdopt,
		sdk.TermFeatureDock, sdk.TermFeatureAside, sdk.TermFeatureReduceMotion,
		sdk.TermFeatureFlow, SurfaceInputFeature, AnnotateFeature,
	}
	host, sent, _ := testHost(t, func(options *HostOptions) { options.Features = features })
	hello(host)
	reply := bodyMap(t, decodeSent(t, *sent)[0])
	encoded, err := json.Marshal(reply["features"])
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	if err := json.Unmarshal(encoded, &got); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, features) {
		t.Fatalf("hello features = %v, want %v", got, features)
	}
}

// TestSDKFramingParity requires that a frame MyGo builds from its own openers
// parses back through sdk.Parser, and that a frame sdk.Encode builds parses
// through MyGo's parser. The SDK keeps its framing bytes unexported, so parity
// is proven by round trip, not by comparing constants.
func TestSDKFramingParity(t *testing.T) {
	if string(FramingAPC) != string(sdk.FramingAPC) || string(FramingOSC) != string(sdk.FramingOSC) {
		t.Fatalf("framing names = %q/%q, sdk = %q/%q", FramingAPC, FramingOSC, sdk.FramingAPC, sdk.FramingOSC)
	}
	body := []byte(`{"ev":"ack","sf":"main","s":1}`)
	for _, framing := range []sdk.Framing{sdk.FramingAPC, sdk.FramingOSC} {
		frame := sdk.EncodeWith(framing, "e", nil, body, sdk.DefaultAPC, "c1")
		parsed := (&TspStreamParser{}).Accept(frame)
		if len(parsed.Messages) != 1 || parsed.Dropped != 0 {
			t.Fatalf("%s: MyGo parsed %d messages, dropped %d", framing, len(parsed.Messages), parsed.Dropped)
		}
		if parsed.Messages[0].Verb != "e" || parsed.Messages[0].Body != string(body) {
			t.Fatalf("%s: MyGo read %#v", framing, parsed.Messages[0])
		}

		// MyGo's encoder writes APC; FrameReply is the transport rewrite to OSC.
		encoded := EncodeTsp("r", `{"r":"hello"}`, map[string]string{"v": "1"})
		if framing == sdk.FramingOSC {
			encoded = FrameReply(encoded, FramingOSC)
		}
		if reply := sdkParseReply(t, encoded); reply == nil || reply.R != "hello" {
			t.Fatalf("%s: sdk.Parser did not decode MyGo's reply: %#v", framing, reply)
		}
	}
}

// TestSDKConPTYEscapeParity pins the host's Win32 input record to the SDK's
// input parser, which normalizes the same record from a ConPTY pty.
func TestSDKConPTYEscapeParity(t *testing.T) {
	frame := FrameReply(EncodeTsp("r", `{"r":"hello"}`, nil), FramingConPTY)
	if !bytes.Contains([]byte(frame), []byte(ConPTYEscape)) {
		t.Fatalf("ConPTY frame does not carry %q", ConPTYEscape)
	}
	if reply := sdkParseReply(t, frame); reply == nil || reply.R != "hello" {
		t.Fatalf("sdk.Parser did not decode MyGo's ConPTY-framed reply: %#v", reply)
	}
}

// sdkParseReply decodes every complete message in data through the SDK's input
// parser and returns the last reply, or nil when none decoded.
func sdkParseReply(t *testing.T, data string) *sdk.Reply {
	t.Helper()
	parser := &sdk.Parser{}
	var reply *sdk.Reply
	for _, item := range parser.Feed([]byte(data)) {
		if item.Reply != nil {
			reply = item.Reply
		}
	}
	return reply
}

// TestSDKEncodeParity asserts MyGo's encoder produces the SDK's exact bytes for
// the same message, including chunk boundaries, so a guest sees one wire format.
func TestSDKEncodeParity(t *testing.T) {
	cases := []struct {
		name    string
		verb    string
		body    string
		params  map[string]string
		limit   int
		chunked bool
	}{
		{"single", "r", `{"r":"hello"}`, nil, sdk.DefaultAPC, false},
		{"params sorted", "f", `{"sf":"main"}`, map[string]string{"b": "2", "a": "1"}, sdk.DefaultAPC, false},
		{"chunked", "e", `{"ev":"error","msg":"` + string(bytes.Repeat([]byte("x"), 4096)) + `"}`, nil, 100, true},
	}
	for _, tc := range cases {
		got := EncodeTsp(tc.verb, tc.body, tc.params, tc.limit)

		params := make([]sdk.Param, 0, len(tc.params))
		for _, key := range sortedKeys(tc.params) {
			params = append(params, sdk.Param{Key: key, Value: tc.params[key]})
		}
		chunk := ""
		if tc.chunked {
			parsed := (&TspStreamParser{}).Accept([]byte(got))
			if len(parsed.Messages) < 2 {
				t.Fatalf("%s: encoder did not chunk %d bytes at limit %d", tc.name, len(tc.body), tc.limit)
			}
			chunk = parsed.Messages[0].Params["c"]
			if chunk == "" {
				t.Fatalf("%s: first chunk carries no c param", tc.name)
			}
		}
		want := string(sdk.Encode(tc.verb, params, []byte(tc.body), tc.limit, chunk))
		if got != want {
			t.Fatalf("%s:\nMyGo = %q\nSDK  = %q", tc.name, got, want)
		}
	}
}

// TestSDKSplitMessageParity asserts every payload MyGo accepts splits exactly
// as sdk.SplitMessage splits it, apart from the documented `verb;;body` form
// that MyGo reads as having no parameters and the SDK as a body starting ";".
// No encoder emits that form; hand-written guests do.
func TestSDKSplitMessageParity(t *testing.T) {
	payloads := []string{
		"f;body",
		"f;body;with;semis",
		"b;id=abc;mime=image/png;AAAA",
		"b;x=1;y=two;payload",
		"e;{}",
		`r;{"r":"hello"}`,
		"f;a=1;b=2;c=3;",
		`q;{"q":"hello","v":[1]}`,
		// Param-shaped body text must not lose its leading segment.
		"f;sf=main;a=b;{\"ops\":[]}",
	}
	for _, payload := range payloads {
		got, ok := SplitTspPayload(payload)
		message, sdkOK := sdk.SplitMessage([]byte(payload))
		if !ok || !sdkOK {
			t.Fatalf("%q: MyGo ok=%v, SDK ok=%v", payload, ok, sdkOK)
		}
		if got.Verb != message.Verb || got.Body != string(message.Body) {
			t.Fatalf("%q: MyGo = %#v, SDK = %#v", payload, got, message)
		}
		if len(got.Params) != len(message.Params) {
			t.Fatalf("%q: MyGo params = %v, SDK = %v", payload, got.Params, message.Params)
		}
		for _, param := range message.Params {
			if got.Params[param.Key] != param.Value {
				t.Fatalf("%q: param %s = %q, SDK = %q", payload, param.Key, got.Params[param.Key], param.Value)
			}
		}
	}

	// Payloads with no single-letter verb are rejected by the host.
	for _, payload := range []string{"", ";", "hello", "F;x", "ab;x"} {
		if _, ok := SplitTspPayload(payload); ok {
			t.Errorf("%q: MyGo accepted a payload with no single-letter verb", payload)
		}
	}

	// The one documented divergence: `verb;;body`.
	got, ok := SplitTspPayload("f;;body")
	message, sdkOK := sdk.SplitMessage([]byte("f;;body"))
	if !ok || !sdkOK {
		t.Fatalf("f;;body: MyGo ok=%v, SDK ok=%v", ok, sdkOK)
	}
	if got.Body != "body" {
		t.Fatalf("f;;body: MyGo body = %q, want %q", got.Body, "body")
	}
	if string(message.Body) != ";body" {
		t.Fatalf("f;;body: SDK body = %q, want %q; update the divergence note if the SDK changed", message.Body, ";body")
	}
}

// TestSDKRenderCoversEveryKind asserts the renderer covers every SDK kind with
// its own case, so a kind the host cannot draw is a test failure rather than a
// silent "Unsupported content" fallback in front of a guest.
func TestSDKRenderCoversEveryKind(t *testing.T) {
	nodes := allKindNodes()
	seen := make(map[string]struct{}, len(nodes))
	for _, node := range nodes {
		seen[node.Kind] = struct{}{}
		if !slices.Contains(sdk.Kinds, node.Kind) {
			t.Errorf("allKindNodes has %q, which sdk.Kinds no longer lists", node.Kind)
		}
	}
	for _, kind := range sdk.Kinds {
		if _, covered := seen[kind]; !covered {
			t.Errorf("sdk.Kinds lists %q but allKindNodes has no node for it: add one in render_test.go or list it as unsupported", kind)
		}
	}
	if len(seen) != len(sdk.Kinds) {
		t.Fatalf("renderer covers %d kinds, sdk.Kinds has %d", len(seen), len(sdk.Kinds))
	}
}
