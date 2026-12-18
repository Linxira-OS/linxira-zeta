// SPDX-License-Identifier: Apache-2.0

package term

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const testHello = `q;{"q":"hello","v":[1],"app":"native-fixture"}`

func TestParserSplitAcrossChunks(t *testing.T) {
	const ansi = "\x1b[31mred\x1b[0m\x1b]0;title\a\x1b_other;apc\x1b\\"
	raw := []byte(ansi + "\x1b_tsp;" + testHello + "\x1b\\middle" + "\x1b]877;tsp;e;{}\aend")
	for _, chunk := range []int{1, 7, len(raw)} {
		var allVT []byte
		var allFrames []string
		p := NewParser()
		for at := 0; at < len(raw); at += chunk {
			end := min(at+chunk, len(raw))
			vt, msgs, dropped := p.Feed(raw[at:end])
			if dropped != 0 {
				t.Fatalf("chunk %d dropped %d", chunk, dropped)
			}
			allVT = append(allVT, vt...)
			for _, m := range msgs {
				allFrames = append(allFrames, m.RawPayload())
			}
		}
		if got, want := string(allVT), ansi+"middleend"; got != want {
			t.Fatalf("chunk %d vt = %q, want %q", chunk, got, want)
		}
		if len(allFrames) != 2 || allFrames[0] != testHello || !strings.HasPrefix(allFrames[1], "e;") {
			t.Fatalf("chunk %d frames = %q", chunk, allFrames)
		}
	}
}

func TestParserOSCAndAPC(t *testing.T) {
	p := NewParser()
	vt, msgs, dropped := p.Feed([]byte("\x1b_tsp;o;{\"id\":\"s\"}\x1b\\\x1b]877;tsp;f;{\"sf\":\"s\"}\x07ok"))
	if dropped != 0 || string(vt) != "ok" || len(msgs) != 2 {
		t.Fatalf("vt=%q msgs=%v dropped=%d", vt, msgs, dropped)
	}
	if msgs[0].Verb != "o" || msgs[0].Body != `{"id":"s"}` {
		t.Fatalf("msg0 = %+v", msgs[0])
	}
	if msgs[1].Verb != "f" || msgs[1].Body != `{"sf":"s"}` {
		t.Fatalf("msg1 = %+v", msgs[1])
	}
}

func TestParserChunkReassembly(t *testing.T) {
	p := NewParser()
	raw := []byte("\x1b_tsp;f;c=ab;m=1;{\"a\":" + "\x1b\\" + "\x1b]877;tsp;f;c=ab;1}\a")
	vt, msgs, dropped := p.Feed(raw)
	if len(vt) != 0 || dropped != 0 || len(msgs) != 1 {
		t.Fatalf("vt=%q msgs=%v dropped=%d", vt, msgs, dropped)
	}
	if msgs[0].Verb != "f" || msgs[0].Body != `{"a":1}` {
		t.Fatalf("chunk body = %q", msgs[0].Body)
	}
	if _, ok := msgs[0].Params["c"]; ok {
		t.Fatalf("chunk params leaked c: %v", msgs[0].Params)
	}
	if _, ok := msgs[0].Params["m"]; ok {
		t.Fatalf("chunk params leaked m: %v", msgs[0].Params)
	}
}

func TestParserOversizedDropped(t *testing.T) {
	p := NewParser()
	big := bytes.Repeat([]byte("x"), TSPMaxMessageBytes+1)
	raw := append(append([]byte("\x1b_tsp;t;"), big...), []byte("\x1b\\after")...)
	vt, msgs, dropped := p.Feed(raw)
	if dropped != 1 || len(msgs) != 0 || string(vt) != "after" {
		t.Fatalf("dropped=%d msgs=%d vt=%q", dropped, len(msgs), vt)
	}
}

type fakeRPC struct {
	mu      sync.Mutex
	inputs  []byte
	resizes []string
}

func (f *fakeRPC) ControllerInput(_ context.Context, _ string, input []byte) error {
	f.mu.Lock()
	f.inputs = append(f.inputs, input...)
	f.mu.Unlock()
	return nil
}

func (f *fakeRPC) ControllerInputRaw(_ context.Context, _ string, extra map[string]any) error {
	b, _ := json.Marshal(extra)
	f.mu.Lock()
	f.resizes = append(f.resizes, string(b))
	f.mu.Unlock()
	return nil
}

func TestConnReadsVTAndFramesThenInput(t *testing.T) {
	raw := []byte("\x1b_tsp;" + testHello + "\x1b\\hello-from-pty\r\n")
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-AuthKey") != "secret" {
			http.Error(w, "auth", http.StatusUnauthorized)
			return
		}
		offset := r.URL.Query().Get("offset")
		if offset == "0" || offset == "" {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(raw)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	var gotFrame []byte
	rpc := &fakeRPC{}
	c, err := NewConn(ConnConfig{
		HTTPClient: srv.Client(),
		FileURL:    srv.URL + "/wave/file?name=term&zoneid=block-1",
		Header:     http.Header{"X-AuthKey": {"secret"}},
		BlockID:    "block-1",
		RPC:        rpc,
		OnTSPFrame: func(b []byte) { gotFrame = append([]byte(nil), b...) },
		PollDelay:  time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	var out []byte
	deadline := time.Now().Add(3 * time.Second)
	buf := make([]byte, 64)
	for time.Now().Before(deadline) && !strings.Contains(string(out), "hello-from-pty") {
		n, err := c.Read(buf)
		if err != nil && err != io.EOF {
			t.Fatal(err)
		}
		out = append(out, buf[:n]...)
	}
	if string(out) != "hello-from-pty\r\n" {
		t.Fatalf("VT output = %q", out)
	}
	if string(gotFrame) != testHello {
		t.Fatalf("TSP frame = %q", gotFrame)
	}
	if _, err := c.Write([]byte("typed")); err != nil {
		t.Fatal(err)
	}
	if err := c.Resize(90, 30); err != nil {
		t.Fatal(err)
	}
	rpc.mu.Lock()
	defer rpc.mu.Unlock()
	if string(rpc.inputs) != "typed" {
		t.Fatalf("input = %q", rpc.inputs)
	}
	if len(rpc.resizes) != 1 || !strings.Contains(rpc.resizes[0], `"cols":90`) || !strings.Contains(rpc.resizes[0], `"rows":30`) {
		t.Fatalf("resizes = %q", rpc.resizes)
	}
	if c.Offset() != int64(len(raw)) {
		t.Fatalf("offset = %d, want %d", c.Offset(), len(raw))
	}
}

func TestConnContinuesAfterResponseBodyEOF(t *testing.T) {
	chunks := map[string]string{"": "first-", "0": "first-", "6": "second"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := chunks[r.URL.Query().Get("offset")]
		if !ok {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	c, err := NewConn(ConnConfig{
		HTTPClient: srv.Client(),
		FileURL:    srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:    "block-1",
		PollDelay:  time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	type result struct {
		data string
		err  error
	}
	done := make(chan result, 1)
	go func() {
		var out []byte
		buf := make([]byte, 64)
		for len(out) < len("first-second") {
			n, err := c.Read(buf)
			out = append(out, buf[:n]...)
			if err != nil {
				done <- result{string(out), err}
				return
			}
		}
		done <- result{string(out), nil}
	}()
	select {
	case got := <-done:
		if got.err != nil || got.data != "first-second" {
			t.Fatalf("read = %q, err=%v", got.data, got.err)
		}
		if c.Offset() != int64(len("first-second")) {
			t.Fatalf("offset = %d", c.Offset())
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Conn.Read stalled after a response body returned EOF with data")
	}
}
