// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"net/url"
	"runtime"
	"strings"
	"testing"
	"time"

	sdk "github.com/Linxira-OS/TSP-sdk/go/tsp"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func hasFeature(list []string, want string) bool {
	for _, feature := range list {
		if feature == want {
			return true
		}
	}
	return false
}

func TestNativeTSPFeaturesNegotiation(t *testing.T) {
	features := nativeTSPFeatures(false)
	for _, want := range []string{
		sdk.TermFeatureBlobs, sdk.TermFeatureSettle, sdk.TermFeatureAdopt,
		sdk.TermFeatureDock, sdk.TermFeatureAside, sdk.TermFeatureReduceMotion,
		sdk.TermFeatureFlow, tsp.SurfaceInputFeature, hostFeatureRail, hostFeatureChrome,
	} {
		if !hasFeature(features, want) {
			t.Errorf("features %v missing %q", features, want)
		}
	}
	for _, unwanted := range []string{tsp.AnnotateFeature, sdk.TermFeatureStyles, sdk.TermFeatureFont, sdk.TermFeatureScroll} {
		if hasFeature(features, unwanted) {
			t.Errorf("features %v unexpectedly advertise %q", features, unwanted)
		}
	}
	if !hasFeature(nativeTSPFeatures(true), tsp.AnnotateFeature) {
		t.Fatal("annotate feature missing when an annotator hook is wired")
	}
}

func TestTerminalReplyFramingSelection(t *testing.T) {
	cases := []struct {
		name string
		goos string
		conn string
		want tsp.ReplyFraming
	}{
		{"windows local", "windows", "", tsp.FramingConPTY},
		{"windows local name", "windows", "local", tsp.FramingConPTY},
		{"windows local prefix", "windows", "local:foo", tsp.FramingConPTY},
		{"windows wsl", "windows", "wsl://Ubuntu", tsp.FramingConPTY},
		{"windows ssh", "windows", "ssh://box", tsp.FramingAPC},
		{"windows remote", "windows", "box", tsp.FramingAPC},
		{"linux local", "linux", "", tsp.FramingAPC},
		{"linux ssh", "linux", "ssh://box", tsp.FramingAPC},
		{"darwin local", "darwin", "", tsp.FramingAPC},
	}
	for _, tc := range cases {
		block := &wavesrv.Block{OID: "block-1"}
		if tc.conn != "" {
			block.Meta = map[string]any{"connection": tc.conn}
		}
		if got := terminalReplyFramingFor(tc.goos, block); got != tc.want {
			t.Errorf("%s: framing = %q, want %q", tc.name, got, tc.want)
		}
	}
}

func newShellTestApp(t *testing.T, rawURL string) *App {
	t.Helper()
	web, err := url.Parse(rawURL)
	if err != nil {
		t.Fatal(err)
	}
	app := NewApp(wavesrv.NewClient(web, web, "key"))
	t.Cleanup(app.Close)
	return app
}

func TestNewTerminalTransportFeaturesAndFraming(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	host, _, conn, err := app.newTerminalTransport(snap.Blocks["block-1"], true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()
	want := nativeTSPFeatures(false)
	got := host.Snapshot().Features
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("hello features = %v, want %v", got, want)
	}
	host.Accept([]byte(testTSPHello))
	waitForTermRPC(t, "hello reply", func() bool {
		return fake.hasSubstr(`"r":"hello"`)
	})
	if runtime.GOOS == "windows" {
		if !fake.hasSubstr("\x1b[0;0;27;1;0;1_]877;tsp;r;") {
			t.Fatalf("Windows local reply did not use ConPTY framing: %v", fake.events)
		}
	} else if !fake.hasSubstr("\x1b_tsp;r;") {
		t.Fatalf("non-Windows reply did not use APC framing: %v", fake.events)
	}
}

