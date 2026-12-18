// SPDX-License-Identifier: Apache-2.0

// Package term bridges Zeta Terminal's wavesrv PTY streams to MyGo's native
// terminal plugin and separates TSP frames from the VT byte stream before
// libghostty-vt sees them.
package term

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"unicode/utf8"
)

const (
	TSPMaxMessageBytes  = 4 * 1024 * 1024
	TSPMaxPendingChunks = 8
	TSPMaxChunkParts    = 256
)

var (
	tspAPC = []byte("tsp;")
	tspOSC = []byte("877;tsp;")
)

// Message is one decoded TSP message payload.
type Message struct {
	Verb   string
	Params map[string]string
	Body   string
}

// RawPayload returns the payload after the TSP marker (verb;params;body).
func (m Message) RawPayload() string {
	var b strings.Builder
	b.WriteString(m.Verb)
	b.WriteByte(';')
	for k, v := range m.Params {
		b.WriteString(k)
		b.WriteByte('=')
		b.WriteString(v)
		b.WriteByte(';')
	}
	b.WriteString(m.Body)
	return b.String()
}

// SplitTSPPayload parses `verb;key=value;...;body` matching protocol.ts.
func SplitTSPPayload(payload string) (Message, bool) {
	semi := strings.IndexByte(payload, ';')
	if semi <= 0 {
		return Message{}, false
	}
	verb := payload[:semi]
	if !(len(verb) == 1 && verb[0] >= 'a' && verb[0] <= 'z') && verb != "t" {
		return Message{}, false
	}
	rest := payload[semi+1:]
	params := map[string]string{}
	for {
		tail, ok := splitParam(rest)
		if !ok {
			break
		}
		params[tail.k] = tail.v
		rest = rest[tail.n:]
	}
	if len(params) == 0 && strings.HasPrefix(rest, ";") {
		rest = rest[1:]
	}
	return Message{Verb: verb, Params: params, Body: rest}, true
}

type paramToken struct {
	k, v string
	n    int
}

func splitParam(s string) (paramToken, bool) {
	i := 0
	for i < len(s) {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' {
			i++
			continue
		}
		break
	}
	if i == 0 || i >= len(s) || s[i] != '=' {
		return paramToken{}, false
	}
	semi := strings.IndexByte(s[i+1:], ';')
	if semi < 0 {
		return paramToken{}, false
	}
	end := i + 1 + semi
	return paramToken{k: s[:i], v: s[i+1 : end], n: end + 1}, true
}

// Parser strips complete TSP messages from a PTY stream and returns all other
// bytes untouched. It handles APC and ConPTY-safe OSC 877 framing, chunked
// messages, arbitrary chunk splits, and bounded buffers.
type Parser struct {
	pending []byte
	chunks  *ChunkReader
}

// NewParser constructs a stream parser.
func NewParser() *Parser {
	return &Parser{chunks: NewChunkReader()}
}

// Reset drops held partial data and pending chunks.
func (p *Parser) Reset() {
	p.pending = p.pending[:0]
	if p.chunks != nil {
		p.chunks.Clear()
	}
}

// Feed accepts one raw PTY chunk. passthrough contains bytes that must reach
// the VT emulator; messages contains complete reassembled TSP payloads.
func (p *Parser) Feed(chunk []byte) (passthrough []byte, messages []Message, dropped int) {
	if len(chunk) == 0 {
		return nil, nil, 0
	}
	buf := make([]byte, 0, len(p.pending)+len(chunk))
	buf = append(buf, p.pending...)
	buf = append(buf, chunk...)
	p.pending = p.pending[:0]
	var out []byte
	i := 0
	for i < len(buf) {
		next := findIntro(buf, i)
		if next < 0 {
			flushEnd := len(buf)
			if buf[flushEnd-1] == 0x1b {
				flushEnd--
			}
			out = append(out, buf[i:flushEnd]...)
			if flushEnd < len(buf) {
				p.pending = append(p.pending, buf[flushEnd:]...)
			}
			i = len(buf)
			break
		}
		start, osc := next, buf[next+1] == ']'
		if start > i {
			out = append(out, buf[i:start]...)
		}
		marker := tspAPC
		if osc {
			marker = tspOSC
		}
		state, consumed := markerState(buf, start+2, marker)
		if state == 0 {
			out = append(out, buf[start:start+2]...)
			i = start + 2
			continue
		}
		if state == 1 {
			p.pending = append(p.pending, buf[start:]...)
			i = len(buf)
			break
		}
		contentStart := start + 2 + len(marker)
		end, termLen := findTerminator(buf, contentStart, osc)
		if end < 0 {
			if len(buf)-start > TSPMaxMessageBytes {
				dropped++
				p.pending = p.pending[:0]
				i = len(buf)
				break
			}
			p.pending = append(p.pending, buf[start:]...)
			i = len(buf)
			break
		}
		if end-start > TSPMaxMessageBytes {
			dropped++
			i = end + termLen
			continue
		}
		payload := string(buf[contentStart:end])
		msg, ok := SplitTSPPayload(payload)
		if !ok {
			dropped++
		} else if msg.Verb == "t" {
			// Protocol test frames are complete as-is.
			messages = append(messages, msg)
		} else if whole, ok := p.chunks.Feed(msg); ok {
			messages = append(messages, whole)
		}
		i = end + termLen
		_ = consumed
	}
	return out, messages, dropped
}

