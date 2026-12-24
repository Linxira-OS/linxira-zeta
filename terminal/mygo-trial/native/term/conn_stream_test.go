// SPDX-License-Identifier: Apache-2.0

package term

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"
)

// waveFileFixture mimics wavesrv's `/wave/file` handler, including the
// X-ZoneFileInfo header and the truncated (>size) offset response.
type waveFileFixture struct {
	mu       sync.Mutex
	data     []byte
	circular bool
	maxSize  int64
	offsets  []int64
}

func (f *waveFileFixture) setData(data []byte) {
	f.mu.Lock()
	f.data = append([]byte(nil), data...)
	f.mu.Unlock()
}

func (f *waveFileFixture) requestOffsets() []int64 {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]int64(nil), f.offsets...)
}

func (f *waveFileFixture) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	offset, _ := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	f.mu.Lock()
	data := append([]byte(nil), f.data...)
	circular, maxSize := f.circular, f.maxSize
	f.offsets = append(f.offsets, offset)
	f.mu.Unlock()

	info := waveFileInfo{Size: int64(len(data))}
	info.Opts.Circular = circular
	info.Opts.MaxSize = maxSize
	payload, _ := json.Marshal(info)
	w.Header().Set(WaveZoneFileInfoHeaderKey, base64.StdEncoding.EncodeToString(payload))
	w.Header().Set("Content-Type", "application/octet-stream")

	start := info.startOffset(offset)
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size-start, 10))
	w.WriteHeader(http.StatusOK)
	if start >= info.Size {
		return
	}
	_, _ = w.Write(data[start:])
}

func newQuietStreamServer(t *testing.T, handler http.Handler) *httptest.Server {
	t.Helper()
	srv := httptest.NewUnstartedServer(handler)
	// A past-the-end response carries a negative Content-Length, which Go's
	// HTTP stack reports; the server log is noise for these tests.
	srv.Config.ErrorLog = log.New(io.Discard, "", 0)
	srv.Start()
	t.Cleanup(srv.Close)
	return srv
}

func newStreamTestConn(t *testing.T, srv *httptest.Server) *Conn {
	t.Helper()
	c, err := NewConn(ConnConfig{
		HTTPClient:      srv.Client(),
		FileURL:         srv.URL + "/wave/file?name=term&zoneid=block-1",
		BlockID:         "block-1",
		PollDelay:       time.Millisecond,
		InputRetryDelay: time.Millisecond,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func waitForStream(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func readStreamBytes(t *testing.T, c *Conn, want int) string {
	t.Helper()
	out := make([]byte, 0, want)
	buf := make([]byte, 64)
	for len(out) < want {
		n, err := c.Read(buf)
		out = append(out, buf[:n]...)
		if err != nil {
			t.Fatalf("Read after %q: %v", out, err)
		}
	}
	return string(out[:want])
}

// TestConnFollowsServerDataStart pins the offset resync: when a circular block
// file has trimmed its head, wavesrv starts delivering at DataStartIdx, not at
// the requested offset. The connection must continue after the bytes the
// server actually delivered instead of re-requesting the trimmed range.
func TestConnFollowsServerDataStart(t *testing.T) {
	fixture := &waveFileFixture{data: []byte("0123456789"), circular: true, maxSize: 5}
	srv := newQuietStreamServer(t, fixture)
	c := newStreamTestConn(t, srv)

	if got := readStreamBytes(t, c, 5); got != "56789" {
		t.Fatalf("delivered %q, want the server's DataStartIdx slice %q", got, "56789")
	}
	if got := c.Offset(); got != 10 {
		t.Fatalf("offset after delivery = %d, want 10 (DataStartIdx 5 + 5 bytes)", got)
	}

	// The next request must continue at the delivered end, never re-request
	// offset 5 (which would deliver the same bytes again).
	go func() {
		_, _ = c.Read(make([]byte, 64))
	}()
	waitForStream(t, "a request at the delivered end", func() bool {
		offsets := fixture.requestOffsets()
		return len(offsets) >= 2 && offsets[len(offsets)-1] == 10
	})
	for _, offset := range fixture.requestOffsets() {
		if offset == 5 {
			t.Fatalf("requested the already-delivered offset 5: %v", fixture.requestOffsets())
		}
	}
}

// TestConnRewindsOnceWhenStreamTruncates pins the truncation path: a restarted
// block file shrinks below the read offset, so wavesrv reports start>size and
// sends no body. The connection must retry from 0 once, not poll the dead
// offset; the surviving bytes are delivered exactly once.
func TestConnRewindsOnceWhenStreamTruncates(t *testing.T) {
	fixture := &waveFileFixture{data: []byte("0123456789")}
	srv := newQuietStreamServer(t, fixture)
	c := newStreamTestConn(t, srv)

	if got := readStreamBytes(t, c, 10); got != "0123456789" {
		t.Fatalf("initial stream = %q", got)
	}
	if got := c.Offset(); got != 10 {
		t.Fatalf("initial offset = %d, want 10", got)
	}

	fixture.setData([]byte("012"))
	fixture.mu.Lock()
	from := len(fixture.offsets)
	fixture.mu.Unlock()

	var mu sync.Mutex
	var delivered []byte
	go func() {
		buf := make([]byte, 64)
		for {
			n, err := c.Read(buf)
			if n > 0 {
				mu.Lock()
				delivered = append(delivered, buf[:n]...)
				mu.Unlock()
			}
			if err != nil {
				return
			}
		}
	}()
	waitForStream(t, "the truncated file's surviving bytes", func() bool {
		mu.Lock()
		got := string(delivered)
		mu.Unlock()
		return got == "012" && c.Offset() == 3
	})

	// Leave the poll loop room to misbehave before checking it did not.
	time.Sleep(50 * time.Millisecond)
	offsets := fixture.requestOffsets()[from:]
	if len(offsets) < 2 || offsets[0] != 10 {
		t.Fatalf("after truncation requests = %v, want offset 10 then a rewind to 0", offsets)
	}
	rewind := -1
	for i, offset := range offsets {
		if offset == 0 {
			rewind = i
			break
		}
	}
	if rewind < 0 {
		t.Fatalf("truncated stream was never retried from 0: %v", offsets)
	}
	for _, offset := range offsets[rewind+1:] {
		if offset == 10 {
			t.Fatalf("kept polling the truncated offset after rewinding: %v", offsets)
		}
	}

	mu.Lock()
	got := string(delivered)
	mu.Unlock()
	if got != "012" {
		t.Fatalf("truncated stream delivered %q, want %q once", got, "012")
	}
}
