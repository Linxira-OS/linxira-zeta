// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
)

// terminalGrid is a columns/rows pair a terminal termsize RPC carries.
type terminalGrid struct {
	cols, rows int
}

func (g terminalGrid) String() string { return fmt.Sprintf("%dx%d", g.cols, g.rows) }

// terminalTermsizes returns the grid sizes sent as termsize fields of
// controllerinput RPCs, in order. Controller resyncs are tracked separately:
// they attach a controller, not resize an attached PTY.
func terminalTermsizes(fake *shellRPCFake) []terminalGrid {
	var sizes []terminalGrid
	for _, call := range fake.callsOf("controllerinput") {
		var payload struct {
			TermSize *struct {
				Cols int `json:"cols"`
				Rows int `json:"rows"`
			} `json:"termsize"`
		}
		if json.Unmarshal(call.Data, &payload) != nil || payload.TermSize == nil {
			continue
		}
		sizes = append(sizes, terminalGrid{cols: payload.TermSize.Cols, rows: payload.TermSize.Rows})
	}
	return sizes
}

// waitTerminalTermsizesSettled waits until at least one termsize RPC arrived
// and the count held still for a moment, so MyGo's asynchronous Conn
// notification cannot race the assertion.
func waitTerminalTermsizesSettled(t *testing.T, fake *shellRPCFake, what string) []terminalGrid {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	last := -1
	stableSince := time.Now()
	for {
		sizes := terminalTermsizes(fake)
		if len(sizes) >= 1 && len(sizes) == last && time.Since(stableSince) >= 40*time.Millisecond {
			return sizes
		}
		if len(sizes) != last {
			last = len(sizes)
			stableSince = time.Now()
		}
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for termsize RPCs to settle during %s; sizes=%v", what, sizes)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// settleTerminalGrid frames until the grid size stops changing across two
// frames with no new termsize RPC between them. The first mount can report a
// provisional row count before the tester's layout settles; measuring from
// the provisional grid would read the one-time settle as a key-driven resize.
func settleTerminalGrid(t *testing.T, tt *ui.Tester, tb *term.Block, fake *shellRPCFake) {
	t.Helper()
	lastCols, lastRows := -1, -1
	for range 12 {
		tt.Frame()
		waitTerminalTermsizesSettled(t, fake, "grid settle")
		cols, rows := tb.Terminal().Size()
		if cols == lastCols && rows == lastRows {
			return
		}
		lastCols, lastRows = cols, rows
	}
	t.Fatalf("terminal grid never settled (last %dx%d)", lastCols, lastRows)
}

// promptPosition returns the row of text holding marker and how many rows
// hold it.
func promptPosition(text, marker string) (row, count int) {
	row = -1
	for i, line := range strings.Split(text, "\n") {
		if strings.Contains(line, marker) {
			if row < 0 {
				row = i
			}
			count++
		}
	}
	return row, count
}

const terminalResizePrompt = "zeta-resize-probe>"

// newTerminalResizeTest mounts one terminal block in the native shell and
// returns it with the fake RPC that records its termsize calls.
func newTerminalResizeTest(t *testing.T) (*App, *shellRPCFake, *ui.Tester, *term.Block) {
	t.Helper()
	fake, client, rpc := newShellRPCFake(t, func(cmd string, raw json.RawMessage) (any, error) {
		return nil, nil
	})
	app := NewApp(client)
	t.Cleanup(app.Close)
	attachShellRPC(app, client, rpc)
	seedTermConfigForTest(app, rpc, map[string]any{}, map[string]map[string]any{})

	snap := testSnapshot("term", map[string]any{"title": "Terminal", "view": "term", "controller": "shell"})
	app.Snapshot.Set(snap)
	app.Tabs.Set([]TabEntry{{ID: "tab-1", Name: "Work"}})
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	tt := ui.NewTester(app.View, 900, 600)
	t.Cleanup(tt.Close)
	tt.Frame()
	tb := app.termBlocks["block-1"]
	if tb == nil {
		if _, _, _, err := app.ensureTerminal(snap, snap.Blocks["block-1"]); err != nil {
			t.Skipf("native VT library unavailable: %v", err)
		}
		tb = app.termBlocks["block-1"]
	}
	if tb == nil {
		t.Fatal("terminal block was not mounted")
	}
	if err := tt.Focus("Terminal"); err != nil {
		t.Fatalf("focus terminal: %v", err)
	}
	settleTerminalGrid(t, tt, tb, fake)
	// The first real key can still settle one dock/status row that the
	// synthetic first frame did not; absorb that one-time change before any
	// test takes its baseline, so the assertions measure key repetition.
	tt.Key(0, ui.KeyEscape)
	settleTerminalGrid(t, tt, tb, fake)
	return app, fake, tt, tb
}

// TestTerminalGridStaysPutAcrossKeys pins the live-trial defect where every
// keypress moved the terminal content up one row and printed another prompt:
// typing must not resize the PTY (no termsize RPC), change the grid rows, or
// move the prompt.
func TestTerminalGridStaysPutAcrossKeys(t *testing.T) {
	app, fake, tt, tb := newTerminalResizeTest(t)

	initial := waitTerminalTermsizesSettled(t, fake, "initial mount")
	cols, rows := tb.Terminal().Size()
	for i, size := range initial {
		if size.cols < 1 || size.rows < 1 {
			t.Fatalf("initial termsize RPC %d = %v, want a positive grid", i, size)
		}
		if i > 0 && size == initial[i-1] {
			t.Fatalf("initial mount repeated an unchanged termsize: %v", initial)
		}
	}
	if got := initial[len(initial)-1]; got != (terminalGrid{cols: cols, rows: rows}) {
		t.Fatalf("last initial termsize = %v, VT grid = %dx%d (all %v)", got, cols, rows, initial)
	}
	if cols == defaultTermCols && rows == defaultTermRows {
		t.Fatalf("initial grid = %dx%d, the terminal was not fitted to its viewport", cols, rows)
	}
	recordedCols, recordedRows := app.termSize("block-1")
	if recordedCols != cols || recordedRows != rows {
		t.Fatalf("recorded grid = %dx%d, VT grid = %dx%d", recordedCols, recordedRows, cols, rows)
	}
	view, ok := tt.Find("Terminal")
	if !ok {
		t.Fatal("terminal view not found")
	}

	tb.Terminal().Feed([]byte("\x1b[2J\x1b[H" + terminalResizePrompt + " "))
	tt.Frame()
	baselineRow, baselineCount := promptPosition(tb.Terminal().Text(), terminalResizePrompt)
	if baselineCount != 1 {
		t.Fatalf("prompt appears %d times before typing: %q", baselineCount, tb.Terminal().Text())
	}

	for i := range 40 {
		switch i % 4 {
		case 0:
			tt.Key(0, ui.KeyEscape)
		case 1:
			tt.Key(0, ui.KeyBackspace)
		case 2:
			tt.Key(0, ui.KeyA)
		case 3:
			tt.Type("a")
		}
	}

	after := waitTerminalTermsizesSettled(t, fake, "40 keys")
	if !slices.Equal(initial, after) {
		t.Fatalf("40 keys sent termsize RPCs: before=%v after=%v", initial, after)
	}
	colsAfter, rowsAfter := tb.Terminal().Size()
	if colsAfter != cols || rowsAfter != rows {
		t.Fatalf("VT grid changed after 40 keys: %dx%d -> %dx%d", cols, rows, colsAfter, rowsAfter)
	}
	if recordedCols, recordedRows := app.termSize("block-1"); recordedCols != cols || recordedRows != rows {
		t.Fatalf("recorded grid changed after 40 keys: %dx%d -> %dx%d", cols, rows, recordedCols, recordedRows)
	}
	viewAfter, ok := tt.Find("Terminal")
	if !ok {
		t.Fatal("terminal view disappeared after 40 keys")
	}
	if viewAfter != view {
		t.Fatalf("terminal view moved/resized after 40 keys: %+v -> %+v", view, viewAfter)
	}
	rowAfter, countAfter := promptPosition(tb.Terminal().Text(), terminalResizePrompt)
	if rowAfter != baselineRow || countAfter != 1 {
		t.Fatalf("prompt moved or duplicated after 40 keys: row %d -> %d, count %d -> %d (text %q)",
			baselineRow, rowAfter, baselineCount, countAfter, tb.Terminal().Text())
	}
}

// TestTerminalRepeatedOnResizeSendsNothing pins the callback contract: MyGo
// runs Options.OnResize after every view update, with the same grid when
// nothing was resized. Repeating the unchanged grid must not reach the PTY,
// or the shell gets a SIGWINCH and redraws its prompt on every key.
func TestTerminalRepeatedOnResizeSendsNothing(t *testing.T) {
	_, fake, tt, tb := newTerminalResizeTest(t)
	initial := waitTerminalTermsizesSettled(t, fake, "initial mount")
	cols, rows := tb.Terminal().Size()
	onResize := tb.Options().OnResize
	if onResize == nil {
		t.Fatal("terminal block has no OnResize callback")
	}
	for range 40 {
		onResize(cols, rows)
	}
	tt.Frame()
	after := waitTerminalTermsizesSettled(t, fake, "40 unchanged OnResize reports")
	if !slices.Equal(initial, after) {
		t.Fatalf("40 unchanged OnResize reports sent termsize RPCs: before=%v after=%v", initial, after)
	}
	colsAfter, rowsAfter := tb.Terminal().Size()
	if colsAfter != cols || rowsAfter != rows {
		t.Fatalf("VT grid changed after unchanged OnResize reports: %dx%d -> %dx%d", cols, rows, colsAfter, rowsAfter)
	}
}

// TestTerminalResizeOneCellSendsOneTermsSize pins the resize contract: a
// one-cell height change resizes the grid once, sends one termsize for the
// new pair, and does not duplicate the prompt.
func TestTerminalResizeOneCellSendsOneTermsSize(t *testing.T) {
	_, fake, tt, tb := newTerminalResizeTest(t)

	initial := waitTerminalTermsizesSettled(t, fake, "initial mount")
	for i, size := range initial {
		if i > 0 && size == initial[i-1] {
			t.Fatalf("initial mount repeated an unchanged termsize: %v", initial)
		}
	}
	// The first mount can report its provisional grid before the tester's
	// second layout settles the final row count; take the baseline after it
	// so a delta of zero is not a resize.
	tt.Frame()
	initial = waitTerminalTermsizesSettled(t, fake, "settled mount")
	tb.Terminal().Feed([]byte("\x1b[2J\x1b[H" + terminalResizePrompt + " "))
	tt.Frame()
	baselineRow, baselineCount := promptPosition(tb.Terminal().Text(), terminalResizePrompt)
	if baselineCount != 1 {
		t.Fatalf("prompt appears %d times before resizing: %q", baselineCount, tb.Terminal().Text())
	}
	cols, rows := tb.Terminal().Size()
	view, ok := tt.Find("Terminal")
	if !ok {
		t.Fatal("terminal view not found")
	}
	cellHeight := math.Round(float64(view.H) / float64(rows))
	if cellHeight < 1 {
		cellHeight = 1
	}

	var colsAfter, rowsAfter int
	// Grow first and keep going until the grid grows by exactly one row: a
	// shrink would read as "grid went backwards" and an intermediate layout
	// step may change nothing.
	found := false
	for delta := 0.0; delta <= cellHeight*3; delta++ {
		tt.Resize(900, 600+float32(delta))
		tt.Frame()
		colsAfter, rowsAfter = tb.Terminal().Size()
		if rowsAfter > rows {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("no height of +%v cells grew the grid past %dx%d", cellHeight*3, cols, rows)
	}
	if rowsAfter != rows+1 || colsAfter != cols {
		t.Fatalf("one-cell resize changed grid %dx%d -> %dx%d, want %dx%d", cols, rows, colsAfter, rowsAfter, cols, rows+1)
	}

	after := waitTerminalTermsizesSettled(t, fake, "one-cell resize")
	if len(after) != len(initial)+1 {
		t.Fatalf("one-cell resize sent %d termsize RPCs after the initial %v, want exactly one (%v)",
			len(after)-len(initial), initial, after)
	}
	if want := (terminalGrid{cols: colsAfter, rows: rowsAfter}); after[len(after)-1] != want {
		t.Fatalf("last termsize = %v, want %v (all %v)", after[len(after)-1], want, after)
	}
	rowAfter, countAfter := promptPosition(tb.Terminal().Text(), terminalResizePrompt)
	if rowAfter != baselineRow || countAfter != 1 {
		t.Fatalf("resize moved or duplicated the prompt: row %d -> %d, count %d -> %d (text %q)",
			baselineRow, rowAfter, baselineCount, countAfter, tb.Terminal().Text())
	}
}

// TestTerminalForwardsRealCellSize pins the TSP cell report: MyGo hands the
// view's real cell to Conn.ResizePixels, and the terminal's OnResize must
// forward it to the TSP host so hello/resize carry 9x18 instead of 8x16.
func TestTerminalForwardsRealCellSize(t *testing.T) {
	app, _, tt, tb := newTerminalResizeTest(t)
	host := app.tspHosts["block-1"]
	if host == nil {
		t.Fatal("terminal TSP host missing")
	}
	cols, rows := tb.Terminal().Size()
	conn := tb.Conn()
	if conn == nil {
		t.Fatal("terminal connection missing")
	}
	if err := conn.ResizePixels(cols, rows, 9, 18); err != nil {
		t.Fatalf("ResizePixels: %v", err)
	}
	if w, h := conn.CellSize(); w != 9 || h != 18 {
		t.Fatalf("Conn cell = %dx%d, want 9x18", w, h)
	}
	tb.Options().OnResize(cols, rows)
	tt.Frame()
	if got := host.Snapshot().Cell; got != (tsp.CellSize{W: 9, H: 18}) {
		t.Fatalf("TSP host cell = %+v, want 9x18", got)
	}
}
