// SPDX-License-Identifier: Apache-2.0

package term

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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

func TestConnResizeSkipsUnchangedGrid(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	rpc := &fakeRPC{}
	c, err := NewConn(ConnConfig{
		FileURL:   srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:   "block-1",
		RPC:       rpc,
		PollDelay: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	for range 5 {
		if err := c.Resize(90, 30); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.Resize(90, 31); err != nil {
		t.Fatal(err)
	}
	// A later change back to a size already sent must tell the PTY again.
	if err := c.Resize(90, 30); err != nil {
		t.Fatal(err)
	}
	rpc.mu.Lock()
	got := append([]string(nil), rpc.resizes...)
	rpc.mu.Unlock()
	if len(got) != 3 {
		t.Fatalf("resize RPCs = %d %q, want one per changed grid (3)", len(got), got)
	}
	for i, want := range []string{`"cols":90,"rows":30`, `"cols":90,"rows":31`, `"cols":90,"rows":30`} {
		if !strings.Contains(got[i], want) {
			t.Errorf("resize %d = %s, want %s", i, got[i], want)
		}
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

func TestConnRetriesTransientErrorsPreservingOffset(t *testing.T) {
	var mu sync.Mutex
	attempts := 0
	var offsets []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		offset := r.URL.Query().Get("offset")
		mu.Lock()
		attempts++
		n := attempts
		offsets = append(offsets, offset)
		mu.Unlock()
		switch n {
		case 1:
			// A dropped connection before any response bytes.
			panic(http.ErrAbortHandler)
		case 2:
			http.Error(w, "busy", http.StatusServiceUnavailable)
			return
		}
		switch offset {
		case "", "0":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("first-"))
		case "6":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("second"))
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	defer srv.Close()

	c, err := NewConn(ConnConfig{
		HTTPClient:    srv.Client(),
		FileURL:       srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:       "block-1",
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 4 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	var out []byte
	buf := make([]byte, 64)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && len(out) < len("first-second") {
		n, err := c.Read(buf)
		if err != nil && err != io.EOF {
			t.Fatalf("Read: %v", err)
		}
		out = append(out, buf[:n]...)
	}
	if got := string(out); got != "first-second" {
		t.Fatalf("output = %q, want first-second", got)
	}
	if c.Offset() != int64(len("first-second")) {
		t.Fatalf("offset = %d, want %d", c.Offset(), len("first-second"))
	}
	mu.Lock()
	defer mu.Unlock()
	if attempts < 4 {
		t.Fatalf("attempts = %d, want retries before success", attempts)
	}
	if offsets[0] != "0" || offsets[1] != "0" || offsets[2] != "0" {
		t.Fatalf("retry offsets = %v, want 0,0,0", offsets[:3])
	}
	if offsets[3] != "6" {
		t.Fatalf("continuation offset = %q, want 6", offsets[3])
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

type errorBody struct {
	data []byte
	err  error
}

func (b *errorBody) Read(p []byte) (int, error) {
	if len(b.data) > 0 {
		n := copy(p, b.data)
		b.data = b.data[n:]
		return n, nil
	}
	if b.err != nil {
		err := b.err
		b.err = nil
		return 0, err
	}
	return 0, io.EOF
}

func (b *errorBody) Close() error { return nil }

func TestConnRetriesTransientBodyReadError(t *testing.T) {
	var mu sync.Mutex
	attempts := 0
	var offsets []string
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		offset := req.URL.Query().Get("offset")
		mu.Lock()
		attempts++
		offsets = append(offsets, offset)
		n := attempts
		mu.Unlock()
		resp := &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Header:     make(http.Header),
			Request:    req,
		}
		switch {
		case n == 1:
			resp.Body = &errorBody{data: []byte("half-"), err: errors.New("connection reset")}
		case offset == "5":
			resp.Body = &errorBody{data: []byte("half-rest")}
		default:
			resp.StatusCode = http.StatusNoContent
			resp.Status = "204 No Content"
			resp.Body = &errorBody{}
		}
		return resp, nil
	})}

	c, err := NewConn(ConnConfig{
		HTTPClient:    client,
		FileURL:       "http://127.0.0.1:1/wave/file?name=term&zoneid=block-2",
		BlockID:       "block-2",
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 4 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	var out []byte
	buf := make([]byte, 64)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) && len(out) < len("half-half-rest") {
		n, err := c.Read(buf)
		if err != nil && err != io.EOF {
			t.Fatalf("Read: %v", err)
		}
		out = append(out, buf[:n]...)
	}
	if got := string(out); got != "half-half-rest" {
		t.Fatalf("output = %q, want half-half-rest", got)
	}
	if c.Offset() != int64(len("half-half-rest")) {
		t.Fatalf("offset = %d, want %d", c.Offset(), len("half-half-rest"))
	}
	mu.Lock()
	defer mu.Unlock()
	if len(offsets) < 2 || offsets[0] != "0" || offsets[1] != "5" {
		t.Fatalf("offsets = %v, want retry from offset 5", offsets)
	}
}

func TestConnDoesNotRetryClientErrorStatus(t *testing.T) {
	var mu sync.Mutex
	attempts := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		attempts++
		mu.Unlock()
		http.Error(w, "unauthorized", http.StatusUnauthorized)
	}))
	defer srv.Close()

	c, err := NewConn(ConnConfig{
		HTTPClient:    srv.Client(),
		FileURL:       srv.URL + "/wave/file?name=term&zoneid=block-3",
		BlockID:       "block-3",
		PollDelay:     time.Millisecond,
		RetryDelay:    time.Millisecond,
		MaxRetryDelay: 2 * time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()

	buf := make([]byte, 8)
	if _, err := c.Read(buf); err == nil || !strings.Contains(err.Error(), "401") {
		t.Fatalf("Read error = %v, want 401", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if attempts != 1 {
		t.Fatalf("attempts = %d, want 1", attempts)
	}
}

func TestConnCloseInterruptsRetryBackoff(t *testing.T) {
	var mu sync.Mutex
	requests := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		requests++
		mu.Unlock()
		http.Error(w, "busy", http.StatusServiceUnavailable)
	}))
	defer srv.Close()

	c, err := NewConn(ConnConfig{
		HTTPClient:    srv.Client(),
		FileURL:       srv.URL + "/wave/file?name=term&zoneid=block-4",
		BlockID:       "block-4",
		PollDelay:     time.Millisecond,
		RetryDelay:    10 * time.Second,
		MaxRetryDelay: 10 * time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		buf := make([]byte, 8)
		_, err := c.Read(buf)
		done <- err
	}()
	deadline := time.Now().Add(time.Second)
	for {
		mu.Lock()
		n := requests
		mu.Unlock()
		if n > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("Conn.Read never requested the stream")
		}
		time.Sleep(time.Millisecond)
	}
	if err := c.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != io.EOF {
			t.Fatalf("Read after Close = %v, want io.EOF", err)
		}
	case <-time.After(time.Second):
		t.Fatal("Close did not interrupt retry backoff")
	}
}

func TestResizePixelsRecordsCellSize(t *testing.T) {
	type cellReport struct{ cols, rows, w, h int }
	var reports []cellReport
	c := &Conn{cfg: ConnConfig{OnCellSize: func(cols, rows, cellW, cellH int) {
		reports = append(reports, cellReport{cols, rows, cellW, cellH})
	}}}
	if w, h := c.CellSize(); w != 0 || h != 0 {
		t.Fatalf("fresh Conn cell = %dx%d, want 0x0", w, h)
	}
	if err := c.ResizePixels(80, 24, 9, 18); err != nil {
		t.Fatalf("resize pixels: %v", err)
	}
	if len(reports) != 1 || reports[0] != (cellReport{80, 24, 9, 18}) {
		t.Fatalf("cell reports = %+v, want one 80x24 9x18", reports)
	}
	if w, h := c.CellSize(); w != 9 || h != 18 {
		t.Fatalf("Conn cell = %dx%d, want 9x18", w, h)
	}
	// A zero cell (MyGo's no-metrics report) keeps the last real one.
	if err := c.ResizePixels(80, 24, 0, 0); err != nil {
		t.Fatalf("resize pixels without cell: %v", err)
	}
	if w, h := c.CellSize(); w != 9 || h != 18 {
		t.Fatalf("Conn cell after zero report = %dx%d, want 9x18", w, h)
	}
}
