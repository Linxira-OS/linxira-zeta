// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"
)

const esc = "\x1b"

func apcMsg(verb, body, params string) string {
	return esc + "_tsp;" + verb + ";" + params + body + esc + `\`
}

func oscMsg(verb, body, params string, bel bool) string {
	term := esc + `\`
	if bel {
		term = "\x07"
	}
	return esc + "]877;tsp;" + verb + ";" + params + body + term
}

func joinPassthrough(parts ...TspParseResult) string {
	var out strings.Builder
	for _, part := range parts {
		out.Write(part.Passthrough)
	}
	return out.String()
}

func TestParserExtractsCompleteAPCAndPassthrough(t *testing.T) {
	parser := &TspStreamParser{}
	body := `{"sf":"main","s":1,"ops":[]}`
	result := parser.Accept([]byte("before" + apcMsg("f", body, "") + "after"))
	if got := string(result.Passthrough); got != "beforeafter" {
		t.Fatalf("passthrough = %q", got)
	}
	want := []RawTspMessage{{Verb: "f", Params: map[string]string{}, Body: body}}
	if !reflect.DeepEqual(result.Messages, want) || result.Dropped != 0 {
		t.Fatalf("messages=%#v dropped=%d", result.Messages, result.Dropped)
	}
}

func TestParserExtractsOSC877(t *testing.T) {
	parser := &TspStreamParser{}
	body := `{"ev":"ack","sf":"main","s":1}`
	result := parser.Accept([]byte("before" + oscMsg("e", body, "", false) + "after"))
	if got := string(result.Passthrough); got != "beforeafter" {
		t.Fatalf("passthrough = %q", got)
	}
	want := []RawTspMessage{{Verb: "e", Params: map[string]string{}, Body: body}}
	if !reflect.DeepEqual(result.Messages, want) || result.Dropped != 0 {
		t.Fatalf("messages=%#v dropped=%d", result.Messages, result.Dropped)
	}
}

func TestParserBELTerminatedOSCSplitAtEveryByte(t *testing.T) {
	body := `{"ev":"theme","dark":true}`
	full := "pre" + oscMsg("e", body, "", true) + "post"
	for split := 0; split <= len(full); split++ {
		parser := &TspStreamParser{}
		first := parser.Accept([]byte(full[:split]))
		second := parser.Accept([]byte(full[split:]))
		messages := append(append([]RawTspMessage{}, first.Messages...), second.Messages...)
		passthrough := joinPassthrough(first, second)
		if len(messages) != 1 || messages[0].Verb != "e" || passthrough != "prepost" {
			t.Fatalf("split %d: messages=%#v passthrough=%q", split, messages, passthrough)
		}
	}
}

func TestParserPassesNonTSPThroughUntouched(t *testing.T) {
	cases := []string{
		esc + "]877;not-tsp;payload" + esc + `\ok`,
		esc + "]0;window title\x07hello" + esc + "_not-tsp;payload" + esc + `\` + esc + "[31mred" + esc + "[0m",
	}
	for _, input := range cases {
		parser := &TspStreamParser{}
		result := parser.Accept([]byte(input))
		if string(result.Passthrough) != input || len(result.Messages) != 0 {
			t.Fatalf("input %q -> passthrough %q messages %#v", input, result.Passthrough, result.Messages)
		}
	}
}

func TestParserAPCSplitAtEveryByte(t *testing.T) {
	body := `{"q":"hello"}`
	full := "pre" + apcMsg("q", body, "") + "post"
	for split := 0; split <= len(full); split++ {
		parser := &TspStreamParser{}
		first := parser.Accept([]byte(full[:split]))
		second := parser.Accept([]byte(full[split:]))
		messages := append(append([]RawTspMessage{}, first.Messages...), second.Messages...)
		passthrough := joinPassthrough(first, second)
		if len(messages) != 1 || messages[0].Verb != "q" || passthrough != "prepost" {
			t.Fatalf("split %d: messages=%#v passthrough=%q", split, messages, passthrough)
		}
	}
}

func TestParserHoldsTrailingESC(t *testing.T) {
	parser := &TspStreamParser{}
	first := parser.Accept([]byte("hello\x1b"))
	if string(first.Passthrough) != "hello" {
		t.Fatalf("first passthrough = %q", first.Passthrough)
	}
	second := parser.Accept([]byte("[31mred"))
	if string(second.Passthrough) != "\x1b[31mred" {
		t.Fatalf("second passthrough = %q", second.Passthrough)
	}
}

func TestChunkReaderReassembles(t *testing.T) {
	parser := &TspStreamParser{}
	chunked := apcMsg("f", `{"sf":"main","s":1,"ops":`, "a=1;c=7;m=1;") + apcMsg("f", "[]}", "c=7;")
	parsed := parser.Accept([]byte(chunked))
	if len(parsed.Messages) != 2 {
		t.Fatalf("messages = %#v", parsed.Messages)
	}
	reader := &TspChunkReader{}
	if whole := reader.Feed(parsed.Messages[0]); whole != nil {
		t.Fatalf("first chunk unexpectedly complete: %#v", whole)
	}
	if reader.PendingCount() != 1 {
		t.Fatalf("pending = %d", reader.PendingCount())
	}
	whole := reader.Feed(parsed.Messages[1])
	want := RawTspMessage{Verb: "f", Params: map[string]string{"a": "1"}, Body: `{"sf":"main","s":1,"ops":[]}`}
	if whole == nil || !reflect.DeepEqual(*whole, want) {
		t.Fatalf("whole = %#v want %#v", whole, want)
	}
	if reader.PendingCount() != 0 {
		t.Fatalf("pending after complete = %d", reader.PendingCount())
	}
}

func TestParserDropsOversizedMessage(t *testing.T) {
	parser := &TspStreamParser{}
	input := esc + "_tsp;f;;" + strings.Repeat("x", sdk.MaxMessage) + esc + `\`
	result := parser.Accept([]byte(input))
	if len(result.Messages) != 0 || result.Dropped != 1 || len(result.Passthrough) != 0 {
		t.Fatalf("messages=%d dropped=%d passthrough=%d", len(result.Messages), result.Dropped, len(result.Passthrough))
	}
}

func TestParserDropsOversizedPartialMessage(t *testing.T) {
	parser := &TspStreamParser{}
	result := parser.Accept([]byte(esc + "_tsp;f;;" + strings.Repeat("x", sdk.MaxMessage+1)))
	if len(result.Messages) != 0 || result.Dropped != 1 || len(result.Passthrough) != 0 {
		t.Fatalf("messages=%d dropped=%d passthrough=%d", len(result.Messages), result.Dropped, len(result.Passthrough))
	}
	if len(parser.pending) != 0 {
		t.Fatalf("oversized message left %d pending bytes", len(parser.pending))
	}
}

func TestChunkReaderDropsTooManyParts(t *testing.T) {
	reader := &TspChunkReader{}
	for index := 0; index < sdk.MaxChunkParts; index++ {
		if whole := reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": "id", "m": "1"}, Body: "x"}); whole != nil {
			t.Fatalf("chunk %d complete early", index)
		}
	}
	if whole := reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": "id", "m": "1"}, Body: "x"}); whole != nil {
		t.Fatal("too many parts should drop")
	}
	if reader.PendingCount() != 0 {
		t.Fatalf("pending after drop = %d", reader.PendingCount())
	}
}

func TestEncodeTspRoundTripsChunkedBody(t *testing.T) {
	body := `{"ev":"error","msg":"` + strings.Repeat("x", 4096) + `"}`
	encoded := EncodeTsp("e", body, nil, 100)
	parser := &TspStreamParser{}
	reader := &TspChunkReader{}
	parsed := parser.Accept([]byte(encoded))
	if len(parsed.Messages) <= 1 {
		t.Fatalf("expected multiple chunks, got %d", len(parsed.Messages))
	}
	var whole *RawTspMessage
	for _, message := range parsed.Messages {
		whole = reader.Feed(message)
	}
	if whole == nil || whole.Body != body {
		t.Fatalf("reassembled body mismatch: %#v", whole)
	}
	if reader.PendingCount() != 0 {
		t.Fatalf("pending = %d", reader.PendingCount())
	}
}

func TestEncodeTspChunksAtUTF8AndParamBoundaries(t *testing.T) {
	body := strings.Repeat("界🧲 a=b; ", 30)
	encoded := EncodeTsp("e", body, map[string]string{"sf": "s1"}, 7)
	parser := &TspStreamParser{}
	reader := &TspChunkReader{}
	parsed := parser.Accept([]byte(encoded))
	var whole *RawTspMessage
	for index, message := range parsed.Messages {
		chunkBody := []byte(message.Body)
		if !utf8.Valid(chunkBody) {
			t.Fatalf("chunk %d body is not valid UTF-8", index)
		}
		// A chunk must not begin with a `key=value;` segment, which a guest's
		// splitter would read as another parameter and swallow from the body.
		if resumed, ok := sdk.SplitMessage(append([]byte("f;"), chunkBody...)); !ok || len(resumed.Params) != 0 || !bytes.Equal(resumed.Body, chunkBody) {
			t.Fatalf("chunk %d starts with a parameter-shaped remainder: %q", index, message.Body)
		}
		whole = reader.Feed(message)
	}
	if whole == nil || whole.Body != body {
		t.Fatalf("roundtrip body mismatch")
	}
	if whole.Params["sf"] != "s1" {
		t.Fatalf("params = %#v", whole.Params)
	}
}

func TestEncodeTspParamsAndJSON(t *testing.T) {
	encoded := EncodeTsp("f", "{}", map[string]string{"b": "2", "a": "1"})
	if encoded != esc+"_tsp;f;a=1;b=2;{}"+esc+`\` {
		t.Fatalf("encoded = %q", encoded)
	}
	jsonEncoded, err := EncodeTspJSON("e", map[string]any{"ev": "ack"}, nil, 10)
	if err != nil {
		t.Fatal(err)
	}
	parser := &TspStreamParser{}
	reader := &TspChunkReader{}
	var whole *RawTspMessage
	for _, message := range parser.Accept([]byte(jsonEncoded)).Messages {
		whole = reader.Feed(message)
	}
	if whole == nil || whole.Body != `{"ev":"ack"}` {
		t.Fatalf("json roundtrip = %#v", whole)
	}
	if _, err := EncodeTspJSON("e", make(chan int), nil); err == nil {
		t.Fatal("expected JSON marshal error")
	}
}

func TestSplitTspPayload(t *testing.T) {
	if _, ok := SplitTspPayload("hello"); ok {
		t.Fatal("expected hello to fail")
	}
	if _, ok := SplitTspPayload(";"); ok {
		t.Fatal("expected ; to fail")
	}
	if message, ok := SplitTspPayload("f;body"); !ok || message.Verb != "f" || len(message.Params) != 0 || message.Body != "body" {
		t.Fatalf("f;body = %#v ok=%v", message, ok)
	}
	if message, ok := SplitTspPayload("f;;body"); !ok || len(message.Params) != 0 || message.Body != "body" {
		t.Fatalf("f;;body = %#v ok=%v", message, ok)
	}
	if message, ok := SplitTspPayload("b;x=1;y=two;payload"); !ok || message.Params["x"] != "1" || message.Params["y"] != "two" || message.Body != "payload" {
		t.Fatalf("params = %#v ok=%v", message, ok)
	}
}

func TestChunkReaderLimitsAndEviction(t *testing.T) {
	reader := &TspChunkReader{}
	// m=1 without c is malformed and dropped.
	if whole := reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"m": "1"}, Body: "x"}); whole != nil {
		t.Fatal("expected malformed m=1 to drop")
	}
	// Oldest pending entry is evicted once sdk.MaxPendingChunks are in flight.
	for i := 0; i < sdk.MaxPendingChunks; i++ {
		id := string(rune('a' + i))
		reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": id, "m": "1"}, Body: "1"})
	}
	reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": "z", "m": "1"}, Body: "2"})
	if reader.PendingCount() != sdk.MaxPendingChunks {
		t.Fatalf("pending = %d", reader.PendingCount())
	}
	// Evicted id cannot complete any more.
	if whole := reader.Feed(RawTspMessage{Verb: "f", Params: map[string]string{"c": "a"}, Body: "2"}); whole == nil {
		t.Fatal("expected new entry for evicted id")
	}
	reader.Clear()
	if reader.PendingCount() != 0 {
		t.Fatalf("pending after clear = %d", reader.PendingCount())
	}
}

func TestSHA256HexVectors(t *testing.T) {
	if got := SHA256Hex([]byte("")); got != "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" {
		t.Fatalf("empty = %s", got)
	}
	if got := SHA256Hex([]byte("abc")); got != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" {
		t.Fatalf("abc = %s", got)
	}
	if got := SHA256Hex([]byte("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")); got != "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1" {
		t.Fatalf("long = %s", got)
	}
}

func TestFrameReplyFraming(t *testing.T) {
	message := EncodeTsp("r", `{"ok":true}`, nil)
	if got := FrameReply(message, FramingAPC); got != message {
		t.Fatalf("apc changed message: %q", got)
	}
	osc := FrameReply(message, FramingOSC)
	if !strings.HasPrefix(osc, "\x1b]877;tsp;r;") || !strings.HasSuffix(osc, "\x1b\\") {
		t.Fatalf("osc = %q", osc)
	}
	conpty := FrameReply(message, FramingConPTY)
	if !strings.HasPrefix(conpty, ConPTYEscape+"]877;tsp;r;") || !strings.HasSuffix(conpty, ConPTYEscape+`\`) {
		t.Fatalf("conpty = %q", conpty)
	}
	if strings.Count(conpty, ConPTYEscape) != 2 {
		t.Fatalf("conpty escapes = %d", strings.Count(conpty, ConPTYEscape))
	}
}

func TestEscapeConPTYJSON(t *testing.T) {
	input := "\x7f\u0085🧲x"
	got := EscapeConPTYJSON(input)
	want := `\u007f\u0085\ud83e\uddf2x`
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
	if decoded, err := json.Marshal(got); err != nil || !bytes.Contains(decoded, []byte(`\u`)) {
		t.Fatalf("unexpected marshal %s %v", decoded, err)
	}
}