func TestAppConfigPropagatesReduceMotionAndTermOptions(t *testing.T) {
	srv, fake := newTermRPCFake(t)
	fake.setFullConfig(map[string]any{
		"settings": map[string]any{
			"window:reducedmotion":     true,
			"term:scrollback":          float64(4321),
			"term:disableinlineimages": true,
		},
		"connections": map[string]any{},
	})
	app := newShellTestApp(t, srv.URL)
	rpc := dialTermRPC(t, srv.URL)
	defer rpc.Close()
	app.mu.Lock()
	app.rpc = rpc
	app.mu.Unlock()

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	block := snap.Blocks["block-1"]
	host, _, conn, err := app.newTerminalTransport(block, true)
	if err != nil {
		t.Fatalf("newTerminalTransport: %v", err)
	}
	defer conn.Close()
	if !host.Snapshot().ReduceMotion {
		t.Fatal("window:reducedmotion was not propagated to hello options")
	}
	resolved := app.resolveTermBlock(block)
	if resolved.Scrollback != 4321 || !resolved.DisableInlineImages {
		t.Fatalf("resolved options = %+v, want scrollback 4321 and images disabled", resolved)
	}

	fake.setFullConfig(map[string]any{
		"settings":    map[string]any{"window:reducedmotion": false},
		"connections": map[string]any{},
	})
	state := app.termConfigState()
	state.mu.Lock()
	state.lastFetch = time.Time{}
	state.mu.Unlock()
	next := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	app.Snapshot.Set(next)
	app.refreshTermConfigAsync(next)
	waitForTermRPC(t, "reduced motion update", func() bool {
		return !host.Snapshot().ReduceMotion
	})
}

func TestTermScrollbackAndInlineImagePrecedence(t *testing.T) {
	settings := map[string]any{
		"term:scrollback":          float64(5000),
		"term:disableinlineimages": false,
	}
	if got := resolveTermScrollback(nil, nil); got != 2000 {
		t.Errorf("default scrollback = %d, want 2000", got)
	}
	if got := resolveTermScrollback(settings, nil); got != 5000 {
		t.Errorf("global scrollback = %d, want 5000", got)
	}
	metaBlock := &wavesrv.Block{Meta: map[string]any{
		"term:scrollback":          float64(1200),
		"term:disableinlineimages": true,
	}}
	if got := resolveTermScrollback(settings, metaBlock); got != 1200 {
		t.Errorf("meta scrollback override = %d, want 1200", got)
	}
	zeroMeta := &wavesrv.Block{Meta: map[string]any{"term:scrollback": float64(0)}}
	if got := resolveTermScrollback(settings, zeroMeta); got != 0 {
		t.Errorf("meta scrollback 0 = %d, want 0", got)
	}
	negative := &wavesrv.Block{Meta: map[string]any{"term:scrollback": float64(-9)}}
	if got := resolveTermScrollback(nil, negative); got != 0 {
		t.Errorf("negative scrollback = %d, want 0", got)
	}
	if got := resolveTermScrollback(map[string]any{"term:scrollback": float64(100000)}, nil); got != 50000 {
		t.Errorf("clamped scrollback = %d, want 50000", got)
	}
	if got := resolveTermScrollback(map[string]any{"term:scrollback": "3000"}, nil); got != 3000 {
		t.Errorf("string scrollback = %d, want 3000", got)
	}

	connections := map[string]map[string]any{
		"ssh://box": {"term:disableinlineimages": true},
		"local":     {"term:disableinlineimages": false},
	}
	remote := &wavesrv.Block{Meta: map[string]any{"connection": "ssh://box"}}
	local := &wavesrv.Block{Meta: map[string]any{"connection": "local"}}
	if !resolveTermDisableInlineImages(settings, connections, remote) {
		t.Error("connection config did not enable disableinlineimages")
	}
	if resolveTermDisableInlineImages(map[string]any{"term:disableinlineimages": true}, connections, local) {
		t.Error("local connection config did not override global setting")
	}
	if !resolveTermDisableInlineImages(settings, connections, metaBlock) {
		t.Error("block meta did not override connection/global settings")
	}
	metaFalse := &wavesrv.Block{Meta: map[string]any{
		"connection":               "ssh://box",
		"term:disableinlineimages": false,
	}}
	if resolveTermDisableInlineImages(settings, connections, metaFalse) {
		t.Error("false block meta did not override connection/global settings")
	}

	if !resolveTermReduceMotion(map[string]any{"window:reducedmotion": true}, false) {
		t.Error("window:reducedmotion setting not honored")
	}
	if !resolveTermReduceMotion(nil, true) {
		t.Error("desktop reduce motion not honored")
	}
	if resolveTermReduceMotion(map[string]any{"window:reducedmotion": false}, false) {
		t.Error("reduce motion defaulted to true")
	}
}

