// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strconv"
	"strings"
	"sync/atomic"
	"unicode/utf8"
)

// HostVersion is the terminal implementation version advertised in the hello
// reply. It matches terminal/package.json (TSP_HOST_VERSION in protocol.ts).
const HostVersion = "1.5.27"

// APC prefix bytes that introduce a TSP message. Both framing forms carry the
// same payload; ConPTY-safe replies use OSC 877.
const (
	apcPrefixBytes = "\x1b_tsp;"
	oscPrefixBytes = "\x1b]877;tsp;"
	apcStartByte   = 0x1b
	apcIntroByte   = 0x5f
	oscIntroByte   = 0x5d
	belByte        = 0x07
	stFinalByte    = 0x5c
)

// ReplyFraming selects how the host frames messages written to the guest pty.
type ReplyFraming string

const (
	// FramingAPC emits ESC _ tsp;... ESC \.
	FramingAPC ReplyFraming = "apc"
	// FramingOSC emits ESC ] 877 ; tsp ; ... ESC \ (or BEL on input).
	FramingOSC ReplyFraming = "osc"
	// FramingConPTY emits OSC 877 with every ESC escaped through a Win32
	// Unicode key record so stock ConPTY forwards it to the guest.
	FramingConPTY ReplyFraming = "conpty"
)

// ConPTYEscape is the Win32 console key record stock ConPTY round-trips.
const ConPTYEscape = "\x1b[0;0;27;1;0;1_"

var (
	apcMarkerBytes = []byte("tsp;")
	oscMarkerBytes = []byte("877;tsp;")
)

// RawTspMessage is one TSP message split into its framing components. Body is
// still encoded (JSON for most verbs, base64 for `b`).
type RawTspMessage struct {
	Verb   string
	Params map[string]string
	Body   string
}

// TspParseResult is the result of one scanner feed.
type TspParseResult struct {
	// Passthrough contains bytes that are not TSP and must reach the terminal.
	Passthrough []byte
	// Messages are complete framed messages found in this feed. Chunked
	// messages still need TspChunkReader assembly.
	Messages []RawTspMessage
	// Dropped counts messages discarded because they were oversized or
	// malformed.
	Dropped int
}

// TspStreamParser removes complete TSP messages from a pty byte stream while
// preserving every other byte. It reads both the protocol's APC framing
// (`ESC _ tsp;...`) and the ConPTY-safe OSC framing (`ESC ] 877 ; tsp ; ...`),
// including BEL-terminated OSC. An incomplete TSP tail or a bare trailing ESC
// is held until the next feed. Buffers are bounded; an oversized message is
// dropped rather than buffered forever.
type TspStreamParser struct {
	pending []byte
}

// Accept feeds one pty chunk and returns non-TSP bytes, complete messages and
// the number of dropped messages.
func (p *TspStreamParser) Accept(chunk []byte) TspParseResult {
	buf := make([]byte, 0, len(p.pending)+len(chunk))
	buf = append(buf, p.pending...)
	buf = append(buf, chunk...)
	p.pending = nil

	var out [][]byte
	messages := make([]RawTspMessage, 0)
	dropped := 0
	i := 0

	for i < len(buf) {
		start, osc, found := findIntro(buf, i)
		if !found {
			flushEnd := len(buf)
			if buf[flushEnd-1] == apcStartByte {
				flushEnd--
			}
			if flushEnd > i {
				out = append(out, buf[i:flushEnd])
			}
			if flushEnd < len(buf) {
				p.pending = cloneBytes(buf[flushEnd:])
			}
			i = len(buf)
			break
		}
		if start > i {
			out = append(out, buf[i:start])
		}
		marker := apcMarkerBytes
		if osc {
			marker = oscMarkerBytes
		}
		switch markerState(buf, start+2, marker) {
		case markerPartial:
			p.pending = cloneBytes(buf[start:])
			i = len(buf)
			continue
		case markerNone:
			// An APC/OSC for someone else: hand its introducer through and keep scanning.
			out = append(out, buf[start:start+2])
			i = start + 2
			continue
		}
		contentStart := start + 2 + len(marker)
		end := -1
		if osc {
			end = findOscEnd(buf, contentStart)
		} else {
			end = findSt(buf, contentStart)
		}
		if end < 0 {
			if len(buf)-start > MaxMessageBytes {
				dropped++
				p.pending = nil
				i = len(buf)
				break
			}
			p.pending = cloneBytes(buf[start:])
			i = len(buf)
			break
		}
		terminator := 2
		if osc && buf[end] == belByte {
			terminator = 1
		}
		if end-start > MaxMessageBytes {
			dropped++
			i = end + terminator
			continue
		}
		payload := string(buf[contentStart:end])
		if message, ok := SplitTspPayload(payload); ok {
			messages = append(messages, message)
		} else {
			dropped++
		}
		i = end + terminator
	}

	return TspParseResult{Passthrough: concatBytes(out), Messages: messages, Dropped: dropped}
}

