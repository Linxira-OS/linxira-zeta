// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func testTSPPageSnapshot(hostID, surfaceID string) *wavesrv.Snapshot {
	return testSnapshot("tsp", map[string]any{
		"tsp:host":    hostID,
		"tsp:surface": surfaceID,
	})
}

func acceptTSPHello(t *testing.T, host *tsp.Host, features ...string) {
	t.Helper()
	body := map[string]any{"q": "hello", "v": []int{1}, "app": "fixture"}
	if len(features) > 0 {
		body["features"] = features
	}
	acceptTSP(t, host, "q", body)
}

func acceptTSPFrame(t *testing.T, host *tsp.Host, surface string, seq float64, ops ...any) {
	t.Helper()
	acceptTSP(t, host, "f", map[string]any{"sf": surface, "s": seq, "ops": ops})
}

func registerTestTSPHost(app *App, blockID string, host *tsp.Host, sig *ui.Signal[tsp.HostSnapshot]) {
	app.tspHosts[blockID] = host
	app.tspSnaps[blockID] = sig
	app.bumpTSPHostsRev()
}

func TestTSPPageBlockRendersAttachesForwardsKeysAndReleases(t *testing.T) {
	host, sig, sent := newTSPRenderFixture(t)
	acceptTSPHello(t, host, tsp.SurfaceInputFeature)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "body", "page", nil, map[string]any{
			"id": "body", "k": "text", "p": map[string]any{"text": "Page body"},
		}},
		[]any{"add", "go", "page", nil, map[string]any{
			"id": "go", "k": "button",
			"p": map[string]any{"text": "Go", "actions": map[string]any{"click": "go"}},
		}},
	)

	app := NewApp(nil)
	defer app.Close()
	registerTestTSPHost(app, "term-1", host, sig)
	app.Snapshot.Set(testTSPPageSnapshot("term-1", "page"))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 1000, 700)
	defer tt.Close()
	tt.Frame()

	if !tt.HasText("Page body") || !tt.HasText("Page") {
		t.Fatalf("detached page did not render surface: %v", tt.Texts())
	}
	snapshot := host.Snapshot()
	if got := snapshot.Detached["page"]; got != "block-1" {
		t.Fatalf("page attached to %q, want block-1", got)
	}
	if len(visibleSurfaces(snapshot)) != 0 {
		t.Fatalf("detached surface remained visible in terminal tabs: %#v", visibleSurfaces(snapshot))
	}

	if err := tt.Focus("Go"); err != nil {
		t.Fatalf("focus page button: %v", err)
	}
	*sent = (*sent)[:0]
	tt.Key(0, ui.KeyEscape)
	joined := strings.Join(*sent, "\n")
	if !strings.Contains(joined, `"ev":"key"`) || !strings.Contains(joined, `"sf":"page"`) {
		t.Fatalf("page key was not forwarded to the host: %q", joined)
	}

	// Removing the page leaf releases the surface back to its terminal host.
	app.Snapshot.Set(testSnapshot("notes", map[string]any{"title": "Scratch"}))
	tt.Frame()
	if got := host.Snapshot().Detached["page"]; got != "" {
		t.Fatalf("page unmount left surface attached to %q", got)
	}
}

func TestTSPPageRejectsUnboundWrongOwnerInlineAndKeptSurfaces(t *testing.T) {
	t.Run("unbound", func(t *testing.T) {
		app := NewApp(nil)
		defer app.Close()
		snap := testSnapshot("tsp", map[string]any{"title": "Unbound"})
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["block-1"])
		}, 600, 400)
		defer tt.Close()
		if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageUnbound)) {
			t.Fatalf("unbound page placeholder missing: %v", tt.Texts())
		}
	})

	t.Run("wrong owner", func(t *testing.T) {
		host, sig, _ := newTSPRenderFixture(t)
		acceptTSPHello(t, host)
		acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
		acceptTSPFrame(t, host, "page", 1,
			[]any{"add", "body", "page", nil, map[string]any{
				"id": "body", "k": "text", "p": map[string]any{"text": "Hidden page body"},
			}},
		)
		if !host.AttachPagePane("page", "other-block") {
			t.Fatal("pre-attach failed")
		}
		app := NewApp(nil)
		defer app.Close()
		registerTestTSPHost(app, "term-1", host, sig)
		snap := testTSPPageSnapshot("term-1", "page")
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["block-1"])
		}, 600, 400)
		defer tt.Close()
		tt.Frame()
		if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageOwnedElsewhere)) {
			t.Fatalf("wrong-owner placeholder missing: %v", tt.Texts())
		}
		if tt.HasText("Hidden page body") {
			t.Fatalf("wrong-owner page rendered another pane's surface: %v", tt.Texts())
		}
		if got := host.Snapshot().Detached["page"]; got != "other-block" {
			t.Fatalf("wrong-owner page changed ownership to %q", got)
		}
	})

	t.Run("inline and kept", func(t *testing.T) {
		host, sig, _ := newTSPRenderFixture(t)
		acceptTSPHello(t, host)
		acceptTSP(t, host, "o", map[string]any{"id": "inline-page", "mode": "inline", "title": "Inline"})
		acceptTSP(t, host, "o", map[string]any{"id": "kept-page", "mode": "screen", "title": "Kept"})
		acceptTSP(t, host, "x", map[string]any{"id": "kept-page", "keep": true})
		app := NewApp(nil)
		defer app.Close()
		registerTestTSPHost(app, "term-1", host, sig)

		for _, surfaceID := range []string{"inline-page", "kept-page"} {
			snap := testTSPPageSnapshot("term-1", surfaceID)
			tt := ui.NewTester(func() {
				app.renderTSPPageBlock(snap, snap.Blocks["block-1"])
			}, 600, 400)
			if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageNotDetachable)) {
				tt.Close()
				t.Fatalf("%s placeholder missing: %v", surfaceID, tt.Texts())
			}
			if got := host.Snapshot().Detached[surfaceID]; got != "" {
				tt.Close()
				t.Fatalf("%s attached to %q", surfaceID, got)
			}
			tt.Close()
		}
	})
}

