// SPDX-License-Identifier: Apache-2.0

// Package browser implements Zeta Terminal's native browser block: native
// tab chrome around system WebViews, plus the tab automation operations the
// agent browser tool uses.
package browser

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const MaxTabs = 24

// Tab is one browser tab inside a web block.
type Tab struct {
	ID         string `json:"id"`
	URL        string `json:"url"`
	Title      string `json:"title"`
	Persist    bool   `json:"persist,omitempty"`
	Pin        bool   `json:"pin,omitempty"`
	Automation bool   `json:"automation,omitempty"`
	AgentName  string `json:"agentName,omitempty"`
	OwnerID    string `json:"ownerId,omitempty"`
}

// TabPatch updates mutable tab fields.
type TabPatch struct {
	URL        *string `json:"url,omitempty"`
	Title      *string `json:"title,omitempty"`
	Persist    *bool   `json:"persist,omitempty"`
	Pin        *bool   `json:"pin,omitempty"`
	Automation *bool   `json:"automation,omitempty"`
	AgentName  *string `json:"agentName,omitempty"`
	OwnerID    *string `json:"ownerId,omitempty"`
}

// TabAddOptions configures a newly opened tab.
type TabAddOptions struct {
	Persist    bool
	Pin        bool
	Automation bool
	AgentName  string
	OwnerID    string
	Activate   *bool
}

// TabState is a snapshot of a block's tab strip.
type TabState struct {
	Tabs        []Tab  `json:"tabs"`
	ActiveTabID string `json:"activeTabId"`
}

// TabsModel owns one block's tab state and optional JSON persistence.
type TabsModel struct {
	mu          sync.Mutex
	blockID     string
	state       TabState
	storageDir  string
	storagePath string
}

func newTabID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("tab-%d", os.Getpid())
	}
	return "tab-" + hex.EncodeToString(b[:])
}

func cloneTab(t Tab) Tab { return t }

func cloneTabs(tabs []Tab) []Tab {
	out := make([]Tab, len(tabs))
	copy(out, tabs)
	return out
}

// NewTabsModel loads (or initializes) the tab strip of a block. An empty
// storageDir keeps the state in memory.
func NewTabsModel(blockID, fallbackURL, storageDir string) *TabsModel {
	m := &TabsModel{blockID: blockID, storageDir: storageDir}
	if storageDir != "" {
		m.storagePath = filepath.Join(storageDir, "browser-tabs-"+safeName(blockID)+".json")
	}
	raw, ok := m.readStored()
	if ok {
		m.state = NormalizeTabState(raw, fallbackURL)
		return m
	}
	if fallbackURL == "" {
		fallbackURL = "about:blank"
	}
	tab := Tab{ID: newTabID(), URL: fallbackURL}
	m.state = TabState{Tabs: []Tab{tab}, ActiveTabID: tab.ID}
	return m
}

func safeName(s string) string {
	if s == "" {
		return "block"
	}
	for _, r := range s {
		if !(r == '-' || r == '_' || (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z')) {
			return hex.EncodeToString([]byte(s))
		}
	}
	return s
}

func (m *TabsModel) readStored() (any, bool) {
	if m.storagePath == "" {
		return nil, false
	}
	data, err := os.ReadFile(m.storagePath)
	if err != nil {
		return nil, false
	}
	var v any
	if json.Unmarshal(data, &v) != nil {
		return nil, false
	}
	return v, true
}

func (m *TabsModel) persistLocked() {
	if m.storagePath == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(m.storagePath), 0o700); err != nil {
		return
	}
	data, err := json.MarshalIndent(m.state, "", "  ")
	if err != nil {
		return
	}
	tmp := m.storagePath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, m.storagePath)
}

