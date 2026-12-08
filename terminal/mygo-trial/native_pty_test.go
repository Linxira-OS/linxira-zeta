// SPDX-License-Identifier: Apache-2.0

package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	myterm "github.com/egoist/mygo/plugins/terminal"
)

// The test connection never creates, stops, or changes the identity of a backend block.
type nativeTestConn struct {
	ctx     context.Context
	cancel  context.CancelFunc
	client  *http.Client
	origin  string
	fileURL string
	offset  int64
	read    io.ReadCloser
	input   func(map[string]any) error
	resized chan error
	tsp     nativeTSP
	frames  chan string
	vt      []byte
	raw     [4096]byte
}

func (c *nativeTestConn) Read(p []byte) (int, error) {
	if len(c.vt) != 0 {
		n := copy(p, c.vt)
		c.vt = c.vt[n:]
		return n, nil
	}
	tick := time.NewTicker(30 * time.Millisecond)
	defer tick.Stop()
	for {
		if c.read == nil {
			req, err := http.NewRequestWithContext(c.ctx, http.MethodGet,
				c.fileURL+"&offset="+strconv.FormatInt(c.offset, 10), nil)
			if err != nil {
				return 0, err
			}
			req.Header.Set("Origin", c.origin)
			resp, err := c.client.Do(req)
			if err != nil {
				return 0, err
			}
			if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
				resp.Body.Close()
				return 0, fmt.Errorf("read native terminal bytes: %s", resp.Status)
			}
			c.read = resp.Body
		}
		n, err := c.read.Read(c.raw[:])
		c.offset += int64(n)
		if err != nil {
			c.read.Close()
			c.read = nil
		}
		if err != nil && err != io.EOF {
			return 0, err
		}
		if n != 0 {
			vt, err := c.tsp.separate(c.vt[:0], c.raw[:n])
			if err != nil {
				return 0, err
			}
			copied := copy(p, vt)
			c.vt = vt[:0]
			if copied < len(vt) {
				c.vt = vt[copied:]
			}
			if copied != 0 {
				return copied, nil
			}
			continue
		}
		select {
		case <-c.ctx.Done():
			return 0, c.ctx.Err()
		case <-tick.C:
		}
	}
}

func (c *nativeTestConn) Write(p []byte) (int, error) {
	if err := c.input(map[string]any{"inputdata64": base64.StdEncoding.EncodeToString(p)}); err != nil {
		return 0, err
	}
	return len(p), nil
}

func (c *nativeTestConn) Resize(cols, rows int) error {
	err := c.input(map[string]any{"termsize": map[string]int{"cols": cols, "rows": rows}})
	select {
	case c.resized <- err:
	default:
	}
	return err
}

func (c *nativeTestConn) Close() error {
	c.cancel()
	return nil
}

func testNativePTY(t *testing.T, ctx context.Context, client *http.Client, origin, fileURL, blockID, input string, rpc func(string, map[string]any) error) {
	t.Helper()
	attach := func() (*myterm.Terminal, *nativeTestConn) {
		t.Helper()
		readCtx, cancel := context.WithCancel(ctx)
		conn := &nativeTestConn{
			ctx: readCtx, cancel: cancel, client: client, origin: origin, fileURL: fileURL,
			resized: make(chan error, 1),
			frames:  make(chan string, 1),
			input: func(data map[string]any) error {
				data["blockid"] = blockID
				return rpc("controllerinput", data)
			},
		}
		conn.tsp.onFrame = func(frame []byte) {
			select {
			case conn.frames <- string(frame):
			default:
			}
		}
		term, err := myterm.New(myterm.Options{Conn: conn, NoClipboardWrite: true, NoExitMessage: true})
		if err != nil {
			cancel()
			t.Fatal(err)
		}
		return term, conn
	}
	waitText := func(term *myterm.Terminal, want string) {
		t.Helper()
		tick := time.NewTicker(25 * time.Millisecond)
		defer tick.Stop()
		for {
			if text := term.Text(); strings.Contains(text, want) {
				return
			}
			select {
			case <-ctx.Done():
				t.Fatalf("native screen missing %q: %q", want, term.Text())
			case <-tick.C:
			}
		}
	}
	first, conn := attach()
	defer first.Close()
	select {
	case frame := <-conn.frames:
		if frame != nativeHello {
			t.Fatalf("pre-VT frame = %q, want %q", frame, nativeHello)
		}
	case <-ctx.Done():
		t.Fatal("PTY TSP hello was not routed before VT")
	}
	waitText(first, "zeta-pty-ready")
	if strings.Contains(first.Text(), "native-fixture") {
		t.Fatal("TSP payload reached native terminal text")
	}
	first.Resize(76, 21)
	select {
	case err := <-conn.resized:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("resize did not reach the existing block")
	}
	first.Paste(strings.TrimRight(input, "\r\n"))
	first.Send([]byte(input[len("round-trip"):]))
	waitText(first, "zeta-pty-result:round-trip")
	waitText(first, "zeta-pty-size:76x21")
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	second, _ := attach()
	defer second.Close()
	waitText(second, "zeta-pty-result:round-trip")
	second.Send([]byte("same-block" + input[len("round-trip"):]))
	waitText(second, "zeta-pty-resumed:round-trip/same-block")
}