func TestTSPPageLateHostBinding(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.Snapshot.Set(testTSPPageSnapshot("term-late", "page"))
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	defer tt.Close()
	tt.Frame()
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageUnbound)) {
		t.Fatalf("late-binding placeholder missing: %v", tt.Texts())
	}

	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "body", "page", nil, map[string]any{
			"id": "body", "k": "text", "p": map[string]any{"text": "Late bound body"},
		}},
	)
	registerTestTSPHost(app, "term-late", host, sig)
	waitForShellTestUI(t, tt, "late page host binding", func() bool {
		return host.Snapshot().Detached["page"] == "block-1" && tt.HasText("Late bound body")
	})
}

func TestTSPPageSurfaceCloseClosesBlockOrPaneChild(t *testing.T) {
	t.Run("leaf block", func(t *testing.T) {
		fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
			return nil, nil
		})
		app := NewApp(client)
		defer app.Close()
		attachShellRPC(app, client, rpc)

		host, sig, _ := newTSPRenderFixture(t)
		acceptTSPHello(t, host)
		acceptTSP(t, host, "o", map[string]any{
			"id": "page", "mode": "screen", "title": "Page", "closable": true,
		})
		acceptTSPFrame(t, host, "page", 1,
			[]any{"add", "body", "page", nil, map[string]any{
				"id": "body", "k": "text", "p": map[string]any{"text": "Closable body"},
			}},
		)
		registerTestTSPHost(app, "term-1", host, sig)
		snap := testTSPPageSnapshot("term-1", "page")
		app.Snapshot.Set(snap)
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["block-1"])
		}, 700, 500)
		defer tt.Close()
		tt.Frame()
		if !tt.HasText("Closable body") {
			t.Fatalf("page did not render: %v", tt.Texts())
		}
		if err := tt.Click(i18n.T(i18n.LocaleEnglish, i18n.CommonClose)); err != nil {
			t.Fatalf("click page close control: %v", err)
		}
		tt.Frame()
		waitForShellTest(t, "deleteblock", func() bool {
			return len(fake.callsOf("deleteblock")) > 0
		})
		calls := fake.callsOf("deleteblock")
		var payload struct {
			BlockID string `json:"blockid"`
		}
		if err := json.Unmarshal(calls[0].Data, &payload); err != nil {
			t.Fatalf("decode deleteblock: %v", err)
		}
		if payload.BlockID != "block-1" {
			t.Fatalf("deleteblock id = %q, want block-1", payload.BlockID)
		}
		tt.Frame()
		if got := len(fake.callsOf("deleteblock")); got != 1 {
			t.Fatalf("auto-close issued %d deleteblock calls, want 1", got)
		}
	})

	t.Run("pane child", func(t *testing.T) {
		fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
			return nil, nil
		})
		app := NewApp(client)
		defer app.Close()
		attachShellRPC(app, client, rpc)

		host, sig, _ := newTSPRenderFixture(t)
		acceptTSPHello(t, host)
		acceptTSP(t, host, "o", map[string]any{
			"id": "page", "mode": "screen", "title": "Page", "closable": true,
		})
		acceptTSPFrame(t, host, "page", 1,
			[]any{"add", "body", "page", nil, map[string]any{
				"id": "body", "k": "text", "p": map[string]any{"text": "Pane page body"},
			}},
		)
		registerTestTSPHost(app, "term-1", host, sig)
		snap := testSnapshot("pane", map[string]any{"pane:active": "child-1"})
		snap.Layout.RootNode.Children[0].Data.BlockID = "pane-1"
		snap.Blocks = map[string]*wavesrv.Block{
			"pane-1": {
				OID: "pane-1", Meta: map[string]any{"view": "pane", "pane:active": "child-1"},
				SubBlockIDs: []string{"child-1", "child-2"},
			},
			"child-1": {OID: "child-1", Meta: map[string]any{
				"view": "tsp", "tsp:host": "term-1", "tsp:surface": "page",
			}},
			"child-2": {OID: "child-2", Meta: map[string]any{"view": "notes", "title": "Sibling"}},
		}
		app.Snapshot.Set(snap)
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["child-1"])
		}, 700, 500)
		defer tt.Close()
		tt.Frame()
		if !tt.HasText("Pane page body") {
			t.Fatalf("pane page did not render: %v", tt.Texts())
		}
		host.CloseSurface("page")
		tt.Frame()
		waitForShellTest(t, "deletesubblock", func() bool {
			return len(fake.callsOf("deletesubblock")) > 0
		})
		var payload struct {
			BlockID string `json:"blockid"`
		}
		if err := json.Unmarshal(fake.callsOf("deletesubblock")[0].Data, &payload); err != nil {
			t.Fatalf("decode deletesubblock: %v", err)
		}
		if payload.BlockID != "child-1" {
			t.Fatalf("deletesubblock id = %q, want child-1", payload.BlockID)
		}
		if len(fake.callsOf("setmeta")) == 0 {
			t.Fatal("pane close did not activate the sibling tab")
		}
	})
}

type createBlockPayload struct {
	TabID    string `json:"tabid"`
	BlockDef struct {
		Meta map[string]any `json:"meta"`
	} `json:"blockdef"`
	TargetBlockID string `json:"targetblockid"`
	TargetAction  string `json:"targetaction"`
}

func decodeCreateBlockCall(t *testing.T, raw json.RawMessage) createBlockPayload {
	t.Helper()
	var payload createBlockPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatalf("decode createblock: %v (%s)", err, raw)
	}
	return payload
}

