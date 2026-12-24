// SPDX-License-Identifier: Apache-2.0

package term

import (
	"encoding/base64"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Notification is a desktop notification carried by a terminal escape
// sequence. It is deliberately small: the native host decides how the
// platform presents it.
type Notification struct {
	ID      string
	Title   string
	Body    string
	Type    string
	Urgency string
	Sound   string
}

const (
	oscNotifyMaxBytes   = 64 * 1024
	oscNotifyMaxText    = 4096
	oscNotifyMaxPending = 64
	oscNotifyDefaultID  = "zeta-terminal"
)

// OSCNotifyScanner strips OSC 9 and OSC 99 desktop-notification sequences
// from a PTY byte stream across arbitrary chunk splits. Unknown OSC sequences
// pass through byte-for-byte, so the terminal keeps title, clipboard and TSP
// behavior. Valid notifications are delivered through OnNotify.
//
// OSC 9 is the de-facto xterm/iTerm/Kitty notification sequence. OSC 9;4 is a
// progress report and OSC 9;9 carries the ConEmu/Windows Terminal working
// directory (Nushell emits one after every submitted line); both are metadata
// and never reach OnNotify. OSC 99 is Kitty's structured notification
// protocol: title and body arrive as separate payloads sharing an id, with d=0
// marking a non-final chunk and e=1 marking a base64 payload.
type OSCNotifyScanner struct {
	// OnNotify receives each complete notification. The callback runs
	// synchronously from Feed.
	OnNotify func(Notification)

	pending []byte
	parts   map[string]*notifyParts
	order   []string
	seq     uint64
}

type notifyParts struct {
	title string
	body  string
	meta  notifyMeta
	bytes int
}

type notifyMeta struct {
	typ     string
	urgency string
	sound   string
}

// NewOSCNotifyScanner constructs a notification scanner.
func NewOSCNotifyScanner() *OSCNotifyScanner {
	return &OSCNotifyScanner{parts: make(map[string]*notifyParts)}
}

// Reset drops partial state and undelivered OSC 99 chunks.
func (s *OSCNotifyScanner) Reset() {
	s.pending = s.pending[:0]
	clear(s.parts)
	s.order = s.order[:0]
	s.seq = 0
}

// Feed consumes one raw PTY chunk and returns the bytes that should reach the
// terminal emulator. Complete notification sequences are removed regardless of
// whether they are well formed.
func (s *OSCNotifyScanner) Feed(chunk []byte) []byte {
	if len(chunk) == 0 {
		return nil
	}
	data := make([]byte, 0, len(s.pending)+len(chunk))
	data = append(data, s.pending...)
	data = append(data, chunk...)
	s.pending = s.pending[:0]

	var out []byte
	for i := 0; i < len(data); {
		start := findOSCStart(data, i)
		if start < 0 {
			// Hold a trailing ESC that may start an OSC next chunk.
			if len(data) > i && data[len(data)-1] == 0x1b {
				out = append(out, data[i:len(data)-1]...)
				s.pending = append(s.pending, 0x1b)
			} else {
				out = append(out, data[i:]...)
			}
			return out
		}
		if start > i {
			out = append(out, data[i:start]...)
		}
		end, termLen, complete := findOSCEnd(data, start+2)
		if !complete {
			if len(data)-start > oscNotifyMaxBytes {
				out = append(out, data[start:]...)
				return out
			}
			s.pending = append(s.pending, data[start:]...)
			return out
		}
		payload := string(data[start+2 : end])
		if s.handle(payload) {
			i = end + termLen
			continue
		}
		out = append(out, data[start:end+termLen]...)
		i = end + termLen
	}
	return out
}

// findOSCStart returns the index of the next ESC ] pair at or after from.
func findOSCStart(buf []byte, from int) int {
	for i := from; i+1 < len(buf); i++ {
		if buf[i] == 0x1b && buf[i+1] == ']' {
			return i
		}
	}
	return -1
}

// findOSCEnd returns the payload end, terminator length, and whether the
// sequence is complete. BEL and ST (ESC \) terminate an OSC sequence.
func findOSCEnd(buf []byte, from int) (int, int, bool) {
	for i := from; i < len(buf); i++ {
		if buf[i] == 0x07 {
			return i, 1, true
		}
		if buf[i] == 0x1b {
			if i+1 >= len(buf) {
				return 0, 0, false
			}
			if buf[i+1] == '\\' {
				return i, 2, true
			}
		}
	}
	return 0, 0, false
}

func (s *OSCNotifyScanner) handle(payload string) bool {
	switch {
	case strings.HasPrefix(payload, "9;"):
		body := payload[2:]
		// OSC 9;4 is a progress report, not a notification.
		if strings.HasPrefix(body, "4;") {
			return false
		}
		// OSC 9;9;<cwd> is the ConEmu working-directory report that Windows
		// Terminal and Nushell emit. It is metadata, so it is consumed here
		// instead of becoming a balloon on every submitted command line.
		if strings.HasPrefix(body, "9;") || body == "9" {
			return true
		}
		body = cleanNotificationText(body)
		if body == "" {
			return true
		}
		n := Notification{Title: "Zetacode", Body: body}
		if title, rest, ok := strings.Cut(body, ": "); ok && title != "" && len(title) <= 120 {
			n.Title = cleanNotificationText(title)
			n.Body = cleanNotificationText(rest)
		}
		if n.Body == "" {
			n.Body = n.Title
			n.Title = "Zetacode"
		}
		if s.OnNotify != nil {
			s.OnNotify(n)
		}
		return true
	case strings.HasPrefix(payload, "99;"):
		s.handleOSC99(payload[3:])
		return true
	}
	return false
}

func (s *OSCNotifyScanner) handleOSC99(raw string) {
	metaRaw, bodyRaw, ok := strings.Cut(raw, ";")
	if !ok {
		return
	}
	meta := parseNotifyMeta(metaRaw)
	id := meta["i"]
	if id == "" {
		s.seq++
		id = oscNotifyDefaultID + "-" + strconv.FormatUint(s.seq, 10)
	}
	payload := bodyRaw
	if meta["e"] == "1" {
		decoded, err := base64.StdEncoding.DecodeString(bodyRaw)
		if err != nil {
			return
		}
		payload = string(decoded)
	}
	payload = cleanNotificationText(payload)
	if len(payload) > oscNotifyMaxText {
		payload = payload[:oscNotifyMaxText]
	}
	part := s.parts[id]
	if part == nil {
		if len(s.parts) >= oscNotifyMaxPending {
			s.dropOldest()
		}
		part = &notifyParts{}
		s.parts[id] = part
		s.order = append(s.order, id)
	}
	if part.bytes+len(payload) > oscNotifyMaxText*2 {
		s.deletePart(id)
		return
	}
	part.bytes += len(payload)
	switch strings.ToLower(meta["p"]) {
	case "body":
		part.body += payload
	default:
		part.title += payload
	}
	part.meta = notificationMeta(meta)
	if meta["d"] == "0" {
		return
	}
	s.emit(id, part)
	s.deletePart(id)
}

func (s *OSCNotifyScanner) emit(id string, part *notifyParts) {
	title := cleanNotificationText(part.title)
	body := cleanNotificationText(part.body)
	if title == "" && body == "" {
		return
	}
	if body == "" {
		if splitTitle, splitBody, ok := strings.Cut(title, ": "); ok && splitTitle != "" {
			title, body = cleanNotificationText(splitTitle), cleanNotificationText(splitBody)
		}
	}
	n := Notification{
		ID:      id,
		Title:   title,
		Body:    body,
		Type:    part.meta.typ,
		Urgency: part.meta.urgency,
		Sound:   part.meta.sound,
	}
	if n.Title == "" {
		n.Title = "Zetacode"
	}
	if s.OnNotify != nil {
		s.OnNotify(n)
	}
}

func (s *OSCNotifyScanner) deletePart(id string) {
	delete(s.parts, id)
	for i, existing := range s.order {
		if existing == id {
			s.order = append(s.order[:i], s.order[i+1:]...)
			return
		}
	}
}

func (s *OSCNotifyScanner) dropOldest() {
	if len(s.order) == 0 {
		return
	}
	s.deletePart(s.order[0])
}

func parseNotifyMeta(raw string) map[string]string {
	meta := make(map[string]string, 8)
	for _, field := range strings.Split(raw, ":") {
		key, value, ok := strings.Cut(field, "=")
		if !ok || key == "" {
			continue
		}
		meta[key] = value
	}
	return meta
}

func notificationMeta(meta map[string]string) notifyMeta {
	decode := func(name string) string {
		value := meta[name]
		if value == "" {
			return ""
		}
		if decoded, err := base64.StdEncoding.DecodeString(value); err == nil {
			return cleanNotificationText(string(decoded))
		}
		return cleanNotificationText(value)
	}
	return notifyMeta{
		typ:     decode("t"),
		urgency: strings.ToLower(meta["u"]),
		sound:   decode("s"),
	}
}

// cleanNotificationText removes control bytes that cannot be shown safely in
// a system notification, normalizes line endings, and trims surrounding space.
func cleanNotificationText(value string) string {
	if value == "" {
		return ""
	}
	value = strings.ReplaceAll(value, "\r\n", "\n")
	value = strings.ReplaceAll(value, "\r", "\n")
	var b strings.Builder
	b.Grow(len(value))
	for _, r := range value {
		if r == utf8.RuneError {
			continue
		}
		if r == '\n' || r == '\t' || (unicode.IsPrint(r) && !unicode.IsControl(r)) {
			b.WriteRune(r)
		}
	}
	return strings.TrimSpace(b.String())
}
