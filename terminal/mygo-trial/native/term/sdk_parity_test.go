// SPDX-License-Identifier: Apache-2.0

package term

import (
	"strings"
	"testing"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"
)

// TestSplitTSPPayloadParity pins the pty bridge's splitter to sdk.SplitMessage.
// The bridge adds only the host-side verb rule and the `verb;;body` reading;
// everything else must split exactly as the SDK splits it, or a guest's frame
// and the host's answer would disagree about the body.
func TestSplitTSPPayloadParity(t *testing.T) {
	payloads := []string{
		"f;body",
		"f;body;with;semis",
		"b;id=abc;mime=image/png;AAAA",
		"e;{}",
		`r;{"r":"hello"}`,
		"f;a=1;b=2;c=3;",
		`f;sf=main;a=b;{"ops":[]}`,
		// Protocol test frames use the multi-letter verb "t".
		"t;{}",
	}
	for _, payload := range payloads {
		got, ok := SplitTSPPayload(payload)
		message, sdkOK := sdk.SplitMessage([]byte(payload))
		if !ok || !sdkOK {
			t.Fatalf("%q: bridge ok=%v, SDK ok=%v", payload, ok, sdkOK)
		}
		if got.Verb != message.Verb || got.Body != string(message.Body) {
			t.Fatalf("%q: bridge = %#v, SDK = %#v", payload, got, message)
		}
		if len(got.Params) != len(message.Params) {
			t.Fatalf("%q: bridge params = %v, SDK = %v", payload, got.Params, message.Params)
		}
		for _, param := range message.Params {
			if got.Params[param.Key] != param.Value {
				t.Fatalf("%q: param %s = %q, SDK = %q", payload, param.Key, got.Params[param.Key], param.Value)
			}
		}
	}

	for _, payload := range []string{"", ";", "hello", "F;x", "ab;x"} {
		if _, ok := SplitTSPPayload(payload); ok {
			t.Errorf("%q: bridge accepted a verb that is not one lowercase letter or t", payload)
		}
	}

	// The one documented divergence, shared with native/tsp.
	got, ok := SplitTSPPayload("f;;body")
	if !ok || got.Body != "body" {
		t.Fatalf("f;;body: bridge = %#v ok=%v, want body %q", got, ok, "body")
	}
}

// TestTermLimitsComeFromSDK asserts the bridge's bounds are the SDK's protocol
// limits rather than a second copy that can drift.
func TestTermLimitsComeFromSDK(t *testing.T) {
	if TSPMaxMessageBytes != sdk.MaxMessage {
		t.Fatalf("TSPMaxMessageBytes = %d, sdk.MaxMessage = %d", TSPMaxMessageBytes, sdk.MaxMessage)
	}
	if TSPMaxPendingChunks != sdk.MaxPendingChunks {
		t.Fatalf("TSPMaxPendingChunks = %d, sdk.MaxPendingChunks = %d", TSPMaxPendingChunks, sdk.MaxPendingChunks)
	}
	if TSPMaxChunkParts != sdk.MaxChunkParts {
		t.Fatalf("TSPMaxChunkParts = %d, sdk.MaxChunkParts = %d", TSPMaxChunkParts, sdk.MaxChunkParts)
	}
}

// TestParserReassemblesSDKChunks feeds frames the SDK itself chunks and checks
// the bridge reassembles the whole body, so a chunked reply from a real guest
// survives the pty path.
func TestParserReassemblesSDKChunks(t *testing.T) {
	body := []byte(`{"ev":"error","msg":"` + strings.Repeat("x", 50) + `"}`)
	chunked := sdk.EncodeWith(sdk.FramingOSC, "e", nil, body, 16, "sdkchunk")
	vt, messages, dropped := NewParser().Feed(chunked)
	if dropped != 0 || len(vt) != 0 {
		t.Fatalf("vt = %q, dropped = %d", vt, dropped)
	}
	if len(messages) != 1 {
		t.Fatalf("messages = %d, want 1 reassembled message", len(messages))
	}
	if messages[0].Verb != "e" || messages[0].Body != string(body) {
		t.Fatalf("message = %#v", messages[0])
	}
	if _, leaked := messages[0].Params["c"]; leaked {
		t.Fatalf("chunk param leaked: %v", messages[0].Params)
	}
}