func TestOpenTSPPageBuildsSplitBlock(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"title": "Terminal"}))

	app.openTSPPage("block-1", tsp.Surface{ID: "page", Mode: tsp.SurfaceScreen, Title: "Page"})
	waitForShellTest(t, "createblock", func() bool {
		return len(fake.callsOf("createblock")) >= 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if payload.TabID != "tab-1" || payload.TargetBlockID != "block-1" || payload.TargetAction != "splitright" {
		t.Fatalf("createblock target = tab=%q block=%q action=%q", payload.TabID, payload.TargetBlockID, payload.TargetAction)
	}
	meta := payload.BlockDef.Meta
	if meta["view"] != "tsp" || meta["tsp:host"] != "block-1" || meta["tsp:surface"] != "page" {
		t.Fatalf("createblock meta = %v", meta)
	}

	app.openTSPPage("block-1", tsp.Surface{ID: "inline", Mode: tsp.SurfaceInline})
	app.openTSPPage("block-1", tsp.Surface{ID: "kept", Mode: tsp.SurfaceScreen, Kept: true})
	time.Sleep(20 * time.Millisecond)
	if got := len(fake.callsOf("createblock")); got != 1 {
		t.Fatalf("inline/kept surfaces opened %d extra createblock calls", got-1)
	}
}

func TestTSPHostDetachActionOpensPageInPane(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	app.Snapshot.Set(testSnapshot("term", map[string]any{"title": "Terminal"}))

	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	tt := ui.NewTester(func() {
		app.renderTSPHost("block-1", host, sig)
	}, 800, 500)
	defer tt.Close()
	tt.Frame()

	label := i18n.Tf(i18n.LocaleEnglish, i18n.TspOpenInPane, "Page")
	if _, ok := tt.Find(label); !ok {
		t.Fatalf("detach action %q missing: %v", label, tt.Texts())
	}
	if err := tt.Click(label); err != nil {
		t.Fatalf("click detach action: %v", err)
	}
	waitForShellTest(t, "detach createblock", func() bool {
		return len(fake.callsOf("createblock")) >= 1
	})
	payload := decodeCreateBlockCall(t, fake.callsOf("createblock")[0].Data)
	if payload.TargetBlockID != "block-1" || payload.TargetAction != "splitright" {
		t.Fatalf("detach target = block=%q action=%q", payload.TargetBlockID, payload.TargetAction)
	}
	meta := payload.BlockDef.Meta
	if meta["view"] != "tsp" || meta["tsp:host"] != "block-1" || meta["tsp:surface"] != "page" {
		t.Fatalf("detach meta = %v", meta)
	}
}

func TestTSPHostRendererPreservesDisclosureAcrossFrames(t *testing.T) {
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "card", "page", nil, map[string]any{
			"id": "card", "k": "card",
			"p": map[string]any{"head": "Details", "collapsible": true, "collapsed": true},
		}},
		[]any{"add", "secret", "card", nil, map[string]any{
			"id": "secret", "k": "text", "p": map[string]any{"text": "Disclosure body"},
		}},
	)
	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		app.renderTSPHost("block-1", host, sig)
	}, 800, 600)
	defer tt.Close()
	tt.Frame()
	if !tt.HasText("Details") || tt.HasText("Disclosure body") {
		t.Fatalf("initial collapsed card state wrong: %v", tt.Texts())
	}
	if err := tt.Click("Details"); err != nil {
		t.Fatalf("expand card: %v", err)
	}
	// The card carries `collapsed`, so the guest owns it: the click only
	// asks for the toggle, and the answer arrives as a fresh prop value.
	acceptTSPFrame(t, host, "page", 2,
		[]any{"set", "card", map[string]any{"collapsed": false}},
		[]any{"add", "next", "page", nil, map[string]any{
			"id": "next", "k": "text", "p": map[string]any{"text": "Second frame"},
		}},
	)
	tt.Frame()
	if !tt.HasText("Disclosure body") {
		t.Fatalf("controlled card did not expand after the guest echoed collapsed=false: %v", tt.Texts())
	}
	if !tt.HasText("Second frame") {
		t.Fatalf("streamed frame content missing: %v", tt.Texts())
	}
	// The reverse is the defect the fix targets: a later frame that folds
	// the card must take effect after the first paint.
	acceptTSPFrame(t, host, "page", 3,
		[]any{"set", "card", map[string]any{"collapsed": true}},
	)
	tt.Frame()
	if tt.HasText("Disclosure body") {
		t.Fatalf("controlled card ignored a later collapsed=true: %v", tt.Texts())
	}
}

func TestTSPPageRendererStateIndependentFromTerminal(t *testing.T) {
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "term-page", "mode": "screen", "title": "Terminal page"})
	acceptTSPFrame(t, host, "term-page", 1,
		[]any{"add", "card", "term-page", nil, map[string]any{
			"id": "card", "k": "card",
			"p": map[string]any{"head": "Terminal details", "collapsible": true, "collapsed": true},
		}},
		[]any{"add", "term-body", "card", nil, map[string]any{
			"id": "term-body", "k": "text", "p": map[string]any{"text": "Terminal secret"},
		}},
	)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "card", "page", nil, map[string]any{
			"id": "card", "k": "card",
			"p": map[string]any{"head": "Page details", "collapsible": true, "collapsed": true},
		}},
		[]any{"add", "page-body", "card", nil, map[string]any{
			"id": "page-body", "k": "text", "p": map[string]any{"text": "Page secret"},
		}},
	)
	if !host.AttachPagePane("page", "page-block") {
		t.Fatal("pre-attach page surface failed")
	}

	app := NewApp(nil)
	defer app.Close()
	registerTestTSPHost(app, "term-1", host, sig)
	snap := testSnapshot("tsp", map[string]any{})
	snap.Layout.RootNode.Children[0].Data.BlockID = "page-block"
	snap.Blocks = map[string]*wavesrv.Block{
		"page-block": {OID: "page-block", Meta: map[string]any{
			"view": "tsp", "tsp:host": "term-1", "tsp:surface": "page",
		}},
	}
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		ui.Row().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
				app.renderTSPHost("term-1", host, sig)
			})
			ui.Column().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
				app.renderTSPPageBlock(snap, snap.Blocks["page-block"])
			})
		})
	}, 1200, 700)
	defer tt.Close()
	tt.Frame()

	if !tt.HasText("Terminal details") || !tt.HasText("Page details") {
		t.Fatalf("both renderers missing cards: %v", tt.Texts())
	}
	if tt.HasText("Terminal secret") || tt.HasText("Page secret") {
		t.Fatalf("cards should start collapsed: %v", tt.Texts())
	}

	if err := tt.Click("Page details"); err != nil {
		t.Fatalf("expand page card: %v", err)
	}
	acceptTSPFrame(t, host, "page", 2,
		[]any{"set", "card", map[string]any{"collapsed": false}},
	)
	tt.Frame()
	if !tt.HasText("Page secret") || tt.HasText("Terminal secret") {
		t.Fatalf("page disclosure not independent: %v", tt.Texts())
	}

	if err := tt.Click("Terminal details"); err != nil {
		t.Fatalf("expand terminal card: %v", err)
	}
	acceptTSPFrame(t, host, "term-page", 2,
		[]any{"set", "card", map[string]any{"collapsed": false}},
	)
	tt.Frame()
	if !tt.HasText("Page secret") || !tt.HasText("Terminal secret") {
		t.Fatalf("both disclosures should be open: %v", tt.Texts())
	}

	if err := tt.Click("Page details"); err != nil {
		t.Fatalf("collapse page card: %v", err)
	}
	acceptTSPFrame(t, host, "page", 3,
		[]any{"set", "card", map[string]any{"collapsed": true}},
	)
	tt.Frame()
	if tt.HasText("Page secret") || !tt.HasText("Terminal secret") {
		t.Fatalf("collapsing page card affected terminal card: %v", tt.Texts())
	}

	acceptTSPFrame(t, host, "term-page", 2,
		[]any{"add", "update", "term-page", nil, map[string]any{
			"id": "update", "k": "text", "p": map[string]any{"text": "Terminal updated"},
		}},
	)
	tt.Frame()
	if !tt.HasText("Terminal secret") || !tt.HasText("Terminal updated") {
		t.Fatalf("terminal renderer lost state after frame: %v", tt.Texts())
	}
	if tt.HasText("Page secret") {
		t.Fatalf("terminal frame leaked into page renderer state: %v", tt.Texts())
	}
}

