// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"strings"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
)

func longTabName(index int) string {
	return fmt.Sprintf("Tab-%02d: a very long custom tab name that must be clipped", index)
}

func newOverflowTabStrip(t *testing.T, count int) *App {
	t.Helper()
	app := NewApp(nil)
	app.applyFullConfig(map[string]any{"app:language": "en"}, "1.0.0", "")
	tabs := make([]TabEntry, 0, count)
	for i := range count {
		tabs = append(tabs, TabEntry{ID: fmt.Sprintf("tab-%d", i), Name: longTabName(i)})
	}
	app.Tabs.Set(tabs)
	snap := testSnapshot("notes", nil)
	snap.TabID = "tab-0"
	app.Snapshot.Set(snap)
	app.Workspaces.Set([]WorkspaceEntry{{ID: "ws-1", Name: "Main", Active: true}})
	return app
}

// findNewTab returns the pinned + button's box.
func findNewTab(t *testing.T, tt *ui.Tester) ui.Rect {
	t.Helper()
	rect, ok := tt.Find(i18n.T(i18n.LocaleEnglish, i18n.ChromeNewTab))
	if !ok {
		t.Fatalf("+ control missing; texts=%v", tt.Texts())
	}
	return rect
}

// TestTabStripCapsLabelsAndKeepsAddReachable guards the narrow-window case:
// every tab label is bounded with `…`, and the + control stays inside the
// window beside the scrolling strip.
func TestTabStripCapsLabelsAndKeepsAddReachable(t *testing.T) {
	const width, height = 900, 600
	app := newOverflowTabStrip(t, 10)
	defer app.Close()
	tt := ui.NewTester(app.View, width, height)
	defer tt.Close()

	plus := findNewTab(t, tt)
	if plus.W <= 0 || plus.X < 0 || plus.X+plus.W > width+0.5 {
		t.Fatalf("+ unreachable in a %dpx window: %+v", width, plus)
	}
	label := ellipsizeTabLabel(longTabName(0))
	if !strings.HasSuffix(label, "…") || len([]rune(label)) > maxTabLabelRunes || len(label) >= len(longTabName(0)) {
		t.Fatalf("capped label %q is not a bounded ellipsis", label)
	}
	if !tt.HasExactText(label) {
		t.Fatalf("tab label %q not painted with an ellipsis; texts=%v", label, tt.Texts())
	}
	if tt.HasText(longTabName(0)) {
		t.Fatalf("uncapped tab label leaked into the strip: %v", tt.Texts())
	}
}

// TestTabStripScrollsToHiddenTabsAndPinsAdd drives a strip wider than its
// chrome slot: late tabs start off-screen, a horizontal scroll reveals them,
// and + neither moves nor leaves the window.
func TestTabStripScrollsToHiddenTabsAndPinsAdd(t *testing.T) {
	const width, height = 900, 600
	app := newOverflowTabStrip(t, 10)
	defer app.Close()
	tt := ui.NewTester(app.View, width, height)
	defer tt.Close()

	plusBefore := findNewTab(t, tt)
	lastLabel := ellipsizeTabLabel(longTabName(9))
	before, ok := tt.Find(lastLabel)
	if !ok {
		t.Fatalf("late tab %q missing; texts=%v", lastLabel, tt.Texts())
	}
	if before.X < plusBefore.X {
		t.Fatalf("late tab already inside the visible strip (%+v), so the test cannot prove scrolling", before)
	}

	tt.Scroll(ui.Point{X: 350, Y: 20}, 4000, 0)
	after, ok := tt.Find(lastLabel)
	if !ok {
		t.Fatalf("late tab %q disappeared after scrolling", lastLabel)
	}
	if after.X < 0 || after.X+after.W > plusBefore.X+0.5 {
		t.Fatalf("late tab not scrolled into the strip: %+v (strip ends before + at %+v)", after, plusBefore)
	}
	first, ok := tt.Find(ellipsizeTabLabel(longTabName(0)))
	if !ok {
		t.Fatal("first tab missing after scrolling")
	}
	if first.X+first.W > 0 {
		t.Fatalf("first tab still visible after scrolling to the end: %+v", first)
	}
	plusAfter := findNewTab(t, tt)
	if plusAfter != plusBefore {
		t.Fatalf("+ moved with the tab strip: before %+v, after %+v", plusBefore, plusAfter)
	}
	if plusAfter.X+plusAfter.W > width+0.5 {
		t.Fatalf("+ left the window after scrolling: %+v", plusAfter)
	}
}

// TestTabStripShowsEveryTabWhenWide covers the pre-overflow behavior: with
// room for the whole strip, tabs render in order and + follows them.
func TestTabStripShowsEveryTabWhenWide(t *testing.T) {
	const width, height = 1800, 600
	app := newOverflowTabStrip(t, 3)
	defer app.Close()
	tt := ui.NewTester(app.View, width, height)
	defer tt.Close()

	plus := findNewTab(t, tt)
	previousX := float32(0)
	for i := range 3 {
		label := ellipsizeTabLabel(longTabName(i))
		rect, ok := tt.Find(label)
		if !ok {
			t.Fatalf("tab %d (%q) missing; texts=%v", i, label, tt.Texts())
		}
		if rect.X < previousX || rect.X+rect.W > plus.X+0.5 {
			t.Fatalf("tab %d at %+v is out of strip order or overlaps + at %+v", i, rect, plus)
		}
		previousX = rect.X
	}
}
