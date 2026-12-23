// SPDX-License-Identifier: Apache-2.0

// Package term bridges Zeta Terminal's wavesrv PTY streams to MyGo's native
// terminal plugin and separates TSP frames from the VT byte stream before
// libghostty-vt sees them.
package term

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path"
	"runtime"
	"strings"
	"unicode/utf8"
)

const (
	TSPMaxMessageBytes  = 4 * 1024 * 1024
	TSPMaxPendingChunks = 8
	TSPMaxChunkParts    = 256
	// OSC7MaxBytes bounds an OSC 7 URI payload (the bytes after `ESC ] 7 ;`
	// and before the terminator), matching the frontend handler's 1024-byte
	// limit so a runaway payload cannot grow the parser's buffer.
	OSC7MaxBytes = 1024
)

var (
	tspAPC = []byte("tsp;")
	tspOSC = []byte("877;tsp;")
	// osc7Intro is the OSC 7 introducer: ESC ] 7 ;
	osc7Intro = []byte{0x1b, ']', '7', ';'}
)

// OSC7Scanner strips OSC 7 working-directory reports (`ESC ] 7 ; URI BEL|ST`)
// from a raw byte stream across arbitrary chunk splits. Other escape sequences
// (including TSP APC frames and OSC 877 frames) pass through byte-for-byte.
// Valid reports are decoded with ParseOSC7Path and delivered once per distinct
// path through OnCwd.
type OSC7Scanner struct {
	// OnCwd receives each distinct decoded path. The callback runs
	// synchronously from Feed.
	OnCwd func(string)

	prefixLen  int // partial osc7Intro matched while idle (0..3)
	inOSC7     bool
	payload    []byte
	dropping   bool // payload exceeded OSC7MaxBytes; discard until terminator
	escPending bool // ESC consumed in OSC7 payload; next byte may complete ST
	lastCwd    string
}

// NewOSC7Scanner constructs an OSC 7 stream scanner.
func NewOSC7Scanner() *OSC7Scanner {
	return &OSC7Scanner{}
}

// Reset drops partial state and the dedupe cache.
func (s *OSC7Scanner) Reset() {
	s.prefixLen = 0
	s.inOSC7 = false
	s.payload = s.payload[:0]
	s.dropping = false
	s.escPending = false
	s.lastCwd = ""
}