func TestTSPPageChromeLocalized(t *testing.T) {
	app := NewApp(nil)
	defer app.Close()
	app.applyFullConfig(map[string]any{"app:language": "zh-CN"}, "", "")
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{
		"id": "page", "mode": "screen", "title": "", "closable": true,
	})
	registerTestTSPHost(app, "term-1", host, sig)
	snap := testTSPPageSnapshot("term-1", "page")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["block-1"])
	}, 700, 500)
	tt.Frame()
	if !tt.HasText(i18n.T(i18n.LocaleChinese, i18n.TspPage)) {
		t.Fatalf("localized page title missing: %v", tt.Texts())
	}
	closeLabel := i18n.T(i18n.LocaleChinese, i18n.CommonClose)
	if _, ok := tt.Find(closeLabel); !ok {
		t.Fatalf("localized page close control %q missing: %v", closeLabel, tt.Texts())
	}

	tt.Close()
	unboundSnap := testSnapshot("tsp", map[string]any{"title": "Unbound"})
	tt2 := ui.NewTester(func() {
		app.renderTSPPageBlock(unboundSnap, unboundSnap.Blocks["block-1"])
	}, 600, 400)
	defer tt2.Close()
	if !tt2.HasText(i18n.T(i18n.LocaleChinese, i18n.TspPageUnbound)) {
		t.Fatalf("localized unbound placeholder missing: %v", tt2.Texts())
	}
}

// TestTSPHostTallTranscriptKeepsComposerAndPickerInsidePane covers the live
// defect end to end through renderTSPHost: a transcript far taller than the
// pane must scroll inside the surface, the composer must stay visible, and the
// working-directory layer must float centred instead of at the bottom edge.
func TestTSPHostTallTranscriptKeepsComposerAndPickerInsidePane(t *testing.T) {
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "inline", "title": "Page"})
	ops := make([]any, 0, 90)
	ops = append(ops,
		[]any{"add", "main", "page", nil, map[string]any{"id": "main", "k": "col"}},
		[]any{"add", "dock", "page", nil, map[string]any{"id": "dock", "k": "col"}},
		[]any{"add", "layer", "page", nil, map[string]any{"id": "layer", "k": "col"}},
	)
	for i := range 80 {
		id := fmt.Sprintf("line-%d", i)
		ops = append(ops, []any{"add", id, "main", nil, map[string]any{
			"id": id, "k": "text", "p": map[string]any{"text": "transcript line"},
		}})
	}
	ops = append(ops,
		[]any{"add", "composer", "dock", nil, map[string]any{
			"id": "composer", "k": "col", "p": map[string]any{"role": "zeta.editor"},
		}},
		[]any{"add", "prompt", "composer", nil, map[string]any{
			"id": "prompt", "k": "editor", "p": map[string]any{"text": "", "aria": "Prompt", "maxLines": 3},
		}},
		[]any{"add", "sheet", "layer", nil, map[string]any{
			"id": "sheet", "k": "overlay",
			"p": map[string]any{
				"role": "zeta.overlay.workdir", "head": "Working directory",
				"anchor": "center", "size": "md",
			},
		}},
		[]any{"add", "sheet-body", "sheet", nil, map[string]any{
			"id": "sheet-body", "k": "text", "p": map[string]any{"text": "Pick a directory"},
		}},
	)
	acceptTSPFrame(t, host, "page", 1, ops...)

	const height = 480
	app := NewApp(nil)
	defer app.Close()
	tt := ui.NewTester(func() {
		ui.Column().Style(blockStyle).Children(func() {
			ui.Column().Style(blockContentStyle).Children(func() {
				ui.Column().Style(terminalViewportStyle).Children(func() {
					app.renderTSPHost("block-1", host, sig)
				})
			})
		})
	}, 900, height)
	defer tt.Close()
	tt.Frame()

	prompt, ok := tt.Find("Prompt")
	if !ok {
		t.Fatalf("composer missing: %v", tt.Texts())
	}
	if prompt.Y < 0 || prompt.Y+prompt.H > height+0.5 {
		t.Fatalf("composer outside the pane: %+v (bottom %v > %d)", prompt, prompt.Y+prompt.H, height)
	}
	panel, ok := tt.Find("Pick a directory")
	if !ok {
		t.Fatalf("working-directory layer missing: %v", tt.Texts())
	}
	if panel.Y < 0 || panel.Y+panel.H > height+0.5 {
		t.Fatalf("layer outside the pane: %+v", panel)
	}
	centre := panel.Y + panel.H/2
	if centre < 160 || centre > 320 {
		t.Fatalf("layer parked at the pane edge: %+v (centre %v)", panel, centre)
	}
	first, ok := tt.Find("transcript line")
	if !ok {
		t.Fatalf("transcript missing: %v", tt.Texts())
	}
	if first.Y >= 0 {
		t.Fatalf("transcript did not scroll inside the surface: first row at %v", first.Y)
	}
}

