// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"errors"
	"os/exec"
	"runtime"
	"strings"
	"testing"
)

const (
	tspAPC        = "\x1b_tsp;"
	tspOSC        = "\x1b]877;tsp;" // ConPTY cannot carry guest APC output.
	tspST         = "\x1b\\"
	tspFrameLimit = 4 << 20
	nativeHello   = `q;{"q":"hello","v":[1],"app":"native-fixture"}`
)

// Experimental byte boundary for Conn: route TSP before VT consumes APC/OSC.
// A handler must consume the borrowed frame synchronously.
type nativeTSP struct {
	held      []byte
	prefixLen int
	onFrame   func([]byte)
}

func (s *nativeTSP) separate(out, raw []byte) ([]byte, error) {
	for len(raw) != 0 {
		if len(s.held) == 0 {
			i := bytes.IndexByte(raw, '\x1b')
			if i < 0 {
				return append(out, raw...), nil
			}
			out = append(out, raw[:i]...)
			s.held = append(s.held, raw[i])
			raw = raw[i+1:]
			continue
		}
		b := raw[0]
		raw = raw[1:]
		prev := s.held[len(s.held)-1]
		s.held = append(s.held, b)
		if s.prefixLen == 0 {
			switch {
			case bytes.Equal(s.held, []byte(tspAPC)), bytes.Equal(s.held, []byte(tspOSC)):
				s.prefixLen = len(s.held)
			case bytes.HasPrefix([]byte(tspAPC), s.held), bytes.HasPrefix([]byte(tspOSC), s.held):
			case b == '\x1b':
				out = append(out, s.held[:len(s.held)-1]...)
				s.held = s.held[:1]
			default:
				out = append(out, s.held...)
				s.held = s.held[:0]
			}
			continue
		}
		end := len(s.held)
		if prev == '\x1b' && b == '\\' {
			end -= 2
		} else if s.prefixLen == len(tspOSC) && b == '\a' {
			end--
		}
		if end-s.prefixLen > tspFrameLimit && !(end-s.prefixLen == tspFrameLimit+1 && b == '\x1b') {
			return nil, errors.New("TSP frame exceeds limit before native VT")
		}
		if end != len(s.held) {
			s.onFrame(s.held[s.prefixLen:end])
			s.held = s.held[:0]
			s.prefixLen = 0
		}
	}
	return out, nil
}

func TestTSPBeforeNativeVT(t *testing.T) {
	const ansi = "\x1b[31mred\x1b[0m\x1b]0;title\a\x1b_other;apc\x1b\\"
	raw := []byte(ansi + tspAPC + nativeHello + tspST + "middle" + tspOSC + "e;{}\aend")
	for _, chunk := range []int{1, 9, len(raw)} {
		var frames []string
		probe := nativeTSP{onFrame: func(frame []byte) { frames = append(frames, string(frame)) }}
		var vt []byte
		for at := 0; at < len(raw); at += chunk {
			var err error
			vt, err = probe.separate(vt, raw[at:min(at+chunk, len(raw))])
			if err != nil {
				t.Fatal(err)
			}
		}
		if got := string(vt); got != ansi+"middleend" {
			t.Fatalf("chunk %d: VT bytes = %q", chunk, got)
		}
		if len(frames) != 2 || frames[0] != nativeHello || frames[1] != "e;{}" {
			t.Fatalf("chunk %d: TSP frames = %q", chunk, frames)
		}
	}
}

func TestOversizedTSPDoesNotReachNativeVT(t *testing.T) {
	probe := nativeTSP{onFrame: func([]byte) { t.Fatal("routed an oversized frame") }}
	out, err := probe.separate(nil, []byte(tspAPC+strings.Repeat("x", tspFrameLimit+1)+tspST))
	if len(out) != 0 || err == nil {
		t.Fatalf("oversized frame: VT bytes=%d, error=%v", len(out), err)
	}
}

func TestLinuxPTYEmitsRawAPC(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("requires a Linux PTY")
	}
	script, err := exec.LookPath("script")
	if err != nil {
		t.Skip("requires util-linux script")
	}
	cmd := exec.CommandContext(t.Context(), script, "-q", "-e", "-c",
		`test -t 1 && printf 'before\033_tsp;%s\033\\after\n' '`+nativeHello+`'`, "/dev/null")
	cmd.Env = []string{"PATH=/usr/bin:/bin", "SHELL=/bin/sh", "LC_ALL=C"}
	raw, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var frames []string
	probe := nativeTSP{onFrame: func(frame []byte) { frames = append(frames, string(frame)) }}
	vt, err := probe.separate(nil, raw)
	if err != nil || string(vt) != "beforeafter\r\n" || len(frames) != 1 || frames[0] != nativeHello {
		t.Fatalf("Linux PTY split: VT=%q, TSP=%q, error=%v", vt, frames, err)
	}
}