// NormalizeTabState accepts persisted JSON (or raw state) and returns a valid
// TabState. An explicitly empty tab list stays empty instead of resurrecting
// an about:blank tab.
func NormalizeTabState(value any, fallbackURL string) TabState {
	fallback := func() TabState {
		if fallbackURL == "" {
			fallbackURL = "about:blank"
		}
		if _, err := ValidateURL(fallbackURL); err != nil {
			fallbackURL = "about:blank"
		}
		tab := Tab{ID: newTabID(), URL: fallbackURL}
		return TabState{Tabs: []Tab{tab}, ActiveTabID: tab.ID}
	}
	m, ok := toStringMap(value)
	if !ok {
		return fallback()
	}
	rawTabs, ok := toSlice(m["tabs"])
	if !ok {
		return fallback()
	}
	if len(rawTabs) == 0 {
		return TabState{Tabs: []Tab{}, ActiveTabID: ""}
	}
	if len(rawTabs) > MaxTabs {
		rawTabs = rawTabs[:MaxTabs]
	}
	seen := make(map[string]bool, len(rawTabs))
	tabs := make([]Tab, 0, len(rawTabs))
	for _, item := range rawTabs {
		tm, ok := toStringMap(item)
		if !ok {
			continue
		}
		id, _ := tm["id"].(string)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		rawURL, _ := tm["url"].(string)
		if rawURL == "" {
			rawURL = "about:blank"
		}
		if valid, err := ValidateURL(rawURL); err != nil {
			rawURL = "about:blank"
		} else {
			rawURL = valid
		}
		title, _ := tm["title"].(string)
		tab := Tab{ID: id, URL: rawURL, Title: title}
		tab.Persist, _ = tm["persist"].(bool)
		tab.Pin, _ = tm["pin"].(bool)
		tab.Automation, _ = tm["automation"].(bool)
		tab.AgentName, _ = tm["agentName"].(string)
		tab.OwnerID, _ = tm["ownerId"].(string)
		tabs = append(tabs, tab)
	}
	if len(tabs) == 0 {
		return fallback()
	}
	active, _ := m["activeTabId"].(string)
	if !containsTab(tabs, active) {
		active = tabs[0].ID
	}
	return TabState{Tabs: tabs, ActiveTabID: active}
}

func containsTab(tabs []Tab, id string) bool {
	for _, t := range tabs {
		if t.ID == id {
			return true
		}
	}
	return false
}

func toStringMap(v any) (map[string]any, bool) {
	switch x := v.(type) {
	case map[string]any:
		return x, true
	case map[string]string:
		out := make(map[string]any, len(x))
		for k, val := range x {
			out[k] = val
		}
		return out, true
	}
	return nil, false
}

func toSlice(v any) ([]any, bool) {
	if x, ok := v.([]any); ok {
		return x, true
	}
	if x, ok := v.([]map[string]any); ok {
		out := make([]any, len(x))
		for i := range x {
			out[i] = x[i]
		}
		return out, true
	}
	return nil, false
}

// Snapshot returns a copy of the current state.
func (m *TabsModel) Snapshot() TabState {
	m.mu.Lock()
	defer m.mu.Unlock()
	return TabState{Tabs: cloneTabs(m.state.Tabs), ActiveTabID: m.state.ActiveTabID}
}

func (m *TabsModel) Tabs() []Tab {
	return m.Snapshot().Tabs
}

// Active returns the active tab ID.
func (m *TabsModel) Active() string { return m.Snapshot().ActiveTabID }

// Get returns a tab by id.
func (m *TabsModel) Get(id string) (Tab, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, t := range m.state.Tabs {
		if t.ID == id {
			return cloneTab(t), true
		}
	}
	return Tab{}, false
}

// Add creates a tab; returns nil when the tab limit is reached.
func (m *TabsModel) Add(rawURL string, opts TabAddOptions) *Tab {
	if rawURL == "" {
		rawURL = "about:blank"
	}
	normalized, err := ValidateURL(rawURL)
	if err != nil {
		normalized = "about:blank"
	}
	activate := true
	if opts.Activate != nil {
		activate = *opts.Activate
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.state.Tabs) >= MaxTabs {
		return nil
	}
	tab := Tab{
		ID: newTabID(), URL: normalized, Persist: opts.Persist, Pin: opts.Pin,
		Automation: opts.Automation, AgentName: opts.AgentName, OwnerID: opts.OwnerID,
	}
	m.state.Tabs = append(m.state.Tabs, tab)
	if activate || m.state.ActiveTabID == "" {
		m.state.ActiveTabID = tab.ID
	}
	m.persistLocked()
	cp := cloneTab(tab)
	return &cp
}

// Close removes a tab and returns it and the tab that became active.
func (m *TabsModel) Close(id string) (closed Tab, active string, ok bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	idx := -1
	for i, t := range m.state.Tabs {
		if t.ID == id {
			idx = i
			closed = cloneTab(t)
			break
		}
	}
	if idx < 0 {
		return Tab{}, m.state.ActiveTabID, false
	}
	m.state.Tabs = append(m.state.Tabs[:idx], m.state.Tabs[idx+1:]...)
	if len(m.state.Tabs) == 0 {
		m.state.ActiveTabID = ""
	} else if m.state.ActiveTabID == id || m.state.ActiveTabID == "" {
		if idx >= len(m.state.Tabs) {
			idx = len(m.state.Tabs) - 1
		}
		m.state.ActiveTabID = m.state.Tabs[idx].ID
	}
	m.persistLocked()
	return closed, m.state.ActiveTabID, true
}

// Activate selects a tab.
func (m *TabsModel) Activate(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !containsTab(m.state.Tabs, id) {
		return false
	}
	m.state.ActiveTabID = id
	m.persistLocked()
	return true
}