// tspPageWorkspace builds the workspace holding the terminal block and, when
// pageID is set, its detached page block, both reachable in the layout.
func tspPageWorkspace(pageID string) *wavesrv.Snapshot {
	snap := testSnapshot("term", map[string]any{"view": "term", "title": "Terminal"})
	snap.Blocks["block-1"] = &wavesrv.Block{OID: "block-1", Meta: map[string]any{"view": "term", "title": "Terminal"}}
	if pageID == "" {
		return snap
	}
	snap.Blocks[pageID] = &wavesrv.Block{OID: pageID, Meta: map[string]any{
		"view": "tsp", "tsp:host": "block-1", "tsp:surface": "page",
	}}
	snap.Layout.RootNode = &wavesrv.LayoutNode{
		ID: "root", FlexDirection: "row", Size: 10,
		Children: []*wavesrv.LayoutNode{
			{ID: "leaf", FlexDirection: "row", Size: 10, Data: &wavesrv.LayoutData{BlockID: "block-1"}},
			{ID: "leaf-page", FlexDirection: "row", Size: 10, Data: &wavesrv.LayoutData{BlockID: pageID}},
		},
	}
	snap.Tab.BlockIDs = []string{"block-1", pageID}
	return snap
}

// tspPageFixture builds the app, RPC fake and a host with a live screen
// surface ready to detach.
func tspPageFixture(t *testing.T) (*App, *shellRPCFake, *tsp.Host, *ui.Signal[tsp.HostSnapshot], *[]string) {
	t.Helper()
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		if cmd == "createblock" {
			return "block:new-1", nil
		}
		return nil, nil
	})
	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	host, sig, sent := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{
		"id": "page", "mode": "screen", "title": "Page", "closable": true,
	})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "body", "page", nil, map[string]any{
			"id": "body", "k": "text", "p": map[string]any{"text": "Page body"},
		}},
	)
	registerTestTSPHost(app, "block-1", host, sig)
	return app, fake, host, sig, sent
}

func TestTSPPageDetachCloseReopenClosedLoop(t *testing.T) {
	app, fake, host, sig, _ := tspPageFixture(t)
	snap := tspPageWorkspace("")
	app.Snapshot.Set(snap)
	// The renderer mounts the terminal surface strip; once the page block
	// exists the same function repaints it as a detached page.
	pageOpen := ui.NewSignal(false)
	pageSig := ui.NewSignal(snap)
	tt := ui.NewTester(func() {
		ui.Row().Style(s.Width(s.Fill), s.Height(s.Fill)).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
				app.renderTSPHost("block-1", host, sig)
			})
			ui.Dynamic(func() {
				current := pageSig.Get()
				if !pageOpen.Get() {
					return
				}
				if block := current.Blocks["page-1"]; block != nil {
					ui.Column().Style(s.Grow(1), s.MinHeight(s.Px(0))).Children(func() {
						app.renderTSPPageBlock(current, block)
					})
				}
			})
		})
	}, 1100, 700)
	defer tt.Close()
	tt.Frame()

	detach := i18n.Tf(i18n.LocaleEnglish, i18n.TspOpenInPane, "Page")
	if err := tt.Click(detach); err != nil {
		t.Fatalf("click detach: %v", err)
	}
	waitForShellTest(t, "detach createblock", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})

	// The backend creates the page block.
	next := tspPageWorkspace("page-1")
	app.Snapshot.Set(next)
	pageSig.Set(next)
	pageOpen.Set(true)
	waitForShellTestUI(t, tt, "page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})

	// Closing the page is a guest close for a closable surface: the guest gets
	// `gone`, and only the page block is deleted — never the terminal.
	if err := tt.Click(i18n.T(i18n.LocaleEnglish, i18n.TspPageClose)); err != nil {
		t.Fatalf("click page close: %v", err)
	}
	tt.Frame()
	waitForShellTest(t, "page close deleteblock", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
	if got := host.Snapshot().Detached["page"]; got != "" {
		t.Fatalf("page close left the surface detached to %q", got)
	}
	if surface := findTSPSurface(host.Snapshot(), "page"); surface != nil {
		t.Fatalf("page close left the closable guest surface open: %#v", *surface)
	}
	calls := fake.callsOf("deleteblock")
	var payload struct {
		BlockID string `json:"blockid"`
	}
	if err := json.Unmarshal(calls[0].Data, &payload); err != nil {
		t.Fatalf("decode deleteblock: %v", err)
	}
	if payload.BlockID != "page-1" {
		t.Fatalf("page close deleted %q, want page-1 (never the terminal)", payload.BlockID)
	}
	if got := len(fake.callsOf("controllerdestroy")); got != 0 {
		t.Fatalf("page close destroyed %d terminal controllers", got)
	}

	// The page block disappears from the workspace.
	pageOpen.Set(false)
	closed := tspPageWorkspace("")
	app.Snapshot.Set(closed)
	pageSig.Set(closed)
	tt.Frame()
	if got := host.Snapshot().Detached["page"]; got != "" {
		t.Fatalf("surface still detached after block removal: %q", got)
	}

	// The guest opens its page again after running its onClose; reopening
	// detaches it into exactly one new page block, which attaches again.
	acceptTSP(t, host, "o", map[string]any{
		"id": "page", "mode": "screen", "title": "Page", "closable": true,
	})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "body", "page", nil, map[string]any{
			"id": "body", "k": "text", "p": map[string]any{"text": "Page body"},
		}},
	)
	tt.Frame()
	if err := tt.Click(detach); err != nil {
		t.Fatalf("reopen detach: %v", err)
	}
	waitForShellTest(t, "reopen createblock", func() bool {
		return len(fake.callsOf("createblock")) == 2
	})
	reopened := tspPageWorkspace("page-1")
	app.Snapshot.Set(reopened)
	pageSig.Set(reopened)
	pageOpen.Set(true)
	waitForShellTestUI(t, tt, "page reattach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})
	if got := app.tspPageBlockFor("block-1", "page"); got != "page-1" {
		t.Fatalf("page block after reopen = %q, want page-1", got)
	}
	if got := len(fake.callsOf("createblock")); got != 2 {
		t.Fatalf("closed loop issued %d createblock calls, want 2", got)
	}
}

