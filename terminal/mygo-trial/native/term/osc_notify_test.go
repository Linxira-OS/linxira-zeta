// SPDX-License-Identifier: Apache-2.0

package term

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestOSCNotifyScannerOSC9Chunked(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	raw := "\x1b]9;zetacode: Complete\x07"
	var out []byte
	for i := 0; i < len(raw); i++ {
		out = append(out, s.Feed([]byte{raw[i]})...)
	}
	if len(out) != 0 {
		t.Fatalf("notification bytes reached terminal: %q", out)
	}
	if len(got) != 1 || got[0].Title != "zetacode" || got[0].Body != "Complete" {
		t.Fatalf("got %#v", got)
	}
}

func TestOSCNotifyScannerOSC9PreservesOtherOSC(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	title := "\x1b]0;window-title\x07"
	raw := title + "\x1b]9;Waiting for input\x1b\\"
	out := s.Feed([]byte(raw))
	if string(out) != title {
		t.Fatalf("out = %q, want title only", out)
	}
	if len(got) != 1 || got[0].Body != "Waiting for input" {
		t.Fatalf("got %#v", got)
	}
}

func TestOSCNotifyScannerOSC9ProgressPasses(t *testing.T) {
	s := NewOSCNotifyScanner()
	raw := "\x1b]9;4;50;downloading\x07"
	out := s.Feed([]byte(raw))
	if string(out) != raw {
		t.Fatalf("progress sequence should pass through, got %q", out)
	}
}

func TestOSCNotifyScannerOSC9ConEmuCwdIgnored(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	out := s.Feed([]byte("\x1b]9;9;C:\\Users\\Zeta Work\x1b\\"))
	if len(out) != 0 {
		t.Fatalf("cwd metadata passed to terminal: %q", out)
	}
	if len(got) != 0 {
		t.Fatalf("cwd metadata emitted a notification: %#v", got)
	}
	out = s.Feed([]byte("\x1b]9;9;/home/zeta\x07"))
	if len(out) != 0 {
		t.Fatalf("cwd metadata passed to terminal: %q", out)
	}
	if len(got) != 0 {
		t.Fatalf("cwd metadata emitted a notification: %#v", got)
	}
}

func TestOSCNotifyScannerOSC99TitleBody(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	raw := "\x1b]99;i=n1:d=0;zetacode\x1b\\" +
		"\x1b]99;i=n1:p=body;Waiting for input\x07"
	out := s.Feed([]byte(raw))
	if len(out) != 0 {
		t.Fatalf("notification bytes reached terminal: %q", out)
	}
	if len(got) != 1 {
		t.Fatalf("got %d notifications", len(got))
	}
	n := got[0]
	if n.ID != "n1" || n.Title != "zetacode" || n.Body != "Waiting for input" {
		t.Fatalf("got %#v", n)
	}
}

func TestOSCNotifyScannerOSC99Base64AndMeta(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	body := base64.StdEncoding.EncodeToString([]byte("Stopped with error"))
	raw := "\x1b]99;i=e1:p=body:t=" + base64.StdEncoding.EncodeToString([]byte("error")) +
		":s=" + base64.StdEncoding.EncodeToString([]byte("error")) +
		":e=1;" + body + "\x1b\\"
	out := s.Feed([]byte(raw))
	if len(out) != 0 {
		t.Fatalf("notification bytes reached terminal: %q", out)
	}
	if len(got) != 1 {
		t.Fatalf("got %#v", got)
	}
	if got[0].Body != "Stopped with error" || got[0].Type != "error" || got[0].Sound != "error" {
		t.Fatalf("got %#v", got[0])
	}
}

func TestOSCNotifyScannerOversizedPasses(t *testing.T) {
	s := NewOSCNotifyScanner()
	raw := "\x1b]0;" + strings.Repeat("x", oscNotifyMaxBytes) + "\x07"
	out := s.Feed([]byte(raw))
	if !strings.Contains(string(out), "x") {
		t.Fatalf("oversized unknown OSC should pass through")
	}
}

func TestOSCNotifyScannerMalformedOSC99Dropped(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	out := s.Feed([]byte("\x1b]99;not-a-meta-field\x07"))
	if len(out) != 0 {
		t.Fatalf("malformed notification sequence reached terminal: %q", out)
	}
	if len(got) != 0 {
		t.Fatalf("malformed notification emitted: %#v", got)
	}
}

func TestOSCNotifyScannerResetDropsPending(t *testing.T) {
	var got []Notification
	s := NewOSCNotifyScanner()
	s.OnNotify = func(n Notification) { got = append(got, n) }
	if out := s.Feed([]byte("\x1b]99;i=a:d=0;title")); len(out) != 0 {
		t.Fatalf("partial sequence leaked: %q", out)
	}
	s.Reset()
	if out := s.Feed([]byte("plain")); string(out) != "plain" {
		t.Fatalf("after reset out = %q", out)
	}
	if len(got) != 0 {
		t.Fatalf("partial notification emitted: %#v", got)
	}
}