// Update applies a patch to one tab; returns the updated tab.
func (m *TabsModel) Update(id string, patch TabPatch) (Tab, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.state.Tabs {
		if m.state.Tabs[i].ID != id {
			continue
		}
		t := &m.state.Tabs[i]
		changed := false
		if patch.URL != nil && *patch.URL != t.URL {
			if normalized, err := ValidateURL(*patch.URL); err == nil {
				t.URL = normalized
				changed = true
			}
		}
		if patch.Title != nil && *patch.Title != t.Title {
			t.Title = *patch.Title
			changed = true
		}
		if patch.Persist != nil && *patch.Persist != t.Persist {
			t.Persist = *patch.Persist
			changed = true
		}
		if patch.Pin != nil && *patch.Pin != t.Pin {
			t.Pin = *patch.Pin
			changed = true
		}
		if patch.Automation != nil && *patch.Automation != t.Automation {
			t.Automation = *patch.Automation
			changed = true
		}
		if patch.AgentName != nil && *patch.AgentName != t.AgentName {
			t.AgentName = *patch.AgentName
			changed = true
		}
		if patch.OwnerID != nil && *patch.OwnerID != t.OwnerID {
			t.OwnerID = *patch.OwnerID
			changed = true
		}
		if changed {
			m.persistLocked()
		}
		return cloneTab(*t), true
	}
	return Tab{}, false
}

// SetPersist updates a tab's persist flag.
func (m *TabsModel) SetPersist(id string, persist bool) (Tab, bool) {
	return m.Update(id, TabPatch{Persist: &persist})
}

// Move moves a tab to a bounded index.
func (m *TabsModel) Move(id string, to int) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	from := -1
	for i, t := range m.state.Tabs {
		if t.ID == id {
			from = i
			break
		}
	}
	if from < 0 {
		return false
	}
	if to < 0 {
		to = 0
	}
	if to >= len(m.state.Tabs) {
		to = len(m.state.Tabs) - 1
	}
	if from == to {
		return true
	}
	tab := m.state.Tabs[from]
	m.state.Tabs = append(m.state.Tabs[:from], m.state.Tabs[from+1:]...)
	m.state.Tabs = append(m.state.Tabs, Tab{})
	copy(m.state.Tabs[to+1:], m.state.Tabs[to:])
	m.state.Tabs[to] = tab
	m.persistLocked()
	return true
}

// ValidateURL accepts only http(s) URLs or about:blank.
func ValidateURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("browser surface url is empty")
	}
	if raw == "about:blank" {
		return raw, nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", errors.New("only HTTP(S) URLs or about:blank can open in a Terminal browser surface")
	}
	return u.String(), nil
}

// NormalizeUserURL turns user input (host, localhost, search-like text) into
// a safe URL; only http(s)/about:blank are accepted. The default search engine
// is Google; NormalizeUserURLWithSearch applies the configured template.
func NormalizeUserURL(raw string) (string, error) {
	return NormalizeUserURLWithSearch(raw, "")
}

// NormalizeUserURLWithSearch is NormalizeUserURL with a configurable search
// template containing {query}. Invalid templates fall back to Google.
func NormalizeUserURLWithSearch(raw, searchTemplate string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("URL is empty")
	}
	if raw == "about:blank" {
		return raw, nil
	}
	lower := strings.ToLower(raw)
	for _, bad := range []string{"javascript:", "data:", "file:", "vbscript:", "blob:"} {
		if strings.HasPrefix(lower, bad) {
			return "", errors.New("only HTTP(S) URLs can open in a Terminal browser surface")
		}
	}
	if strings.Contains(raw, "://") {
		return ValidateURL(raw)
	}
	head := raw
	if i := strings.IndexAny(head, "/?#"); i >= 0 {
		head = head[:i]
	}
	host := head
	if h, _, err := net.SplitHostPort(head); err == nil {
		host = h
	}
	if host == "localhost" || net.ParseIP(host) != nil {
		return ValidateURL("http://" + raw)
	}
	if strings.Contains(host, ".") && !strings.ContainsAny(host, " \t") {
		return ValidateURL("https://" + raw)
	}
	return ValidateURL(searchURL(searchTemplate, raw))
}

// searchURL resolves a user search term through a validated search template.
// Only http(s) templates are accepted; the built-in default is Google.
func searchURL(template, query string) string {
	template = strings.TrimSpace(template)
	if template == "" {
		template = "https://www.google.com/search?q={query}"
	}
	if !strings.Contains(template, "{query}") {
		template = "https://www.google.com/search?q={query}"
	}
	candidate := strings.ReplaceAll(template, "{query}", url.QueryEscape(query))
	if normalized, err := ValidateURL(candidate); err == nil {
		return normalized
	}
	return "https://www.google.com/search?q=" + url.QueryEscape(query)
}