// Feed consumes one raw chunk and returns the bytes that should reach the VT
// emulator. Complete OSC 7 sequences are removed regardless of whether their
// URI decodes, matching the frontend's ownership of OSC 7.
func (s *OSC7Scanner) Feed(chunk []byte) []byte {
	if len(chunk) == 0 {
		return nil
	}
	if s.prefixLen == 0 && !s.inOSC7 && !s.escPending &&
		!bytes.Contains(chunk, osc7Intro) && !hasOSC7PrefixSuffix(chunk) {
		return chunk
	}
	out := make([]byte, 0, len(chunk))
	for _, b := range chunk {
		if !s.inOSC7 {
			if s.prefixLen > 0 {
				if b == osc7Intro[s.prefixLen] {
					s.prefixLen++
					if s.prefixLen == len(osc7Intro) {
						s.prefixLen = 0
						s.inOSC7 = true
						s.payload = s.payload[:0]
						s.dropping = false
						s.escPending = false
					}
					continue
				}
				out = append(out, osc7Intro[:s.prefixLen]...)
				s.prefixLen = 0
			}
			if b == osc7Intro[0] {
				s.prefixLen = 1
				continue
			}
			out = append(out, b)
			continue
		}
		if s.escPending {
			s.escPending = false
			if b == '\\' {
				s.finishOSC7()
				continue
			}
			if !s.dropping {
				s.appendPayload(0x1b)
			}
		}
		if b == 0x07 {
			s.finishOSC7()
			continue
		}
		if b == 0x1b {
			s.escPending = true
			continue
		}
		if s.dropping {
			continue
		}
		s.appendPayload(b)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func (s *OSC7Scanner) appendPayload(b byte) {
	if len(s.payload) >= OSC7MaxBytes {
		s.dropping = true
		s.payload = s.payload[:0]
		return
	}
	s.payload = append(s.payload, b)
}

func (s *OSC7Scanner) finishOSC7() {
	dropping := s.dropping
	payload := string(s.payload)
	s.inOSC7 = false
	s.payload = s.payload[:0]
	s.dropping = false
	s.escPending = false
	if dropping {
		return
	}
	cwd, ok := ParseOSC7Path(payload)
	if !ok || cwd == "" || cwd == s.lastCwd {
		return
	}
	s.lastCwd = cwd
	if s.OnCwd != nil {
		s.OnCwd(cwd)
	}
}

// hasOSC7PrefixSuffix reports whether chunk ends with a proper prefix of the
// OSC 7 introducer (ESC, ESC ], or ESC ] 7), which may complete next chunk.
func hasOSC7PrefixSuffix(chunk []byte) bool {
	maxN := len(osc7Intro) - 1
	if maxN > len(chunk) {
		maxN = len(chunk)
	}
	for n := maxN; n > 0; n-- {
		if bytes.Equal(chunk[len(chunk)-n:], osc7Intro[:n]) {
			return true
		}
	}
	return false
}

// ParseOSC7Path decodes the URI of an OSC 7 report into a local path. It
// accepts `file://` URLs with an empty, `localhost`, or local hostname host,
// percent-decodes the path, and normalizes Windows drive paths (`/C:/...` or
// `file://C:/...` become `C:/...`) and UNC paths (`//server/share/...`).
// Invalid percent escapes, invalid UTF-8, control characters, non-file URLs,
// missing paths, and payloads over OSC7MaxBytes are rejected.
func ParseOSC7Path(raw string) (string, bool) {
	if raw == "" || len(raw) > OSC7MaxBytes {
		return "", false
	}
	if len(raw) < 7 || !strings.EqualFold(raw[:7], "file://") {
		return "", false
	}
	rest := raw[7:]
	slash := strings.IndexByte(rest, '/')
	if slash < 0 {
		return "", false
	}
	host := rest[:slash]
	rawPath := rest[slash:]
	if !validOSC7Host(host) {
		return "", false
	}
	decoded, err := url.PathUnescape(rawPath)
	if err != nil || decoded == "" || !utf8.ValidString(decoded) {
		return "", false
	}
	for i := range decoded {
		if decoded[i] < 0x20 || decoded[i] == 0x7f {
			return "", false
		}
	}
	normalized := strings.ReplaceAll(decoded, "\\", "/")
	// Windows drive reported as URL host: file://C:/Users/...
	if len(host) == 2 && isASCIIAlpha(host[0]) && host[1] == ':' {
		p := host + normalized
		if !strings.HasPrefix(normalized, "/") {
			p = host + "/" + normalized
		}
		return cleanDrivePath(p), true
	}
	// Windows drive inside the path: file:///C:/Users/... or /C:\Users\...
	if len(normalized) >= 3 && normalized[0] == '/' && isASCIIAlpha(normalized[1]) && normalized[2] == ':' {
		p := normalized[1:]
		if len(p) > 2 && p[2] != '/' {
			return "", false
		}
		return cleanDrivePath(p), true
	}
	if host == "" && strings.HasPrefix(normalized, "//") {
		return cleanUNCPath(normalized)
	}
	// Encoded backslash UNC paths arrive as /\\server\share (normalized to
	// ///server/share) under a localhost host.
	if strings.HasPrefix(normalized, "///") {
		return cleanUNCPath(normalized)
	}
	hostname, _ := os.Hostname()
	hostLocal := host == "" || strings.EqualFold(host, "localhost") ||
		(hostname != "" && strings.EqualFold(host, hostname))
	if !hostLocal {
		// On Windows a non-local host in a file URL names a UNC share
		// (file://server/share). On POSIX, shells in containers may report a
		// hostname that differs from os.Hostname(); the path is still local.
		if runtime.GOOS == "windows" {
			return cleanUNCPath("//" + host + normalized)
		}
	}
	if !strings.HasPrefix(normalized, "/") {
		return "", false
	}
	cleaned := path.Clean(normalized)
	if cleaned == "." || !strings.HasPrefix(cleaned, "/") {
		return "", false
	}
	return cleaned, true
}

func validOSC7Host(host string) bool {
	for i := range host {
		c := host[i]
		if c <= 0x20 || c == 0x7f || c == '%' {
			return false
		}
	}
	return true
}

func isASCIIAlpha(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func cleanDrivePath(p string) string {
	cleaned := path.Clean(p)
	if len(cleaned) == 2 && cleaned[1] == ':' {
		return cleaned + "/"
	}
	return cleaned
}

func cleanUNCPath(p string) (string, bool) {
	body := strings.TrimLeft(p, "/")
	if body == "" {
		return "", false
	}
	parts := strings.Split(body, "/")
	server := parts[0]
	if server == "" {
		return "", false
	}
	if len(parts) == 1 {
		return "//" + server + "/", true
	}
	rest := path.Clean("/" + strings.Join(parts[1:], "/"))
	return "//" + server + rest, true
}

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
// messages, arbitrary chunk splits, and bounded buffers. OSC 7 working
// directory reports are stripped from the VT stream and delivered through
// OnCwd (deduped by the scanner).
type Parser struct {
	pending []byte
	chunks  *ChunkReader
	osc7    *OSC7Scanner

	// OnCwd receives each distinct local path reported by OSC 7.
	OnCwd func(string)
}

// NewParser constructs a stream parser.
func NewParser() *Parser {
	p := &Parser{chunks: NewChunkReader(), osc7: NewOSC7Scanner()}
	p.osc7.OnCwd = func(cwd string) {
		if p.OnCwd != nil {
			p.OnCwd(cwd)
		}
	}
	return p
}

// Reset drops held partial data and pending chunks.
func (p *Parser) Reset() {
	p.pending = p.pending[:0]
	if p.chunks != nil {
		p.chunks.Clear()
	}
	if p.osc7 != nil {
		p.osc7.Reset()
	}
}

// Feed accepts one raw PTY chunk. passthrough contains bytes that must reach
// the VT emulator; messages contains complete reassembled TSP payloads.
func (p *Parser) Feed(chunk []byte) (passthrough []byte, messages []Message, dropped int) {
	if len(chunk) == 0 {
		return nil, nil, 0
	}
	if p.osc7 != nil {
		chunk = p.osc7.Feed(chunk)
		if len(chunk) == 0 {
			return nil, nil, 0
		}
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
