// SPDX-License-Identifier: Apache-2.0

package browser

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTabsModelLifecycleAndPersistence(t *testing.T) {
	dir := t.TempDir()
	m := NewTabsModel("block-1", "https://example.com", dir)
	snap := m.Snapshot()
	if len(snap.Tabs) != 1 || snap.ActiveTabID == "" || snap.Tabs[0].URL != "https://example.com" {
		t.Fatalf("initial state = %+v", snap)
	}
	first := snap.Tabs[0]
	persist := true
	second := m.Add("http://localhost:3000/x", TabAddOptions{Persist: persist, Automation: true, AgentName: "tester", OwnerID: "owner-1"})
	if second == nil || second.ID == first.ID {
		t.Fatalf("second tab = %+v", second)
	}
	if m.Active() != second.ID {
		t.Fatalf("active = %q, want %q", m.Active(), second.ID)
	}
	if got, ok := m.SetPersist(second.ID, false); !ok || got.Persist {
		t.Fatalf("persist update = %+v ok=%v", got, ok)
	}
	if !m.Move(second.ID, 0) {
		t.Fatal("move failed")
	}
	snap = m.Snapshot()
	if snap.Tabs[0].ID != second.ID || snap.Tabs[0].AgentName != "tester" {
		t.Fatalf("after move = %+v", snap)
	}
	if !m.Activate(first.ID) || m.Active() != first.ID {
		t.Fatalf("activate failed: %q", m.Active())
	}
	closed, active, ok := m.Close(first.ID)
	if !ok || closed.ID != first.ID || active != second.ID {
		t.Fatalf("close = %+v active=%q ok=%v", closed, active, ok)
	}
	if closed, _, ok := m.Close(second.ID); !ok || closed.ID != second.ID || m.Active() != "" {
		t.Fatalf("close last failed: %+v active=%q", closed, m.Active())
	}
	// Reloading must preserve an explicitly empty tab list.
	reloaded := NewTabsModel("block-1", "https://example.com", dir)
	if got := reloaded.Snapshot(); len(got.Tabs) != 0 || got.ActiveTabID != "" {
		t.Fatalf("reloaded = %+v", got)
	}
}

func TestTabsModelLimitAndCorruptStorage(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "browser-tabs-block-2.json")
	if err := os.WriteFile(path, []byte("{not-json"), 0o600); err != nil {
		t.Fatal(err)
	}
	m := NewTabsModel("block-2", "https://a.test", dir)
	if len(m.Tabs()) != 1 {
		t.Fatalf("corrupt storage should fall back: %+v", m.Tabs())
	}
	for i := 0; i < MaxTabs+2; i++ {
		tab := m.Add("https://b.test/"+string(rune('a'+i%26)), TabAddOptions{})
		if i < MaxTabs-1 && tab == nil {
			t.Fatalf("tab %d unexpectedly nil", i)
		}
		if i >= MaxTabs-1 && tab != nil {
			t.Fatalf("tab %d exceeded MaxTabs", i)
		}
	}
}

func TestNormalizeTabState(t *testing.T) {
	var raw map[string]any
	if err := json.Unmarshal([]byte(`{
		"tabs": [
			{"id":"a","url":"https://ok.test","title":"OK","persist":true,"automation":true},
			{"id":"a","url":"https://dup.test"},
			{"id":"b","url":"javascript:alert(1)"},
			{"id":"c","url":"http://user:pass@bad.test"}
		],
		"activeTabId":"missing"
	}`), &raw); err != nil {
		t.Fatal(err)
	}
	state := NormalizeTabState(raw, "about:blank")
	if len(state.Tabs) != 3 {
		t.Fatalf("tabs = %+v", state.Tabs)
	}
	if state.Tabs[0].ID != "a" || state.Tabs[0].URL != "https://ok.test" || !state.Tabs[0].Persist || !state.Tabs[0].Automation {
		t.Fatalf("tab a = %+v", state.Tabs[0])
	}
	if state.Tabs[1].URL != "about:blank" || state.Tabs[2].URL != "about:blank" {
		t.Fatalf("unsafe URLs survived: %+v", state.Tabs)
	}
	if state.ActiveTabID != "a" {
		t.Fatalf("active = %q", state.ActiveTabID)
	}
	empty := NormalizeTabState(map[string]any{"tabs": []any{}, "activeTabId": ""}, "https://x.test")
	if len(empty.Tabs) != 0 || empty.ActiveTabID != "" {
		t.Fatalf("empty state resurrected: %+v", empty)
	}
}

func TestURLValidationAndSelectorExpression(t *testing.T) {
	for _, tc := range []struct {
		in, want string
		ok       bool
	}{
		{"about:blank", "about:blank", true},
		{"https://example.com/a?b=1", "https://example.com/a?b=1", true},
		{"localhost:8080/x", "http://localhost:8080/x", true},
		{"example.com", "https://example.com", true},
		{"javascript:alert(1)", "", false},
		{"file:///etc/passwd", "", false},
		{"https://user:pass@example.com", "", false},
	} {
		got, err := NormalizeUserURL(tc.in)
		if (err == nil) != tc.ok || (tc.ok && got != tc.want) {
			t.Errorf("NormalizeUserURL(%q) = %q, %v; want %q ok=%v", tc.in, got, err, tc.want, tc.ok)
		}
	}
	expr := selectorExpression(`a"b<script>`, true, true)
	if strings.Contains(expr, `<script>`) || !strings.Contains(expr, `\"`) {
		t.Fatalf("selector not safely JSON-encoded: %s", expr)
	}
	if !strings.Contains(expr, "querySelectorAll") || !strings.Contains(expr, "innerHTML") {
		t.Fatalf("expression options missing: %s", expr)
	}
}

func TestNormalizeUserURLWithSearchTemplate(t *testing.T) {
	got, err := NormalizeUserURLWithSearch("zeta terminal", "https://www.bing.com/search?q={query}")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, "www.bing.com/search") || !strings.Contains(got, "zeta+terminal") {
		t.Fatalf("bing search URL = %q", got)
	}
	got, err = NormalizeUserURLWithSearch("zeta", "javascript:{query}")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, "google.com/search") {
		t.Fatalf("unsafe template fallback = %q", got)
	}
}