// countTSPGoneFrames counts the `gone` events sent to the guest for surfaceID.
func countTSPGoneFrames(frames []string, surfaceID string) int {
	count := 0
	for _, frame := range frames {
		if strings.Contains(frame, `"ev":"gone"`) && strings.Contains(frame, `"sf":"`+surfaceID+`"`) {
			count++
		}
	}
	return count
}

// TestTSPPageCloseControlClosesGuestAndKeepsTerminal covers the close parity
// defect: the page-header close must tell a closable guest its page closed —
// the same `gone` the surface tab ✕ sends — so a fullscreen app runs its
// onClose instead of reappearing on the terminal viewport. Only the page block
// goes away and focus returns to the terminal.
func TestTSPPageCloseControlClosesGuestAndKeepsTerminal(t *testing.T) {
	app, fake, host, _, sent := tspPageFixture(t)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	waitForShellTestUI(t, tt, "page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})

	before := len(*sent)
	if err := tt.Click(i18n.T(i18n.LocaleEnglish, i18n.TspPageClose)); err != nil {
		t.Fatalf("click page close: %v", err)
	}
	tt.Frame()
	waitForShellTest(t, "page close deleteblock", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
	if got := countTSPGoneFrames((*sent)[before:], "page"); got != 1 {
		t.Fatalf("page close sent %d gone events, want 1: %v", got, (*sent)[before:])
	}
	if surface := findTSPSurface(host.Snapshot(), "page"); surface != nil {
		t.Fatalf("page close left the closable guest surface open: %#v", *surface)
	}
	calls := fake.callsOf("deleteblock")
	var payload struct {
		BlockID string `json:"blockid"`
	}
	if err := json.Unmarshal(calls[0].Data, &payload); err != nil {
		t.Fatalf("decode deleteblock: %v", err)
	}
	if payload.BlockID != "page-1" {
		t.Fatalf("page close deleted %q, want page-1 (never the terminal)", payload.BlockID)
	}
	if got := len(fake.callsOf("controllerdestroy")); got != 0 {
		t.Fatalf("page close destroyed %d terminal controllers", got)
	}
	if app.Snapshot.Peek().Blocks["block-1"] == nil {
		t.Fatal("page close removed the terminal block")
	}
	if got := app.focusedNode.Peek(); got != "leaf" {
		t.Fatalf("page close focused %q, want the terminal leaf", got)
	}
	for _, command := range fake.callCommands() {
		if command != "deleteblock" {
			t.Fatalf("page close issued %q; the page close must not touch the terminal", command)
		}
	}
}

// TestTSPPageCloseControlKeepsNonClosableSurface covers the presentation-only
// half of the contract: a surface the guest did not mark closable must survive
// the page close and simply return to the terminal tab strip.
func TestTSPPageCloseControlKeepsNonClosableSurface(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	host, sig, sent := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	acceptTSPFrame(t, host, "page", 1,
		[]any{"add", "body", "page", nil, map[string]any{
			"id": "body", "k": "text", "p": map[string]any{"text": "Page body"},
		}},
	)
	registerTestTSPHost(app, "block-1", host, sig)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	waitForShellTestUI(t, tt, "non-closable page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})

	before := len(*sent)
	if err := tt.Click(i18n.T(i18n.LocaleEnglish, i18n.TspPageClose)); err != nil {
		t.Fatalf("click page close: %v", err)
	}
	tt.Frame()
	waitForShellTest(t, "non-closable page close deleteblock", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
	if got := len(*sent); got != before {
		t.Fatalf("non-closable page close sent guest frames: %v", (*sent)[before:])
	}
	snapshot := host.Snapshot()
	if surface := findTSPSurface(snapshot, "page"); surface == nil {
		t.Fatal("non-closable page close closed the guest surface")
	}
	if got := snapshot.Detached["page"]; got != "" {
		t.Fatalf("non-closable page close left the surface detached to %q", got)
	}
	if visible := visibleSurfaces(snapshot); len(visible) != 1 || visible[0].ID != "page" {
		t.Fatalf("non-closable surface did not return to the terminal strip: %#v", visible)
	}
	var payload struct {
		BlockID string `json:"blockid"`
	}
	if err := json.Unmarshal(fake.callsOf("deleteblock")[0].Data, &payload); err != nil {
		t.Fatalf("decode deleteblock: %v", err)
	}
	if payload.BlockID != "page-1" {
		t.Fatalf("page close deleted %q, want page-1 (never the terminal)", payload.BlockID)
	}
	if got := len(fake.callsOf("controllerdestroy")); got != 0 {
		t.Fatalf("page close destroyed %d terminal controllers", got)
	}
}

// TestTSPPageCloseIsIdempotent covers both orders of the close race: the page
// header closing twice, and a guest that answers with its own `x` close. The
// closing flag must make the second close a no-op, and the terminal block must
// never be deleted.
func TestTSPPageCloseIsIdempotent(t *testing.T) {
	t.Run("header close twice", func(t *testing.T) {
		app, fake, host, _, sent := tspPageFixture(t)
		snap := tspPageWorkspace("page-1")
		app.Snapshot.Set(snap)
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
		}, 700, 500)
		defer tt.Close()
		waitForShellTestUI(t, tt, "page attach", func() bool {
			return host.Snapshot().Detached["page"] == "page-1"
		})
		state := app.tspPages["page-1"]
		if state == nil {
			t.Fatal("page state missing after attach")
		}

		before := len(*sent)
		app.closeTSPPage(state)
		app.closeTSPPage(state)
		tt.Frame()
		waitForShellTest(t, "page close deleteblock", func() bool {
			return len(fake.callsOf("deleteblock")) == 1
		})
		if got := countTSPGoneFrames((*sent)[before:], "page"); got != 1 {
			t.Fatalf("double page close sent %d gone events, want 1: %v", got, (*sent)[before:])
		}
		if got := len(fake.callsOf("deleteblock")); got != 1 {
			t.Fatalf("double page close issued %d deleteblock calls, want 1", got)
		}
		var payload struct {
			BlockID string `json:"blockid"`
		}
		if err := json.Unmarshal(fake.callsOf("deleteblock")[0].Data, &payload); err != nil {
			t.Fatalf("decode deleteblock: %v", err)
		}
		if payload.BlockID != "page-1" {
			t.Fatalf("page close deleted %q, want page-1 (never the terminal)", payload.BlockID)
		}
		if app.Snapshot.Peek().Blocks["block-1"] == nil {
			t.Fatal("double page close removed the terminal block")
		}
	})

	t.Run("guest close then header close", func(t *testing.T) {
		app, fake, host, _, sent := tspPageFixture(t)
		snap := tspPageWorkspace("page-1")
		app.Snapshot.Set(snap)
		tt := ui.NewTester(func() {
			app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
		}, 700, 500)
		defer tt.Close()
		waitForShellTestUI(t, tt, "page attach", func() bool {
			return host.Snapshot().Detached["page"] == "page-1"
		})
		state := app.tspPages["page-1"]
		if state == nil {
			t.Fatal("page state missing after attach")
		}

		// The guest closes its own surface; the page auto-closes once.
		before := len(*sent)
		acceptTSP(t, host, "x", map[string]any{"id": "page"})
		tt.Frame()
		waitForShellTest(t, "guest close deletes the page block", func() bool {
			return len(fake.callsOf("deleteblock")) == 1
		})
		// A later page close is idempotent: no second delete and no guest frame.
		app.closeTSPPage(state)
		tt.Frame()
		if got := len(fake.callsOf("deleteblock")); got != 1 {
			t.Fatalf("close after guest close issued %d deleteblock calls, want 1", got)
		}
		if got := len(*sent); got != before {
			t.Fatalf("close after guest close sent guest frames: %v", (*sent)[before:])
		}
		var payload struct {
			BlockID string `json:"blockid"`
		}
		if err := json.Unmarshal(fake.callsOf("deleteblock")[0].Data, &payload); err != nil {
			t.Fatalf("decode deleteblock: %v", err)
		}
		if payload.BlockID != "page-1" {
			t.Fatalf("guest close deleted %q, want page-1 (never the terminal)", payload.BlockID)
		}
		if app.Snapshot.Peek().Blocks["block-1"] == nil {
			t.Fatal("guest close removed the terminal block")
		}
	})
}

func TestTSPPageGuestCloseClosesBlock(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page", "closable": true})
	registerTestTSPHost(app, "block-1", host, sig)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	tt.Frame()
	if host.Snapshot().Detached["page"] != "page-1" {
		t.Fatalf("page did not attach: %q", host.Snapshot().Detached["page"])
	}

	// A guest-initiated close (keep=false) must not leave a zombie block.
	acceptTSP(t, host, "x", map[string]any{"id": "page"})
	tt.Frame()
	waitForShellTest(t, "guest close deletes the page block", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
	if got := host.Snapshot().Detached["page"]; got != "" {
		t.Fatalf("guest close left attachment to %q", got)
	}
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageClosed)) {
		t.Fatalf("closed page placeholder missing: %v", tt.Texts())
	}
}

func TestTSPPageOwnerTerminalRemovalClosesZombiePage(t *testing.T) {
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	defer app.Close()
	attachShellRPC(app, client, rpc)
	host, sig, _ := newTSPRenderFixture(t)
	acceptTSPHello(t, host)
	acceptTSP(t, host, "o", map[string]any{"id": "page", "mode": "screen", "title": "Page"})
	registerTestTSPHost(app, "block-1", host, sig)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	tt.Frame()
	if host.Snapshot().Detached["page"] != "page-1" {
		t.Fatalf("page did not attach: %q", host.Snapshot().Detached["page"])
	}

	// The terminal block is removed (tab closed): its host is disposed and
	// the detached page must not survive as an unbound zombie.
	snap = testSnapshot("notes", map[string]any{"title": "Scratch"})
	app.Snapshot.Set(snap)
	app.resetTerminalBlock("block-1")
	waitForShellTest(t, "terminal removal deletes the page block", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
	var payload struct {
		BlockID string `json:"blockid"`
	}
	if err := json.Unmarshal(fake.callsOf("deleteblock")[0].Data, &payload); err != nil {
		t.Fatalf("decode deleteblock: %v", err)
	}
	if payload.BlockID != "page-1" {
		t.Fatalf("zombie page cleanup deleted %q, want page-1", payload.BlockID)
	}
}

func TestTSPPageFocusesExistingBlockInsteadOfDuplicating(t *testing.T) {
	app, fake, host, sig, _ := tspPageFixture(t)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	waitForShellTestUI(t, tt, "page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1"
	})

	before := len(fake.callsOf("createblock"))
	app.openTSPPage("block-1", tsp.Surface{ID: "page", Mode: tsp.SurfaceScreen, Title: "Page"})
	time.Sleep(20 * time.Millisecond)
	if got := len(fake.callsOf("createblock")); got != before {
		t.Fatalf("open of an attached surface issued %d createblock calls", got-before)
	}
	if got := app.focusedNode.Peek(); got != "leaf-page" {
		t.Fatalf("open of an attached surface focused %q, want leaf-page", got)
	}

	// A stray second block with the same meta cannot attach a second
	// renderer: the live owner keeps the surface.
	dup := tspPageWorkspace("page-1")
	dup.Blocks["page-2"] = &wavesrv.Block{OID: "page-2", Meta: map[string]any{
		"view": "tsp", "tsp:host": "block-1", "tsp:surface": "page",
	}}
	app.Snapshot.Set(dup)
	tt.Frame()
	if got := host.Snapshot().Detached["page"]; got != "page-1" {
		t.Fatalf("duplicate page block took ownership: %q", got)
	}
	_ = sig
}

func TestTSPPageReclaimsSurfaceFromDeadOwner(t *testing.T) {
	app, _, host, sig, _ := tspPageFixture(t)
	// A previous page block owned the surface, then went away without its
	// cleanup running (window closed, restore raced the delete).
	if !host.AttachPagePane("page", "dead-page") {
		t.Fatal("pre-attach failed")
	}
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	waitForShellTestUI(t, tt, "page reclaim", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})
	_ = sig
}