func TestWatchTerminalHostVisibilityAndReduceMotion(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	host := tsp.NewHost(tsp.HostOptions{Send: func(string) {}})
	defer host.Dispose()
	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term"})
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.watchTerminalHost("block-1", host)
	}, 600, 400)
	if !host.Snapshot().Visible {
		t.Fatal("terminal host not visible in its layout leaf")
	}
	if host.Snapshot().ReduceMotion {
		t.Fatal("reduce motion unexpectedly enabled")
	}
	tt.SetPreferences(ui.Preferences{ReduceMotion: true})
	tt.Frame()
	if !host.Snapshot().ReduceMotion {
		t.Fatal("desktop reduced-motion preference not propagated")
	}
	tt.SetPreferences(ui.Preferences{ReduceMotion: false})
	tt.Frame()
	if host.Snapshot().ReduceMotion {
		t.Fatal("reduced-motion preference did not clear")
	}

	other := testSnapshot("notes", map[string]any{"view": "notes"})
	other.Layout.RootNode.Children[0].Data.BlockID = "block-2"
	other.Blocks["block-2"] = &wavesrv.Block{OID: "block-2", Meta: map[string]any{"view": "notes"}}
	app.Snapshot.Set(other)
	tt.Frame()
	if host.Snapshot().Visible {
		t.Fatal("terminal host stayed visible after leaving the layout")
	}
	app.Snapshot.Set(snap)
	tt.Frame()
	if !host.Snapshot().Visible {
		t.Fatal("terminal host did not become visible again")
	}
}

func TestResolveTermBlockUsesSettingsAndMeta(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	state := app.termConfigState()
	state.mu.Lock()
	state.settings = map[string]any{
		"term:scrollback":          float64(6000),
		"term:disableinlineimages": false,
	}
	state.connections = map[string]map[string]any{}
	state.loaded = true
	state.mu.Unlock()

	plain := &wavesrv.Block{OID: "block-1", Meta: map[string]any{"view": "term"}}
	if got := app.resolveTermBlock(plain); got.Scrollback != 6000 || got.DisableInlineImages {
		t.Fatalf("plain block options = %+v, want 6000/false", got)
	}
	overridden := &wavesrv.Block{OID: "block-2", Meta: map[string]any{
		"view":                     "term",
		"term:scrollback":          float64(1200),
		"term:disableinlineimages": true,
	}}
	if got := app.resolveTermBlock(overridden); got.Scrollback != 1200 || !got.DisableInlineImages {
		t.Fatalf("meta block options = %+v, want 1200/true", got)
	}
}

func TestTerminalExitMessages(t *testing.T) {
	if got := terminalExitMessage(0); got != "Terminal disconnected" {
		t.Errorf("exit message 0 = %q", got)
	}
	if got := terminalExitMessage(7); got != "Terminal exited with code 7" {
		t.Errorf("exit message 7 = %q", got)
	}
	app := NewApp(nil)
	host := tsp.NewHost(tsp.HostOptions{Send: func(string) {}})
	defer host.Dispose()
	app.onTerminalExit(host, 0)
	if got := termHostUIFor(host).exitText.Peek(); got != "Terminal disconnected" {
		t.Fatalf("status after disconnect = %q", got)
	}
}

