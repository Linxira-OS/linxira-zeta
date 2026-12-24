// SPDX-License-Identifier: Apache-2.0

package term

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// RPC is the subset of the wavesrv RPC client the PTY connection needs.
type RPC interface {
	ControllerInput(ctx context.Context, blockID string, input []byte) error
	ControllerInputRaw(ctx context.Context, blockID string, extra map[string]any) error
}

// ConnConfig configures a wavesrv PTY connection.
type ConnConfig struct {
	// HTTPClient streams `/wave/file?name=term&zoneid=<blockID>&offset=N`.
	HTTPClient *http.Client
	// FileURL is the wavesrv term file endpoint including name and zoneid.
	FileURL string
	// Header carries backend auth (X-AuthKey) on file requests.
	Header http.Header
	// BlockID is the wavesrv block id.
	BlockID string
	// RPC sends controllerinput/resize calls.
	RPC RPC
	// OnTSPFrame receives each complete TSP message payload synchronously
	// before VT sees it. The callback must not retain the slice.
	OnTSPFrame func([]byte)
	// Filter optionally replaces the built-in TSP splitter: it receives raw
	// PTY bytes and returns only the bytes VT should see (for example
	// tsp.Host.Accept). When set, OnTSPFrame is not called. OSC 7 reports are
	// stripped before Filter is called.
	Filter func([]byte) []byte
	// OnCwd receives each distinct working directory reported by OSC 7 on the
	// PTY stream. It is called synchronously from Read on the read goroutine.
	OnCwd func(string)
	// OnNotification receives desktop notifications carried by OSC 9 or
	// OSC 99 sequences. It is called synchronously from Read on the read
	// goroutine; the host must marshal UI work to its main thread.
	OnNotification func(Notification)
	// PollDelay is the pause after an empty/EOF file stream response.
	PollDelay time.Duration
	// RetryDelay is the initial backoff after a transient stream error.
	// Zero uses 100ms.
	RetryDelay time.Duration
	// MaxRetryDelay caps the retry backoff. Zero uses 2s.
	MaxRetryDelay time.Duration
	// Context bounds the connection; nil uses context.Background().
	Context context.Context
}

// Conn bridges a MyGo terminal to an existing wavesrv PTY block. It never
// creates a second PTY and preserves block identity across reattachment.
type Conn struct {
	cfg    ConnConfig
	ctx    context.Context
	cancel context.CancelFunc

	parser *Parser
	osc7   *OSC7Scanner
	notify *OSCNotifyScanner

	mu      sync.Mutex
	offset  int64
	read    io.ReadCloser
	vt      []byte
	closed  bool
	lastCwd string
	raw     [8192]byte

	// sizeMu guards the last grid told to wavesrv, so an unchanged size
	// never sends a second termsize (and SIGWINCH) to the PTY.
	sizeMu             sync.Mutex
	sentCols, sentRows int

	// backoff is the next transient-error wait; zero starts at RetryDelay.
	backoff time.Duration
}

// NewConn validates cfg and returns a PTY connection.
func NewConn(cfg ConnConfig) (*Conn, error) {
	if strings.TrimSpace(cfg.FileURL) == "" {
		return nil, errors.New("term: FileURL is required")
	}
	if strings.TrimSpace(cfg.BlockID) == "" {
		return nil, errors.New("term: BlockID is required")
	}
	u, err := url.Parse(cfg.FileURL)
	if err != nil || u.Scheme != "http" || u.Host == "" {
		return nil, fmt.Errorf("term: invalid FileURL %q", cfg.FileURL)
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Transport: &http.Transport{Proxy: nil}}
	}
	if cfg.PollDelay <= 0 {
		cfg.PollDelay = 25 * time.Millisecond
	}
	if cfg.RetryDelay <= 0 {
		cfg.RetryDelay = 100 * time.Millisecond
	}
	if cfg.MaxRetryDelay <= 0 {
		cfg.MaxRetryDelay = 2 * time.Second
	}
	if cfg.MaxRetryDelay < cfg.RetryDelay {
		cfg.MaxRetryDelay = cfg.RetryDelay
	}
	ctx := cfg.Context
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithCancel(ctx)
	c := &Conn{cfg: cfg, ctx: ctx, cancel: cancel, parser: NewParser(), osc7: NewOSC7Scanner(), notify: NewOSCNotifyScanner()}
	c.osc7.OnCwd = c.emitCwd
	c.notify.OnNotify = cfg.OnNotification
	if cfg.Filter == nil {
		c.parser.OnCwd = c.emitCwd
	} else {
		c.parser.OnCwd = nil
	}
	return c, nil
}