func TestTSPPageEscapeNeverClosesBlocks(t *testing.T) {
	app, fake, host, sig, _ := tspPageFixture(t)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 700, 500)
	defer tt.Close()
	waitForShellTestUI(t, tt, "page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})
	_ = sig

	tt.Key(0, ui.KeyEscape)
	tt.Frame()
	if got := len(fake.callsOf("deleteblock")); got != 0 {
		t.Fatalf("Escape issued %d deleteblock calls", got)
	}
	if got := host.Snapshot().Detached["page"]; got != "page-1" {
		t.Fatalf("Escape released the page: %q", got)
	}
	if !tt.HasText("Page body") {
		t.Fatalf("Escape closed the page view: %v", tt.Texts())
	}
}

func TestTSPPageCloseControlVisibleAtNarrowWidth(t *testing.T) {
	app, fake, host, sig, _ := tspPageFixture(t)
	snap := tspPageWorkspace("page-1")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTSPPageBlock(snap, snap.Blocks["page-1"])
	}, 360, 640)
	defer tt.Close()
	waitForShellTestUI(t, tt, "narrow page attach", func() bool {
		return host.Snapshot().Detached["page"] == "page-1" && tt.HasText("Page body")
	})
	_ = sig
	closeLabel := i18n.T(i18n.LocaleEnglish, i18n.TspPageClose)
	if _, ok := tt.Find(closeLabel); !ok {
		t.Fatalf("close control %q missing at 360px: %v", closeLabel, tt.Texts())
	}
	if !tt.HasText(i18n.T(i18n.LocaleEnglish, i18n.TspPageHint)) {
		t.Fatalf("page hint missing at 360px: %v", tt.Texts())
	}
	if err := tt.Click(closeLabel); err != nil {
		t.Fatalf("close control unreachable at 360px: %v", err)
	}
	waitForShellTest(t, "narrow close", func() bool {
		return len(fake.callsOf("deleteblock")) == 1
	})
}