func newTSPRenderFixture(t *testing.T) (*tsp.Host, *ui.Signal[tsp.HostSnapshot], *[]string) {
	t.Helper()
	sent := &[]string{}
	var sig *ui.Signal[tsp.HostSnapshot]
	host := tsp.NewHost(tsp.HostOptions{
		Send:     func(data string) { *sent = append(*sent, data) },
		Cols:     func() int { return 100 },
		Features: nativeTSPFeatures(false),
		OnSnapshot: func(snapshot tsp.HostSnapshot) {
			if sig != nil {
				sig.Set(snapshot)
			}
		},
	})
	sig = ui.NewSignalFunc(host.Snapshot(), hostSnapshotEqual)
	t.Cleanup(host.Dispose)
	return host, sig, sent
}

func acceptTSP(t *testing.T, host *tsp.Host, verb string, body any) {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	host.Accept([]byte(tsp.EncodeTsp(verb, string(raw), nil)))
}

const testTinyPNGBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

func TestTSPImageHookClosableSurfaceAndDetach(t *testing.T) {
	host, sig, sent := newTSPRenderFixture(t)
	acceptTSP(t, host, "q", map[string]any{"q": "hello", "v": []int{1}, "app": "fixture"})
	acceptTSP(t, host, "o", map[string]any{
		"id": "page", "mode": "screen", "title": "Page", "closable": true,
	})
	host.Accept([]byte(tsp.EncodeTsp("b", testTinyPNGBase64, map[string]string{"id": "img-1", "mime": "image/png"})))
	acceptTSP(t, host, "f", map[string]any{
		"sf": "page", "s": 1,
		"ops": []any{
			[]any{"add", "img", "page", nil, map[string]any{
				"id": "img", "k": "image",
				"p": map[string]any{
					"blob": "img-1", "alt": "Shot",
					"actions": map[string]any{"click": "zoom"},
				},
			}},
		},
	})
	if blob := host.Blobs()["img-1"]; len(blob.Bytes) == 0 {
		t.Fatal("test PNG blob was not stored")
	}

	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		app.renderTSPHost("block-1", host, sig)
	}, 800, 600)
	if _, ok := tt.Find("Page"); !ok {
		t.Fatalf("surface tab missing: %v", tt.Texts())
	}
	if _, ok := tt.Find("Shot"); !ok {
		t.Fatalf("image label missing: %v", tt.Texts())
	}
	if err := tt.Click("Shot"); err != nil {
		t.Fatalf("click image: %v", err)
	}
	tt.Frame()
	if !tt.HasText("Image viewer") {
		t.Fatalf("image viewer dialog did not open: %v", tt.Texts())
	}
	if err := tt.Click("Close"); err != nil {
		t.Fatalf("close image viewer: %v", err)
	}
	tt.Frame()
	if tt.HasText("Image viewer") {
		t.Fatalf("image viewer dialog did not close: %v", tt.Texts())
	}

	if err := tt.Click("Close Page"); err != nil {
		t.Fatalf("click surface close: %v", err)
	}
	tt.Frame()
	if snapshot := host.Snapshot(); len(snapshot.Surfaces) != 0 {
		t.Fatalf("closable surface still open: %#v", snapshot)
	}
	if len(*sent) == 0 {
		t.Fatal("surface close sent no gone event")
	}

	// Detach hides a live page surface from the terminal's tabs and viewport.
	acceptTSP(t, host, "o", map[string]any{"id": "detached", "mode": "screen", "title": "Detached"})
	if !host.AttachPagePane("detached", "pane-2") {
		t.Fatal("AttachPagePane failed")
	}
	snapshot := host.Snapshot()
	if len(visibleSurfaces(snapshot)) != 0 {
		t.Fatalf("detached surface still visible in tabs: %#v", visibleSurfaces(snapshot))
	}
	if got := activeTSPSurface(snapshot); got != nil {
		t.Fatalf("detached surface still rendered by the terminal: %#v", got)
	}
	host.ReleasePagePane("detached", "pane-2")
	snapshot = host.Snapshot()
	if len(visibleSurfaces(snapshot)) != 1 || activeTSPSurface(snapshot) == nil {
		t.Fatalf("released surface not restored: %#v", snapshot)
	}
}

