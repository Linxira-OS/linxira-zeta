// SPDX-License-Identifier: Apache-2.0

package term

import (
	"bytes"
	"io"
	"net/http"
	"os"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseOSC7PathFormats(t *testing.T) {
	hostname, _ := os.Hostname()
	hostURL := "file://" + hostname + "/home/ada"
	if hostname == "" {
		hostURL = "file://localhost/home/ada"
	}
	cases := []struct {
		name string
		raw  string
		want string
		ok   bool
	}{
		{name: "localhost", raw: "file://localhost/tmp/work", want: "/tmp/work", ok: true},
		{name: "empty host", raw: "file:///tmp/work", want: "/tmp/work", ok: true},
		{name: "percent decoded", raw: "file://localhost/tmp/my%20work%23a%3Fb", want: "/tmp/my work#a?b", ok: true},
		{name: "root", raw: "file://localhost/", want: "/", ok: true},
		{name: "collapses slashes", raw: "file://localhost//tmp//work/../work", want: "/tmp/work", ok: true},
		{name: "local hostname", raw: hostURL, want: "/home/ada", ok: true},
		{name: "windows drive", raw: "file://localhost/C:/Users/Ada%20L/work", want: "C:/Users/Ada L/work", ok: true},
		{name: "windows drive encoded backslashes", raw: "file://localhost/C:%5CUsers%5CAda", want: "C:/Users/Ada", ok: true},
		{name: "windows drive raw backslashes", raw: `file://localhost/C:\Users\Ada`, want: "C:/Users/Ada", ok: true},
		{name: "windows drive as host", raw: "file://C:/Users/Ada", want: "C:/Users/Ada", ok: true},
		{name: "windows drive root", raw: "file://localhost/C:/", want: "C:/", ok: true},
		{name: "windows lowercase drive", raw: "file://localhost/d:/work", want: "d:/work", ok: true},
		{name: "unc path", raw: "file:////server/share/folder", want: "//server/share/folder", ok: true},
		{name: "unc encoded backslashes", raw: "file://localhost/%5C%5Cserver%5Cshare%5Cfolder", want: "//server/share/folder", ok: true},
		{name: "empty", raw: "", ok: false},
		{name: "non file scheme", raw: "http://localhost/tmp", ok: false},
		{name: "missing path", raw: "file://localhost", ok: false},
		{name: "bad percent", raw: "file://localhost/tmp/%ZZ", ok: false},
		{name: "invalid utf8", raw: "file://localhost/tmp/%E0%A4", ok: false},
		{name: "nul byte", raw: "file://localhost/tmp/%00", ok: false},
		{name: "newline", raw: "file://localhost/tmp/%0A", ok: false},
		{name: "oversized", raw: "file://localhost/" + strings.Repeat("a", OSC7MaxBytes), ok: false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := ParseOSC7Path(tc.raw)
			if ok != tc.ok || got != tc.want {
				t.Fatalf("ParseOSC7Path(%q) = (%q, %v), want (%q, %v)", tc.raw, got, ok, tc.want, tc.ok)
			}
		})
	}
	if runtime.GOOS == "windows" {
		if got, ok := ParseOSC7Path("file://server/share/folder"); !ok || got != "//server/share/folder" {
			t.Fatalf("Windows UNC = (%q, %v), want //server/share/folder", got, ok)
		}
	}
}

func TestParseOSC7ShellFormats(t *testing.T) {
	hostname, _ := os.Hostname()
	nuHost := hostname
	if nuHost == "" {
		nuHost = "localhost"
	}
	cases := []struct {
		name string
		raw  string
		want string
	}{
		// Nushell shell_integration.osc7 (file://<hostname>/<path>).
		{"nu unix", "file://" + nuHost + "/home/ada/work", "/home/ada/work"},
		{"nu windows", "file://" + nuHost + "/C:/Users/Ada/work", "C:/Users/Ada/work"},
		{"nu spaces", "file://" + nuHost + "/home/ada/My%20Work", "/home/ada/My Work"},
		// Bash/Zsh/Fish integrations emit file://localhost<encoded-pwd>.
		{"bash zsh fish unix", "file://localhost/home/ada%20lovelace", "/home/ada lovelace"},
		{"bash zsh fish windows", "file://localhost/C:/Users/Ada%20Lovelace", "C:/Users/Ada Lovelace"},
		{"fish encoded colon", "file://localhost/C%3A/Users/Ada%20Lovelace", "C:/Users/Ada Lovelace"},
		// PowerShell integration (new normalized and legacy encoded form).
		{"pwsh normalized", "file://localhost/C:/Users/Ada%20Lovelace", "C:/Users/Ada Lovelace"},
		{"pwsh legacy escaped", "file://localhost/C%3A%5CUsers%5CAda%20Lovelace", "C:/Users/Ada Lovelace"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := ParseOSC7Path(tc.raw)
			if !ok || got != tc.want {
				t.Fatalf("ParseOSC7Path(%q) = (%q, %v), want (%q, true)", tc.raw, got, ok, tc.want)
			}
		})
	}
}