func TestTSPPageMenuEntryTracksSurfaceAvailability(t *testing.T) {
	app, fake, host, sig, sent := tspPageFixture(t)
	snap := tspPageWorkspace("")
	app.Snapshot.Set(snap)
	tt := ui.NewTester(func() {
		app.renderTerminalStatusBar(snap.Blocks["block-1"], nil)
	}, 900, 300)
	defer tt.Close()
	tt.Frame()

	// With a live detachable surface the menu offers it with its title.
	guestFrames := len(*sent)
	if err := tt.RightClick("Standard session"); err != nil {
		t.Fatalf("right-click terminal status: %v", err)
	}
	menu := tt.Menu()
	if !containsMenuLabel(menu, "Page") {
		t.Fatalf("terminal menu = %v, missing the page entry", menu)
	}
	if err := tt.ChooseMenuItem("Page"); err != nil {
		t.Fatalf("choose page entry: %v", err)
	}
	waitForShellTest(t, "menu page open", func() bool {
		return len(fake.callsOf("createblock")) == 1
	})
	if got := len(*sent); got != guestFrames {
		t.Fatalf("opening a page sent %d guest frames: %v", got-guestFrames, (*sent)[guestFrames:])
	}

	// With the page open, choosing the same entry focuses its block.
	open := tspPageWorkspace("page-1")
	app.Snapshot.Set(open)
	tt.Frame()
	guestFrames = len(*sent)
	if err := tt.RightClick("Standard session"); err != nil {
		t.Fatalf("right-click with an open page: %v", err)
	}
	if err := tt.ChooseMenuItem("Page"); err != nil {
		t.Fatalf("choose open page entry: %v", err)
	}
	if got := len(fake.callsOf("createblock")); got != 1 {
		t.Fatalf("focusing an open page issued %d createblock calls", got-1)
	}
	if got := app.focusedNode.Peek(); got != "leaf-page" {
		t.Fatalf("menu focus = %q, want leaf-page", got)
	}
	if got := len(*sent); got != guestFrames {
		t.Fatalf("focusing a page sent %d guest frames: %v", got-guestFrames, (*sent)[guestFrames:])
	}
	for _, command := range fake.callCommands() {
		switch command {
		case "createblock", "setmeta":
		default:
			t.Fatalf("page navigation issued %q; navigation must be presentation only", command)
		}
	}

	// Once the host has no detachable surface the entry disappears.
	acceptTSP(t, host, "o", map[string]any{"id": "other", "mode": "inline"})
	host.CloseSurface("page")
	tt.Frame()
	if err := tt.RightClick("Standard session"); err != nil {
		t.Fatalf("right-click after close: %v", err)
	}
	if menu := tt.Menu(); containsMenuLabel(menu, "Page") {
		t.Fatalf("page entry stayed after the surface closed: %v", menu)
	}
	_ = sig
}

func containsMenuLabel(menu []string, label string) bool {
	for _, item := range menu {
		if item == label {
			return true
		}
	}
	return false
}