// emitCwd dedupes OSC 7 reports for the connection before invoking OnCwd.
func (c *Conn) emitCwd(cwd string) {
	if cwd == "" || c.cfg.OnCwd == nil {
		return
	}
	c.mu.Lock()
	if c.lastCwd == cwd {
		c.mu.Unlock()
		return
	}
	c.lastCwd = cwd
	c.mu.Unlock()
	c.cfg.OnCwd(cwd)
}

// Offset returns the next byte offset in the block's term stream.
func (c *Conn) Offset() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.offset
}

// SetOffset reattaches at a new stream offset. It closes any active stream
// response so the next Read requests the new offset.
func (c *Conn) SetOffset(offset int64) {
	if offset < 0 {
		offset = 0
	}
	c.mu.Lock()
	c.offset = offset
	c.closeReadLocked()
	c.vt = nil
	c.parser.Reset()
	if c.osc7 != nil {
		c.osc7.Reset()
	}
	if c.notify != nil {
		c.notify.Reset()
	}
	c.lastCwd = ""
	c.backoff = 0
	c.mu.Unlock()
}

func (c *Conn) closeReadLocked() {
	if c.read != nil {
		_ = c.read.Close()
		c.read = nil
	}
}

func (c *Conn) nextRequest(offset int64) (*http.Request, error) {
	u, err := url.Parse(c.cfg.FileURL)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("offset", strconv.FormatInt(offset, 10))
	u.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(c.ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	for k, vals := range c.cfg.Header {
		for _, v := range vals {
			req.Header.Add(k, v)
		}
	}
	return req, nil
}

// Read returns VT bytes for the terminal after removing TSP frames. It
// transparently reopens the wavesrv file stream to continue at the same offset.
// Transient stream errors are retried with exponential backoff while keeping
// the offset of the last byte the terminal received.
func (c *Conn) Read(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	for {
		c.mu.Lock()
		if c.closed {
			c.mu.Unlock()
			return 0, io.EOF
		}
		if len(c.vt) > 0 {
			n := copy(p, c.vt)
			c.vt = c.vt[n:]
			c.mu.Unlock()
			return n, nil
		}
		read := c.read
		offset := c.offset
		if read == nil {
			req, err := c.nextRequest(offset)
			if err != nil {
				c.mu.Unlock()
				return 0, err
			}
			client := c.cfg.HTTPClient
			c.mu.Unlock()
			resp, err := client.Do(req)
			if err != nil {
				if c.ctx.Err() != nil {
					return 0, c.contextError()
				}
				if waitErr := c.waitTransient(); waitErr != nil {
					return 0, waitErr
				}
				continue
			}
			if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusNoContent {
				resp.Body.Close()
				if RetryableStreamStatus(resp.StatusCode) {
					if waitErr := c.waitTransient(); waitErr != nil {
						return 0, waitErr
					}
					continue
				}
				return 0, fmt.Errorf("term: read stream: %s", resp.Status)
			}
			if resp.StatusCode == http.StatusNoContent {
				resp.Body.Close()
				c.resetBackoff()
				if err := c.waitPoll(); err != nil {
					return 0, err
				}
				continue
			}
			c.mu.Lock()
			if c.closed {
				c.mu.Unlock()
				resp.Body.Close()
				return 0, io.EOF
			}
			c.read = resp.Body
			c.mu.Unlock()
			continue
		}
		c.mu.Unlock()
		n, err := read.Read(c.raw[:])
		if n > 0 {
			raw := c.raw[:n]
			if c.notify != nil {
				raw = c.notify.Feed(raw)
			}
			var vt []byte
			if c.cfg.Filter != nil {
				stripped := c.osc7.Feed(raw)
				if len(stripped) > 0 {
					vt = c.cfg.Filter(stripped)
				}
			} else {
				var frames []Message
				vt, frames, _ = c.parser.Feed(raw)
				for _, frame := range frames {
					if c.cfg.OnTSPFrame != nil {
						c.cfg.OnTSPFrame([]byte(frame.RawPayload()))
					}
				}
			}
			c.mu.Lock()
			c.offset = offset + int64(n)
			c.mu.Unlock()
			c.resetBackoff()
			if len(vt) > 0 {
				c.mu.Lock()
				c.vt = append(c.vt, vt...)
				c.mu.Unlock()
			}
			if err != nil {
				// The response body is done; close it now so the next read
				// reopens at the saved offset instead of reading a body that
				// already returned io.EOF.
				c.mu.Lock()
				c.closeReadLocked()
				c.mu.Unlock()
				if c.ctx.Err() != nil {
					return 0, c.contextError()
				}
				// An EOF after data means this response ended; the next loop
				// returns vt and the next Read reopens at the saved offset. A
				// non-EOF read error is transient: the offset already includes
				// n bytes, and the next Read retries there.
			}
			continue
		}
		if err != nil {
			c.mu.Lock()
			c.closeReadLocked()
			c.mu.Unlock()
			if c.ctx.Err() != nil {
				return 0, c.contextError()
			}
			if err == io.EOF {
				// EOF means this stream response ended; reopen at the saved offset.
				c.resetBackoff()
				if waitErr := c.waitPoll(); waitErr != nil {
					return 0, waitErr
				}
				continue
			}
			// Body read errors are transient; retry from the same offset.
			if waitErr := c.waitTransient(); waitErr != nil {
				return 0, waitErr
			}
			continue
		}
		if n == 0 {
			if waitErr := c.waitPoll(); waitErr != nil {
				return 0, waitErr
			}
		}
	}
}

// RetryableStreamStatus reports whether a `/wave/file` HTTP status is
// transient and worth retrying from the same offset.
func RetryableStreamStatus(code int) bool {
	return code == http.StatusRequestTimeout || code == http.StatusTooEarly ||
		code == http.StatusTooManyRequests || (code >= 500 && code <= 599)
}

func (c *Conn) contextError() error {
	c.mu.Lock()
	closed := c.closed
	c.mu.Unlock()
	if closed {
		return io.EOF
	}
	return c.ctx.Err()
}

// waitTransient sleeps for the next exponential backoff step, interrupting on
// close or context cancellation.
func (c *Conn) waitTransient() error {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return io.EOF
	}
	if c.backoff <= 0 {
		c.backoff = c.cfg.RetryDelay
	} else if c.backoff > c.cfg.MaxRetryDelay/2 {
		c.backoff = c.cfg.MaxRetryDelay
	} else {
		c.backoff *= 2
	}
	if c.backoff > c.cfg.MaxRetryDelay {
		c.backoff = c.cfg.MaxRetryDelay
	}
	delay := c.backoff
	c.mu.Unlock()
	t := time.NewTimer(delay)
	defer t.Stop()
	select {
	case <-c.ctx.Done():
		return c.contextError()
	case <-t.C:
		return nil
	}
}