func findIntro(buf []byte, from int) int {
	for i := from; i+1 < len(buf); i++ {
		if buf[i] == 0x1b && (buf[i+1] == '_' || buf[i+1] == ']') {
			return i
		}
	}
	return -1
}

// markerState returns 2 full, 1 partial, 0 none.
func markerState(buf []byte, at int, marker []byte) (int, int) {
	for i := 0; i < len(marker); i++ {
		if at+i >= len(buf) {
			return 1, i
		}
		if buf[at+i] != marker[i] {
			return 0, i
		}
	}
	return 2, len(marker)
}

func findTerminator(buf []byte, from int, osc bool) (int, int) {
	for i := from; i < len(buf); i++ {
		if osc && buf[i] == 0x07 {
			return i, 1
		}
		if buf[i] == 0x1b && i+1 < len(buf) && buf[i+1] == '\\' {
			return i, 2
		}
	}
	return -1, 0
}

type pendingChunk struct {
	verb   string
	params map[string]string
	parts  []string
	bytes  int
	order  []string
}

// ChunkReader reassembles messages carrying c=<id> and m=1 params.
type ChunkReader struct {
	pending map[string]*pendingChunk
	order   []string
}

// NewChunkReader constructs a chunk reassembler.
func NewChunkReader() *ChunkReader {
	return &ChunkReader{pending: make(map[string]*pendingChunk)}
}

// Clear drops all partial chunks.
func (c *ChunkReader) Clear() {
	c.pending = make(map[string]*pendingChunk)
	c.order = nil
}

// Feed processes one message and returns the whole message when complete.
func (c *ChunkReader) Feed(msg Message) (Message, bool) {
	id, hasID := msg.Params["c"]
	if !hasID {
		if msg.Params["m"] == "1" {
			return Message{}, false
		}
		return msg, true
	}
	entry := c.pending[id]
	if entry == nil {
		for len(c.order) >= TSPMaxPendingChunks {
			oldest := c.order[0]
			c.order = c.order[1:]
			delete(c.pending, oldest)
		}
		params := make(map[string]string, len(msg.Params))
		for k, v := range msg.Params {
			if k != "c" && k != "m" {
				params[k] = v
			}
		}
		entry = &pendingChunk{verb: msg.Verb, params: params}
		c.pending[id] = entry
		c.order = append(c.order, id)
	}
	entry.parts = append(entry.parts, msg.Body)
	entry.bytes += len(msg.Body)
	if entry.bytes > TSPMaxMessageBytes || len(entry.parts) > TSPMaxChunkParts {
		delete(c.pending, id)
		c.removeOrder(id)
		return Message{}, false
	}
	if msg.Params["m"] == "1" {
		return Message{}, false
	}
	delete(c.pending, id)
	c.removeOrder(id)
	return Message{Verb: entry.verb, Params: entry.params, Body: strings.Join(entry.parts, "")}, true
}

func (c *ChunkReader) removeOrder(id string) {
	for i, k := range c.order {
		if k == id {
			c.order = append(c.order[:i], c.order[i+1:]...)
			return
		}
	}
}

// MarshalJSON helper for tests/helpers.
func (m Message) MarshalPayload() string {
	if len(m.Params) == 0 {
		return m.Verb + ";" + m.Body
	}
	var b bytes.Buffer
	b.WriteString(m.Verb)
	b.WriteByte(';')
	for k, v := range m.Params {
		b.WriteString(k)
		b.WriteByte('=')
		b.WriteString(v)
		b.WriteByte(';')
	}
	b.WriteString(m.Body)
	return b.String()
}

// EncodeFrame encodes a message using APC or OSC framing; used by tests and
// simple local replies.
func EncodeFrame(verb string, body json.RawMessage, params map[string]string, osc bool) string {
	var b strings.Builder
	if osc {
		b.WriteString("\x1b]877;tsp;")
	} else {
		b.WriteString("\x1b_tsp;")
	}
	b.WriteString(verb)
	b.WriteByte(';')
	for k, v := range params {
		b.WriteString(k)
		b.WriteByte('=')
		b.WriteString(v)
		b.WriteByte(';')
	}
	b.Write(body)
	if osc {
		b.WriteByte('\a')
	} else {
		b.WriteString("\x1b\\")
	}
	return b.String()
}

// ValidUTF8 reports whether a byte slice is valid UTF-8; helpers for callers
// normalizing terminal text.
func ValidUTF8(b []byte) bool { return utf8.Valid(b) }

// ErrOversizedFrame is returned by callers that prefer an error for oversized
// TSP frames instead of silently dropping them.
var ErrOversizedFrame = errors.New("TSP frame exceeds limit")