// Reset drops a held partial message (a reset or a closed surface).
func (p *TspStreamParser) Reset() {
	p.pending = nil
}

type markerMatch int

const (
	markerNone markerMatch = iota
	markerPartial
	markerFull
)

// findIntro finds the next `ESC _` or `ESC ]` at or after from.
func findIntro(buf []byte, from int) (int, bool, bool) {
	for i := from; i+1 < len(buf); i++ {
		if buf[i] != apcStartByte {
			continue
		}
		switch buf[i+1] {
		case apcIntroByte:
			return i, false, true
		case oscIntroByte:
			return i, true, true
		}
	}
	return 0, false, false
}

// findSt finds the next `ESC \` at or after from.
func findSt(buf []byte, from int) int {
	for i := from; i+1 < len(buf); i++ {
		if buf[i] == apcStartByte && buf[i+1] == stFinalByte {
			return i
		}
	}
	return -1
}

// findOscEnd returns the first OSC terminator (BEL or `ESC \`), or -1.
func findOscEnd(buf []byte, from int) int {
	bel := -1
	for i := from; i < len(buf); i++ {
		if buf[i] == belByte {
			bel = i
			break
		}
	}
	st := findSt(buf, from)
	switch {
	case bel < 0:
		return st
	case st < 0:
		return bel
	case bel < st:
		return bel
	default:
		return st
	}
}

func markerState(buf []byte, at int, prefix []byte) markerMatch {
	for i := 0; i < len(prefix); i++ {
		if at+i >= len(buf) {
			return markerPartial
		}
		if buf[at+i] != prefix[i] {
			return markerNone
		}
	}
	return markerFull
}

func concatBytes(parts [][]byte) []byte {
	if len(parts) == 0 {
		return []byte{}
	}
	if len(parts) == 1 {
		return parts[0]
	}
	total := 0
	for _, part := range parts {
		total += len(part)
	}
	out := make([]byte, 0, total)
	for _, part := range parts {
		out = append(out, part...)
	}
	return out
}

func cloneBytes(b []byte) []byte {
	if len(b) == 0 {
		return nil
	}
	out := make([]byte, len(b))
	copy(out, b)
	return out
}