func (c *Conn) resetBackoff() {
	c.mu.Lock()
	c.backoff = 0
	c.mu.Unlock()
}

func (c *Conn) waitPoll() error {
	t := time.NewTimer(c.cfg.PollDelay)
	defer t.Stop()
	select {
	case <-c.ctx.Done():
		return c.ctx.Err()
	case <-t.C:
		return nil
	}
}

// Write sends terminal input to the wavesrv terminal controller.
func (c *Conn) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if c.cfg.RPC == nil {
		return 0, errors.New("term: no RPC client configured")
	}
	ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
	defer cancel()
	if err := c.cfg.RPC.ControllerInput(ctx, c.cfg.BlockID, p); err != nil {
		return 0, err
	}
	return len(p), nil
}

// Resize tells wavesrv/PTY the new grid size. MyGo calls this via its Conn
// optional interface when the native view is sized or resized.
func (c *Conn) Resize(cols, rows int) error {
	if cols <= 0 || rows <= 0 {
		return fmt.Errorf("term: invalid size %dx%d", cols, rows)
	}
	if c.cfg.RPC == nil {
		return nil
	}
	c.sizeMu.Lock()
	if c.sentCols == cols && c.sentRows == rows {
		c.sizeMu.Unlock()
		return nil
	}
	c.sentCols, c.sentRows = cols, rows
	c.sizeMu.Unlock()
	ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
	defer cancel()
	return c.cfg.RPC.ControllerInputRaw(ctx, c.cfg.BlockID, map[string]any{
		"termsize": map[string]int{"rows": rows, "cols": cols},
	})
}

// ResizePixels implements MyGo's optional pixel-aware resize interface.
func (c *Conn) ResizePixels(cols, rows, cellW, cellH int) error {
	return c.Resize(cols, rows)
}

// Close stops reads and releases the stream.
func (c *Conn) Close() error {
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return nil
	}
	c.closed = true
	c.closeReadLocked()
	c.mu.Unlock()
	c.cancel()
	return nil
}