func TestOSC7ScannerChunkedAndTerminators(t *testing.T) {
	raw := strings.Join([]string{
		"pre\x1b]7;file://localhost/tmp/a%20b\x07\x1b]7;file://localhost/tmp/a%20b\x07mid",
		"\x1b]7;file://localhost/C:/Users/Ada\x1b\\post",
		"\x1b]7;file://localhost/tmp/bad%ZZ\x07", // malformed: stripped, ignored
		"\x1b]7;http://localhost/nope\x07",       // non-file: stripped, ignored
		"\x1b]0;window-title\x07",                // other OSC untouched
		"\x1b_tsp;q;{\"q\":\"hello\"}\x1b\\",     // TSP APC untouched
		"\x1b]877;tsp;f;{\"sf\":\"s\"}\x07",      // TSP OSC untouched
		// Repeated identical cwd is deduped by the scanner.
		"\x1b]7;file://localhost/tmp/a%20b\x07tail",
	}, "")
	wantOut := strings.Join([]string{
		"premidpost",
		"\x1b]0;window-title\x07",
		"\x1b_tsp;q;{\"q\":\"hello\"}\x1b\\",
		"\x1b]877;tsp;f;{\"sf\":\"s\"}\x07",
		"tail",
	}, "")
	wantCwds := []string{"/tmp/a b", "C:/Users/Ada", "/tmp/a b"}
	for _, size := range []int{1, 2, 3, 5, 7, len(raw)} {
		t.Run("chunk-"+itoa(size), func(t *testing.T) {
			s := NewOSC7Scanner()
			var cwds []string
			s.OnCwd = func(cwd string) { cwds = append(cwds, cwd) }
			var out []byte
			for at := 0; at < len(raw); at += size {
				end := min(at+size, len(raw))
				out = append(out, s.Feed([]byte(raw[at:end]))...)
			}
			if string(out) != wantOut {
				t.Fatalf("chunk %d passthrough = %q, want %q", size, out, wantOut)
			}
			if strings.Join(cwds, "|") != strings.Join(wantCwds, "|") {
				t.Fatalf("chunk %d cwds = %v, want %v", size, cwds, wantCwds)
			}
		})
	}
}

func TestOSC7ScannerOversizedDropped(t *testing.T) {
	payload := "file://localhost/" + strings.Repeat("x", OSC7MaxBytes+16)
	raw := "before\x1b]7;" + payload + "\x07after"
	for _, size := range []int{1, 9, len(raw)} {
		s := NewOSC7Scanner()
		var cwds []string
		s.OnCwd = func(cwd string) { cwds = append(cwds, cwd) }
		var out []byte
		for at := 0; at < len(raw); at += size {
			end := min(at+size, len(raw))
			out = append(out, s.Feed([]byte(raw[at:end]))...)
		}
		if string(out) != "beforeafter" {
			t.Fatalf("chunk %d passthrough = %q, want beforeafter", size, out)
		}
		if len(cwds) != 0 {
			t.Fatalf("chunk %d cwds = %v, want none", size, cwds)
		}
	}
}

func TestParserOSC7WithTSPFrames(t *testing.T) {
	raw := []byte("\x1b]7;file://localhost/tmp/one\x07\x1b]7;file://localhost/tmp/one\x07" +
		"\x1b_tsp;" + testHello + "\x1b\\" +
		"\x1b]7;file://localhost/C:/Users/Ada\x07" +
		"\x1b]877;tsp;e;{}\x07" +
		"vt-output\x1b]7;file://localhost/tmp/one\x07")
	for _, size := range []int{1, 4, len(raw)} {
		var cwds []string
		var frames []string
		var vt []byte
		p := NewParser()
		p.OnCwd = func(cwd string) { cwds = append(cwds, cwd) }
		for at := 0; at < len(raw); at += size {
			end := min(at+size, len(raw))
			chunkVT, msgs, dropped := p.Feed(raw[at:end])
			if dropped != 0 {
				t.Fatalf("chunk %d dropped %d", size, dropped)
			}
			vt = append(vt, chunkVT...)
			for _, msg := range msgs {
				frames = append(frames, msg.RawPayload())
			}
		}
		if string(vt) != "vt-output" {
			t.Fatalf("chunk %d vt = %q, want vt-output", size, vt)
		}
		if len(frames) != 2 || frames[0] != testHello || !strings.HasPrefix(frames[1], "e;") {
			t.Fatalf("chunk %d frames = %q", size, frames)
		}
		if len(cwds) != 3 || cwds[0] != "/tmp/one" || cwds[1] != "C:/Users/Ada" || cwds[2] != "/tmp/one" {
			t.Fatalf("chunk %d cwds = %v", size, cwds)
		}
	}
}

