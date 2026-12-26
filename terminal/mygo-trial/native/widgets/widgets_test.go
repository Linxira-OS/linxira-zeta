// SPDX-License-Identifier: Apache-2.0

package widgets

import (
	"slices"
	"testing"

	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
)

func TestSharedIconsParseAndCoverTSPNames(t *testing.T) {
	icons := allIcons()
	if len(icons) == 0 {
		t.Fatal("no shared icons")
	}
	seen := map[*ui.SVG]bool{}
	for _, svg := range icons {
		if svg == nil {
			t.Fatal("nil icon in shared set")
		}
		if seen[svg] {
			t.Fatalf("duplicate icon pointer in shared set: %p", svg)
		}
		seen[svg] = true
		w, h := svg.Size()
		if w <= 0 || h <= 0 {
			t.Fatalf("icon has invalid size %vx%v", w, h)
		}
		if unsupported := svg.Unsupported(); len(unsupported) > 0 {
			t.Fatalf("icon uses unsupported SVG features: %v", unsupported)
		}
	}
	for _, name := range []string{"terminal", "globe", "close", "chevron-down", "search", "copy", "image"} {
		got := NamedIcon(name)
		if got == nil || !slices.Contains(icons, got) {
			t.Errorf("NamedIcon(%q) not from shared set: %p", name, got)
		}
	}
	for _, name := range []string{"retry", "rewind", "fork", "branch"} {
		got := NamedIcon(name)
		if got == nil || !slices.Contains(icons, got) {
			t.Errorf("NamedIcon(%q) not from shared set: %p", name, got)
		}
	}
	if NamedIcon("not-a-shared-icon") != nil {
		t.Fatal("unknown icon name must return nil")
	}
}

func TestWidgetsTabAndIconButtonActions(t *testing.T) {
	var clicks []string
	var closedByMiddle int
	tt := ui.NewTester(func() {
		ui.Column().Children(func() {
			IconButton(Icons.Close, "Dismiss", func() { clicks = append(clicks, "dismiss") })
			Tab(true, "Main", Icons.Terminal, func() { clicks = append(clicks, "close") }, func() { clicks = append(clicks, "open") })
			Tab(false, "Middle", nil, func() { closedByMiddle++ }, func() { clicks = append(clicks, "middle-open") })
			StatusBadge("ready", theme.ToneSuccess)
			EmptyState("Nothing here", "Try another workspace.")
		})
	}, 420, 260)
	if !tt.HasText("Nothing here") || !tt.HasText("Try another workspace.") || !tt.HasText("ready") {
		t.Fatalf("widget texts = %v", tt.Texts())
	}
	if err := tt.Click("Dismiss"); err != nil {
		t.Fatalf("dismiss: %v", err)
	}
	if err := tt.Click("Main"); err != nil {
		t.Fatalf("open tab: %v", err)
	}
	if err := tt.Click("Close Main"); err != nil {
		t.Fatalf("close tab: %v", err)
	}
	rect, ok := tt.Find("Middle")
	if !ok {
		t.Fatal("middle-click tab not found")
	}
	tt.PressButton(rect.Center(), 2, 1)
	tt.ReleaseButton(rect.Center(), 2)
	if closedByMiddle != 1 {
		t.Fatalf("middle click closed %d times, want 1", closedByMiddle)
	}
	want := []string{"dismiss", "open", "close"}
	if !slices.Equal(clicks, want) {
		t.Fatalf("clicks = %v, want %v", clicks, want)
	}
}

func TestTabFromRenameAndContextMenu(t *testing.T) {
	var renames int
	var closed int
	tt := ui.NewTester(func() {
		TabFrom(TabSpec{
			Active:   true,
			Label:    "Project",
			Icon:     Icons.Terminal,
			OnClick:  func() {},
			OnRename: func() { renames++ },
			OnClose:  func() { closed++ },
			Menu: func(m *ui.Menu) {
				m.Item("Rename tab").OnClick(func() { renames++ })
				m.Item("Close tab").OnClick(func() { closed++ })
			},
		})
	}, 320, 120)
	rect, ok := tt.Find("Project")
	if !ok {
		t.Fatal("tab not found")
	}
	tt.PressButton(rect.Center(), 0, 2)
	tt.ReleaseButton(rect.Center(), 0)
	tt.Frame()
	if renames != 1 {
		t.Fatalf("double-click renamed %d times, want 1", renames)
	}
	if err := tt.RightClick("Project"); err != nil {
		t.Fatalf("right-click tab: %v", err)
	}
	if got := tt.Menu(); !slices.Equal(got, []string{"Rename tab", "Close tab"}) {
		t.Fatalf("tab menu = %v", got)
	}
	if err := tt.ChooseMenuItem("Rename tab"); err != nil {
		t.Fatalf("choose rename: %v", err)
	}
	if renames != 2 || closed != 0 {
		t.Fatalf("after menu: renames=%d closed=%d", renames, closed)
	}
}