func TestTSPRenderForwardsSurfaceKeysWhenNegotiated(t *testing.T) {
	host, sig, sent := newTSPRenderFixture(t)
	acceptTSP(t, host, "q", map[string]any{
		"q": "hello", "v": []int{1}, "app": "fixture",
		"features": []string{tsp.SurfaceInputFeature},
	})
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "inline", "title": "Page"})
	acceptTSP(t, host, "f", map[string]any{
		"sf": "page", "s": 1,
		"ops": []any{
			[]any{"add", "go", "page", nil, map[string]any{
				"id": "go", "k": "button",
				"p": map[string]any{"text": "Go", "actions": map[string]any{"click": "go"}},
			}},
		},
	})
	if !host.SupportsSurfaceInput() {
		t.Fatal("surface input not negotiated with the guest")
	}
	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		app.renderTSPHost("block-1", host, sig)
	}, 600, 400)
	if err := tt.Focus("Go"); err != nil {
		t.Fatalf("focus Go: %v", err)
	}
	*sent = (*sent)[:0]
	tt.Key(0, ui.KeyEscape)
	joined := strings.Join(*sent, "\n")
	if !strings.Contains(joined, `"ev":"key"`) || !strings.Contains(joined, `"sf":"page"`) {
		t.Fatalf("surface key was not forwarded through SendKey: %q", joined)
	}
	decoded := strings.ReplaceAll(joined, tsp.ConPTYEscape, "\x1b")
	if !strings.Contains(decoded, `"seq":"\u001b"`) {
		t.Fatalf("forwarded key sequence = %q, want escape", joined)
	}
}

func TestEncodeSurfaceKey(t *testing.T) {
	cases := []struct {
		name string
		ev   ui.KeyEvent
		want string
	}{
		{"escape", ui.KeyEvent{Key: ui.KeyEscape}, "\x1b"},
		{"enter", ui.KeyEvent{Key: ui.KeyEnter}, "\r"},
		{"tab", ui.KeyEvent{Key: ui.KeyTab}, "\t"},
		{"backspace", ui.KeyEvent{Key: ui.KeyBackspace}, "\x7f"},
		{"up", ui.KeyEvent{Key: ui.KeyUp}, "\x1b[A"},
		{"shift up", ui.KeyEvent{Key: ui.KeyUp, Mods: ui.Shift}, "\x1b[1;2A"},
		{"f1", ui.KeyEvent{Key: ui.KeyF1}, "\x1bOP"},
		{"delete", ui.KeyEvent{Key: ui.KeyDelete}, "\x1b[3~"},
		{"page down", ui.KeyEvent{Key: ui.KeyPageDown}, "\x1b[6~"},
		{"ctrl a", ui.KeyEvent{Key: ui.KeyA, Mods: ui.Ctrl}, "\x01"},
		{"ctrl j", ui.KeyEvent{Key: ui.KeyJ, Mods: ui.Ctrl}, "\x1b[106;5u"},
		{"alt left", ui.KeyEvent{Key: ui.KeyLeft, Mods: ui.Alt}, "\x1b[1;3D"},
		{"letter", ui.KeyEvent{Key: ui.KeyA}, "a"},
		{"shift letter", ui.KeyEvent{Key: ui.KeyA, Mods: ui.Shift}, "A"},
		{"space", ui.KeyEvent{Key: ui.KeySpace}, " "},
		{"ctrl space", ui.KeyEvent{Key: ui.KeySpace, Mods: ui.Ctrl}, "\x1b[32;5u"},
	}
	for _, tc := range cases {
		got, ok := encodeSurfaceKey(tc.ev)
		if !ok || got != tc.want {
			t.Errorf("%s: encodeSurfaceKey = %q, %v; want %q", tc.name, got, ok, tc.want)
		}
	}
	if _, ok := encodeSurfaceKey(ui.KeyEvent{Key: ui.KeyUnknown}); ok {
		t.Error("unknown key should not encode")
	}
}