func isParamKeyByte(b byte) bool {
	return (b >= '0' && b <= '9') || (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || b == '_'
}

// SplitTspPayload splits the text after `tsp;` into verb, parameters and body.
func SplitTspPayload(payload string) (RawTspMessage, bool) {
	semi := strings.IndexByte(payload, ';')
	if semi <= 0 {
		return RawTspMessage{}, false
	}
	verb := payload[:semi]
	if len(verb) != 1 || verb[0] < 'a' || verb[0] > 'z' {
		return RawTspMessage{}, false
	}
	rest := payload[semi+1:]
	params := make(map[string]string)
	for {
		keyEnd := 0
		for keyEnd < len(rest) && isParamKeyByte(rest[keyEnd]) {
			keyEnd++
		}
		if keyEnd == 0 || keyEnd >= len(rest) || rest[keyEnd] != '=' {
			break
		}
		valueStart := keyEnd + 1
		valueEnd := strings.IndexByte(rest[valueStart:], ';')
		if valueEnd < 0 {
			break
		}
		valueEnd += valueStart
		params[rest[:keyEnd]] = rest[valueStart:valueEnd]
		rest = rest[valueEnd+1:]
	}
	// The spec writes `verb ; params ; body`; with no parameters that can arrive
	// as `verb;;body`, while the guest encoder emits `verb;body`. Accept both.
	if len(params) == 0 && strings.HasPrefix(rest, ";") {
		rest = rest[1:]
	}
	return RawTspMessage{Verb: verb, Params: params, Body: rest}, true
}

type pendingChunk struct {
	verb   string
	params map[string]string
	parts  []string
	units  int
}

// TspChunkReader joins chunked messages (`c=`/`m=1`) back into whole ones.
// The oldest pending message is evicted when too many are in flight, and one
// that exceeds the message bound is dropped.
type TspChunkReader struct {
	pending map[string]*pendingChunk
	order   []string
}

// Feed feeds one framed message and returns the whole message once its last
// chunk arrives. Incomplete chunks and malformed partials return nil.
func (r *TspChunkReader) Feed(message RawTspMessage) *RawTspMessage {
	whole, _ := r.feed(message)
	return whole
}

// feed is Feed with a flag reporting whether the message was discarded as
// malformed or oversized (as opposed to merely waiting for more chunks).
func (r *TspChunkReader) feed(message RawTspMessage) (*RawTspMessage, bool) {
	id, hasID := message.Params["c"]
	if !hasID {
		if message.Params["m"] == "1" {
			return nil, true
		}
		copied := message
		return &copied, false
	}
	if r.pending == nil {
		r.pending = make(map[string]*pendingChunk)
	}
	entry := r.pending[id]
	if entry == nil {
		if len(r.pending) >= MaxPendingChunks {
			oldest := r.order[0]
			r.order = r.order[1:]
			delete(r.pending, oldest)
		}
		params := make(map[string]string, len(message.Params))
		for key, value := range message.Params {
			if key == "c" || key == "m" {
				continue
			}
			params[key] = value
		}
		entry = &pendingChunk{verb: message.Verb, params: params}
		r.pending[id] = entry
		r.order = append(r.order, id)
	}
	entry.parts = append(entry.parts, message.Body)
	entry.units += utf16Length(message.Body)
	if entry.units > MaxMessageBytes || len(entry.parts) > MaxChunkParts {
		r.remove(id)
		return nil, true
	}
	if message.Params["m"] == "1" {
		return nil, false
	}
	r.remove(id)
	return &RawTspMessage{Verb: entry.verb, Params: entry.params, Body: strings.Join(entry.parts, "")}, false
}

func (r *TspChunkReader) remove(id string) {
	delete(r.pending, id)
	for i, pendingID := range r.order {
		if pendingID == id {
			r.order = append(r.order[:i], r.order[i+1:]...)
			return
		}
	}
}

// PendingCount reports how many messages are waiting for more chunks.
func (r *TspChunkReader) PendingCount() int {
	return len(r.pending)
}

// Clear drops partial messages (a connection reset).
func (r *TspChunkReader) Clear() {
	r.pending = nil
	r.order = nil
}

var nextChunkID atomic.Uint64

// EncodeTsp encodes one message, chunked to limit body bytes. Parameter keys
// must match `[A-Za-z0-9_]+` and values must not contain `;`. An omitted limit
// uses DefaultAPCLimit.
func EncodeTsp(verb, body string, params map[string]string, limitArgs ...int) string {
	limit := DefaultAPCLimit
	if len(limitArgs) > 0 {
		limit = limitArgs[0]
	}
	if len(body) <= limit {
		return header(verb, params) + body + "\x1b\\"
	}
	id := strconv.FormatUint(nextChunkID.Add(1)-1, 36)
	step := limit
	if step < 1 {
		step = 1
	}
	raw := []byte(body)
	var out strings.Builder
	out.Grow(len(raw) + 64)
	start := 0
	first := true
	for start < len(raw) {
		end := len(raw)
		if len(raw)-start > step {
			end = start + step
			for end > start && !canCut(raw, end) {
				end--
			}
			if end == start {
				end = start + step + 1
				for end < len(raw) && !canCut(raw, end) {
					end++
				}
			}
		}
		last := end >= len(raw)
		writeChunkHeader(&out, verb, params, id, first, !last)
		out.Write(raw[start:end])
		out.WriteString("\x1b\\")
		first = false
		start = end
	}
	return out.String()
}

// EncodeTspJSON encodes value as a JSON-bodied message. An omitted limit uses
// DefaultAPCLimit.
func EncodeTspJSON(verb string, value any, params map[string]string, limitArgs ...int) (string, error) {
	body, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	return EncodeTsp(verb, string(body), params, limitArgs...), nil
}

func header(verb string, params map[string]string) string {
	var out strings.Builder
	out.WriteString(apcPrefixBytes)
	out.WriteString(verb)
	out.WriteByte(';')
	appendParams(&out, params, "", "")
	return out.String()
}

func writeChunkHeader(out *strings.Builder, verb string, params map[string]string, id string, first, more bool) {
	out.WriteString(apcPrefixBytes)
	out.WriteString(verb)
	out.WriteByte(';')
	if first {
		appendParams(out, params, "c", id)
	} else {
		out.WriteString("c=")
		out.WriteString(id)
		out.WriteByte(';')
	}
	if more {
		out.WriteString("m=1;")
	}
}

// appendParams writes params in sorted key order, skipping c and m when cID is
// non-empty, then appends c=<cID>;. Sorting keeps Go map iteration deterministic.
func appendParams(out *strings.Builder, params map[string]string, cKey, cID string) {
	if len(params) > 0 {
		keys := make([]string, 0, len(params))
		for key := range params {
			if cKey != "" && (key == "c" || key == "m") {
				continue
			}
			keys = append(keys, key)
		}
		sortStrings(keys)
		for _, key := range keys {
			out.WriteString(key)
			out.WriteByte('=')
			out.WriteString(params[key])
			out.WriteByte(';')
		}
	}
	if cKey != "" {
		out.WriteString(cKey)
		out.WriteByte('=')
		out.WriteString(cID)
		out.WriteByte(';')
	}
}

func sortStrings(values []string) {
	for i := 1; i < len(values); i++ {
		for j := i; j > 0 && values[j] < values[j-1]; j-- {
			values[j], values[j-1] = values[j-1], values[j]
		}
	}
}

// paramShapedAt reports whether the bytes at at read as a `key=value;` segment.
func paramShapedAt(raw []byte, at int) bool {
	i := at
	for i < len(raw) && isParamKeyByte(raw[i]) {
		i++
	}
	if i == at || i >= len(raw) || raw[i] != '=' {
		return false
	}
	for i++; i < len(raw); i++ {
		if raw[i] == ';' {
			return true
		}
	}
	return false
}

// canCut reports whether a chunk may end before at: on a UTF-8 code point
// boundary and not in the middle of a parameter-shaped remainder.
func canCut(raw []byte, at int) bool {
	return at < len(raw) && (raw[at]&0xc0) != 0x80 && !paramShapedAt(raw, at)
}

// SHA256Hex returns the lowercase hex SHA-256 of bytes, the id the SDK uses
// for content-addressed blobs.
func SHA256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// FrameReply re-frames an APC-encoded message for the selected transport.
func FrameReply(message string, framing ReplyFraming) string {
	if framing == FramingAPC {
		return message
	}
	osc := strings.ReplaceAll(message, apcPrefixBytes, oscPrefixBytes)
	if framing == FramingConPTY {
		return strings.ReplaceAll(osc, "\x1b", ConPTYEscape)
	}
	return osc
}

// EscapeConPTYJSON escapes raw DEL, C1 controls and UTF-16 surrogate units in
// a JSON body the way host.ts does. Every astral code point becomes a
// \uXXXX\uXXXX surrogate pair so ConPTY's Win32 key records preserve it.
func EscapeConPTYJSON(body string) string {
	var out strings.Builder
	out.Grow(len(body) + 16)
	for i := 0; i < len(body); {
		r, size := utf8.DecodeRuneInString(body[i:])
		if r == utf8.RuneError && size == 1 {
			out.WriteByte(body[i])
			i++
			continue
		}
		switch {
		case r > 0xFFFF:
			hi, lo := utf16EncodeRune(r)
			writeUnicodeEscape(&out, uint16(hi))
			writeUnicodeEscape(&out, uint16(lo))
		case (r >= 0x7f && r <= 0x9f) || (r >= 0xd800 && r <= 0xdfff):
			writeUnicodeEscape(&out, uint16(r))
		default:
			out.WriteString(body[i : i+size])
		}
		i += size
	}
	return out.String()
}

const hexDigits = "0123456789abcdef"

func writeUnicodeEscape(out *strings.Builder, value uint16) {
	out.WriteString(`\u`)
	out.WriteByte(hexDigits[(value>>12)&0xf])
	out.WriteByte(hexDigits[(value>>8)&0xf])
	out.WriteByte(hexDigits[(value>>4)&0xf])
	out.WriteByte(hexDigits[value&0xf])
}

func utf16EncodeRune(r rune) (rune, rune) {
	r -= 0x10000
	return 0xd800 + (r >> 10), 0xdc00 + (r & 0x3ff)
}

// utf16Length counts JavaScript string length (UTF-16 code units) without
// allocating, matching the wire limits defined in protocol.ts.
func utf16Length(s string) int {
	n := 0
	for _, r := range s {
		if r > 0xFFFF {
			n += 2
		} else {
			n++
		}
	}
	return n
}