type osc7ChunkBody struct {
	data []byte
	max  int
}

func (b *osc7ChunkBody) Read(p []byte) (int, error) {
	if len(b.data) == 0 {
		return 0, io.EOF
	}
	n := b.max
	if n <= 0 || n > len(p) {
		n = len(p)
	}
	if n > len(b.data) {
		n = len(b.data)
	}
	copy(p, b.data[:n])
	b.data = b.data[n:]
	return n, nil
}

func (b *osc7ChunkBody) Close() error { return nil }

func TestConnOSC7OnCwdDedupeAndFilter(t *testing.T) {
	raw := []byte("\x1b]7;file://localhost/tmp/a%20b\x07\x1b]7;file://localhost/tmp/a%20b\x07\x1b]7;file://localhost/C:/Users/Ada\x1b\\" +
		"\x1b]7;file://localhost/tmp/a%20b\x07hello-done")
	for _, withFilter := range []bool{false, true} {
		name := "parser"
		if withFilter {
			name = "filter"
		}
		t.Run(name, func(t *testing.T) {
			var mu sync.Mutex
			var cwds []string
			var filterInput []byte
			client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				if req.URL.Query().Get("offset") != "0" && req.URL.Query().Get("offset") != "" {
					return &http.Response{
						StatusCode: http.StatusNoContent,
						Status:     "204 No Content",
						Header:     make(http.Header),
						Request:    req,
						Body:       &osc7ChunkBody{},
					}, nil
				}
				return &http.Response{
					StatusCode: http.StatusOK,
					Status:     "200 OK",
					Header:     make(http.Header),
					Request:    req,
					Body:       &osc7ChunkBody{data: append([]byte(nil), raw...), max: 3},
				}, nil
			})}
			cfg := ConnConfig{
				HTTPClient: client,
				FileURL:    "http://127.0.0.1:1/wave/file?name=term&zoneid=block-osc7",
				BlockID:    "block-osc7",
				PollDelay:  time.Millisecond,
				OnCwd: func(cwd string) {
					mu.Lock()
					cwds = append(cwds, cwd)
					mu.Unlock()
				},
			}
			if withFilter {
				cfg.Filter = func(b []byte) []byte {
					mu.Lock()
					filterInput = append(filterInput, b...)
					mu.Unlock()
					return b
				}
			}
			c, err := NewConn(cfg)
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			var out []byte
			deadline := time.Now().Add(3 * time.Second)
			buf := make([]byte, 64)
			for time.Now().Before(deadline) && !bytes.Contains(out, []byte("hello-done")) {
				n, err := c.Read(buf)
				if err != nil && err != io.EOF {
					t.Fatal(err)
				}
				out = append(out, buf[:n]...)
			}
			if string(out) != "hello-done" {
				t.Fatalf("VT output = %q, want hello-done", out)
			}
			mu.Lock()
			gotCwds := append([]string(nil), cwds...)
			filtered := string(filterInput)
			mu.Unlock()
			if len(gotCwds) != 3 || gotCwds[0] != "/tmp/a b" || gotCwds[1] != "C:/Users/Ada" || gotCwds[2] != "/tmp/a b" {
				t.Fatalf("OnCwd = %v, want [/tmp/a b C:/Users/Ada /tmp/a b]", gotCwds)
			}
			if withFilter && strings.Contains(filtered, "]7;file") {
				t.Fatalf("Filter saw OSC 7 bytes: %q", filtered)
			}
			if got := c.Offset(); got != int64(len(raw)) {
				t.Fatalf("offset = %d, want %d", got, len(raw))
			}
		})
	}
}

func itoa(n int) string {
	if n < 10 {
		return string(rune('0' + n))
	}
	return itoa(n/10) + string(rune('0'+n%10))
}
