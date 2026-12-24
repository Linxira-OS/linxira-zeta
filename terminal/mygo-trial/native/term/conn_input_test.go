// SPDX-License-Identifier: Apache-2.0

package term

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// flakyInputRPC fails a configurable number of input calls before accepting
// them, mimicking a controller that does not exist yet or a transient RPC
// failure.
type flakyInputRPC struct {
	mu       sync.Mutex
	failures int
	calls    int
	inputs   []string
}

func (f *flakyInputRPC) ControllerInput(_ context.Context, _ string, input []byte) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.failures > 0 {
		f.failures--
		return errors.New("no shell input chan")
	}
	f.inputs = append(f.inputs, string(input))
	return nil
}

func (f *flakyInputRPC) ControllerInputRaw(context.Context, string, map[string]any) error {
	return nil
}

func (f *flakyInputRPC) snapshot() (calls int, inputs []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls, append([]string(nil), f.inputs...)
}

func (f *flakyInputRPC) setFailures(n int) {
	f.mu.Lock()
	f.failures = n
	f.mu.Unlock()
}

func newInputTestConn(t *testing.T, srv *httptest.Server, rpc RPC) *Conn {
	t.Helper()
	c, err := NewConn(ConnConfig{
		HTTPClient:      srv.Client(),
		FileURL:         srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:         "block-1",
		RPC:             rpc,
		PollDelay:       time.Millisecond,
		InputRetryDelay: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func emptyStreamServer(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// TestConnWriteRetriesBuffersAndFlushes pins the input contract MyGo depends
// on: an input RPC failure must never reach the caller (its queue closes for
// good on the first error), the typed bytes must survive in order, and the
// next successful write must flush them.
func TestConnWriteRetriesBuffersAndFlushes(t *testing.T) {
	rpc := &flakyInputRPC{failures: 4}
	c := newInputTestConn(t, emptyStreamServer(t), rpc)

	if n, err := c.Write([]byte("a")); err != nil || n != 1 {
		t.Fatalf("Write while the controller failed = %d, %v; want 1, nil", n, err)
	}
	calls, inputs := rpc.snapshot()
	if calls != 4 {
		t.Fatalf("input attempts = %d, want an initial try plus 3 retries", calls)
	}
	if len(inputs) != 0 {
		t.Fatalf("failed input was delivered: %q", inputs)
	}
	if n, err := c.Write([]byte("b")); err != nil || n != 1 {
		t.Fatalf("second Write = %d, %v", n, err)
	}
	if _, inputs = rpc.snapshot(); len(inputs) != 1 || inputs[0] != "ab" {
		t.Fatalf("flushed input = %q, want one ordered %q", inputs, "ab")
	}

	// The retry buffer is bounded: a flood while the controller is gone keeps
	// only the newest maxPendingInput bytes, and the next write flushes them.
	rpc.setFailures(4)
	flood := bytes.Repeat([]byte("x"), maxPendingInput+100)
	if _, err := c.Write(flood); err != nil {
		t.Fatalf("flooded Write surfaced %v", err)
	}
	rpc.setFailures(0)
	if _, err := c.Write([]byte("z")); err != nil {
		t.Fatalf("flush after flood surfaced %v", err)
	}
	_, inputs = rpc.snapshot()
	last := inputs[len(inputs)-1]
	if len(last) != maxPendingInput+1 || !strings.HasSuffix(last, "z") {
		t.Fatalf("buffered flood flushed %d bytes ending %q, want %d ending z", len(last), last[max(0, len(last)-8):], maxPendingInput+1)
	}
	if !bytes.HasPrefix([]byte(last), flood[len(flood)-maxPendingInput:]) {
		t.Fatal("flood buffer is not the newest bytes (drop-oldest)")
	}
}

// TestConnFlushesBufferedInputOnStreamOutput pins the poll-loop flush: bytes
// typed before the controller existed must reach the shell once the stream
// proves the controller is alive, even if the user types nothing else.
func TestConnFlushesBufferedInputOnStreamOutput(t *testing.T) {
	var served bool
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		first := !served
		served = true
		mu.Unlock()
		if first {
			w.Header().Set("Content-Length", "5")
			_, _ = w.Write([]byte("ready"))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(srv.Close)

	rpc := &flakyInputRPC{failures: 4}
	c := newInputTestConn(t, srv, rpc)
	if _, err := c.Write([]byte("a")); err != nil {
		t.Fatalf("Write before output = %v", err)
	}
	if _, inputs := rpc.snapshot(); len(inputs) != 0 {
		t.Fatalf("input delivered before the controller existed: %q", inputs)
	}
	go func() {
		buf := make([]byte, 64)
		for {
			if _, err := c.Read(buf); err != nil {
				return
			}
		}
	}()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, inputs := rpc.snapshot(); len(inputs) == 1 && inputs[0] == "a" {
			return
		}
		time.Sleep(time.Millisecond)
	}
	_, inputs := rpc.snapshot()
	t.Fatalf("buffered input never flushed after stream output: %q", inputs)
}

// TestConnWriteErrorsOnlyWhenConnectionEnds pins the failure boundary: only a
// cancelled context or closed connection fails a write; RPC errors are
// buffered instead.
func TestConnWriteErrorsOnlyWhenConnectionEnds(t *testing.T) {
	srv := emptyStreamServer(t)
	rpc := &flakyInputRPC{failures: 1 << 20}

	ctx, cancel := context.WithCancel(context.Background())
	c, err := NewConn(ConnConfig{
		HTTPClient:      srv.Client(),
		FileURL:         srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:         "block-1",
		RPC:             rpc,
		Context:         ctx,
		PollDelay:       time.Millisecond,
		InputRetryDelay: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	cancel()
	if _, err := c.Write([]byte("x")); err == nil {
		t.Fatal("Write with a cancelled context returned nil error")
	}

	closed := newInputTestConn(t, srv, rpc)
	_ = closed.Close()
	if _, err := closed.Write([]byte("x")); err == nil {
		t.Fatal("Write on a closed connection returned nil error")
	}
}
