// SPDX-License-Identifier: Apache-2.0

package browser

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	cdpRequestTimeout      = 600 * time.Millisecond
	defaultCDPPollInterval = 50 * time.Millisecond
	defaultCDPPollTimeout  = time.Second
)

// browserTabDragID identifies a browser tab during drag-to-reorder.
type browserTabDragID string

// browserTabDropIndex maps an in-strip drop onto the index accepted by
// TabsModel.Move, accounting for the source tab leaving the slice first.
func browserTabDropIndex(tabs []Tab, sourceID, targetID string, before bool) (int, bool) {
	if sourceID == "" || targetID == "" || sourceID == targetID {
		return 0, false
	}
	from, target := -1, -1
	for i, tab := range tabs {
		if tab.ID == sourceID {
			from = i
		}
		if tab.ID == targetID {
			target = i
		}
	}
	if from < 0 || target < 0 {
		return 0, false
	}
	insert := target
	if !before {
		insert++
	}
	if from < insert {
		insert--
	}
	if insert < 0 {
		insert = 0
	}
	if insert >= len(tabs) {
		insert = len(tabs) - 1
	}
	return insert, true
}

// TabInfo is the automation handle matching terminal's CommandWebTabInfo.
type TabInfo struct {
	BlockID       string `json:"blockid"`
	TabID         string `json:"tabid"`
	TargetID      string `json:"targetid"`
	WebContentsID int    `json:"webcontentsid"`
	URL           string `json:"url,omitempty"`
	Title         string `json:"title,omitempty"`
	Persist       bool   `json:"persist,omitempty"`
	Active        bool   `json:"active,omitempty"`
	Automation    bool   `json:"automation,omitempty"`
}

// tabTargetKey identifies one tab across every browser block in a window.
type tabTargetKey struct {
	blockID string
	tabID   string
}

// Manager owns native browser blocks inside one MyGo window.
type Manager struct {
	win        *mygo.Window
	storageDir string

	// cdpEndpoint is the loopback CDP discovery URL, when the system WebView
	// exposes one (WebView2 on Windows). Empty on platforms without CDP.
	cdpEndpoint     string
	cdpPollInterval time.Duration
	cdpPollTimeout  time.Duration
	cdpClient       *http.Client

	mu     sync.Mutex
	blocks map[string]*blockState

	// targetOwners/tabTargets keep target assignment stable across duplicate
	// URLs, polls, and blocks. A claim survives until its target disappears
	// from CDP discovery (or the endpoint/manager is reset), so a closed tab's
	// lingering target cannot be stolen by a newly opened tab.
	claimMu      sync.Mutex
	targetOwners map[string]tabTargetKey
	tabTargets   map[tabTargetKey]string
}

// NewManager creates a browser manager for win. storageDir may be empty.
func NewManager(win *mygo.Window, storageDir string) *Manager {
	return &Manager{
		win: win, storageDir: storageDir, blocks: make(map[string]*blockState),
		cdpPollInterval: defaultCDPPollInterval,
		cdpPollTimeout:  defaultCDPPollTimeout,
		cdpClient: &http.Client{Transport: &http.Transport{
			Proxy:               nil,
			MaxIdleConnsPerHost: 2,
			IdleConnTimeout:     30 * time.Second,
		}},
		targetOwners: make(map[string]tabTargetKey),
		tabTargets:   make(map[tabTargetKey]string),
	}
}

type blockState struct {
	blockID        string
	manager        *Manager
	model          *TabsModel
	homepage       string
	searchTemplate string

	tabs    *ui.Signal[[]Tab]
	active  *ui.Signal[string]
	urlText *ui.Signal[string]
	loadErr *ui.Signal[string]
	canBack *ui.Signal[bool]
	canFwd  *ui.Signal[bool]
	loading *ui.Signal[bool]

	// Main-thread state.
	views       map[string]*mygo.WebView
	shownTabID  string
	shownURL    string
	loadingByID map[string]bool
}

func tabsEqual(a, b []Tab) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func (m *Manager) newBlockState(blockID, initialURL string) *blockState {
	return m.newBlockStateWithSearch(blockID, initialURL, "")
}

func (m *Manager) newBlockStateWithSearch(blockID, initialURL, searchTemplate string) *blockState {
	model := NewTabsModel(blockID, initialURL, m.storageDir)
	if initialURL != "" && initialURL != "about:blank" {
		// A browser block created before the default-URL setting was applied
		// may have persisted a single blank tab. Seed it once when the block is
		// first viewed with a configured homepage.
		snap := model.Snapshot()
		if len(snap.Tabs) == 1 && (snap.Tabs[0].URL == "" || snap.Tabs[0].URL == "about:blank") {
			url := initialURL
			model.Update(snap.Tabs[0].ID, TabPatch{URL: &url})
		}
	}
	snap := model.Snapshot()
	activeURL := ""
	for _, tab := range snap.Tabs {
		if tab.ID == snap.ActiveTabID {
			activeURL = tab.URL
			break
		}
	}
	st := &blockState{
		blockID:        blockID,
		manager:        m,
		model:          model,
		homepage:       initialURL,
		searchTemplate: searchTemplate,
		tabs:           ui.NewSignalFunc(append([]Tab(nil), snap.Tabs...), tabsEqual),
		active:         ui.NewSignal(snap.ActiveTabID),
		urlText:        ui.NewSignal(activeURL),
		loadErr:        ui.NewSignal(""),
		canBack:        ui.NewSignal(false),
		canFwd:         ui.NewSignal(false),
		loading:        ui.NewSignal(false),
		views:          make(map[string]*mygo.WebView),
		loadingByID:    make(map[string]bool),
		shownTabID:     snap.ActiveTabID,
		shownURL:       activeURL,
	}
	return st
}

// ensureBlockMain must run on the main thread.
func (m *Manager) ensureBlockMain(blockID string) *blockState {
	return m.ensureBlockURLMain(blockID, "")
}

func (m *Manager) ensureBlockURLMain(blockID, initialURL string) *blockState {
	return m.ensureBlockURLSearchMain(blockID, initialURL, "")
}

func (m *Manager) ensureBlockURLSearchMain(blockID, initialURL, searchTemplate string) *blockState {
	m.mu.Lock()
	st := m.blocks[blockID]
	if st == nil {
		if initialURL == "" {
			initialURL = "about:blank"
		}
		st = m.newBlockStateWithSearch(blockID, initialURL, searchTemplate)
		m.blocks[blockID] = st
	} else {
		if st.searchTemplate == "" {
			st.searchTemplate = searchTemplate
		}
		if st.homepage == "" && initialURL != "" {
			st.homepage = initialURL
		}
	}
	m.mu.Unlock()
	return st
}

func (m *Manager) block(blockID string) *blockState {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.blocks[blockID]
}

// SetCDPEndpoint tells the manager how to discover WebView2 CDP targets.
// An empty or malformed endpoint disables discovery (Linux WebKitGTK has no
// CDP and the agent uses the external Chromium fallback).
func (m *Manager) SetCDPEndpoint(endpoint string) {
	raw := strings.TrimRight(strings.TrimSpace(endpoint), "/")
	if raw != "" {
		parsed, err := url.Parse(raw)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			raw = ""
		}
	}
	m.mu.Lock()
	changed := m.cdpEndpoint != raw
	m.cdpEndpoint = raw
	m.mu.Unlock()
	if changed {
		m.clearTargetClaims()
		if m.cdpClient != nil {
			m.cdpClient.CloseIdleConnections()
		}
	}
}

func (m *Manager) clearTargetClaims() {
	m.claimMu.Lock()
	m.targetOwners = make(map[string]tabTargetKey)
	m.tabTargets = make(map[tabTargetKey]string)
	m.claimMu.Unlock()
}

// claimTargetLocked records targetID for key while claimMu is held. A target
// already owned by another tab is never reassigned.
func (m *Manager) claimTargetLocked(key tabTargetKey, targetID string) {
	if targetID == "" {
		return
	}
	if old := m.tabTargets[key]; old != "" && old != targetID {
		if owner, ok := m.targetOwners[old]; ok && owner == key {
			delete(m.targetOwners, old)
		}
	}
	if owner, ok := m.targetOwners[targetID]; ok && owner != key {
		return
	}
	m.tabTargets[key] = targetID
	m.targetOwners[targetID] = key
}

func sameCDPURL(a, b string) bool {
	normalize := func(raw string) string {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			return ""
		}
		parsed, err := url.Parse(raw)
		if err != nil {
			return strings.TrimRight(raw, "/")
		}
		parsed.Scheme = strings.ToLower(parsed.Scheme)
		parsed.Fragment = ""
		parsed.Host = strings.ToLower(parsed.Host)
		parsed.Path = strings.TrimRight(parsed.Path, "/")
		return parsed.String()
	}
	left, right := normalize(a), normalize(b)
	return left != "" && left == right
}

type cdpTarget struct {
	ID    string `json:"id"`
	Type  string `json:"type"`
	URL   string `json:"url"`
	Title string `json:"title"`
}

// cdpTargetEligible accepts page targets whose URL can belong to a managed
// Terminal browser tab. Worker/browser targets and foreign schemes (devtools,
// extension, internal pages) can never be claimed.
func cdpTargetEligible(target cdpTarget) bool {
	if target.ID == "" {
		return false
	}
	if target.Type != "" && target.Type != "page" {
		return false
	}
	raw := strings.TrimSpace(target.URL)
	if raw == "" || raw == "about:blank" {
		return true
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil {
		return false
	}
	return true
}

func cdpTargetUnsettled(target cdpTarget) bool {
	raw := strings.TrimSpace(target.URL)
	return raw == "" || raw == "about:blank"
}

func (m *Manager) cdpTargets(ctx context.Context) []cdpTarget {
	targets, _ := m.fetchCDPTargets(ctx, cdpRequestTimeout)
	return targets
}

func (m *Manager) fetchCDPTargets(ctx context.Context, timeout time.Duration) ([]cdpTarget, bool) {
	m.mu.Lock()
	endpoint := m.cdpEndpoint
	m.mu.Unlock()
	if endpoint == "" || timeout <= 0 {
		return nil, false
	}
	targetURL := endpoint
	if !strings.HasSuffix(targetURL, "/json/list") && !strings.HasSuffix(targetURL, "/json") {
		targetURL += "/json/list"
	}
	if ctx == nil {
		ctx = context.Background()
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		return nil, false
	}
	client := m.cdpClient
	if client == nil {
		client = &http.Client{Transport: &http.Transport{Proxy: nil}}
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false
	}
	var list []cdpTarget
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&list) != nil {
		return nil, false
	}
	if list == nil {
		list = []cdpTarget{}
	}
	return list, true
}

type cdpTabCandidate struct {
	key tabTargetKey
	url string
}

// liveTabCandidates returns every mounted tab plus any requested handles not
// yet represented by a block state. Ordering is deterministic: sorted block
// IDs, then each block's tab order.
func (m *Manager) liveTabCandidates(blockID string, infos []TabInfo) []cdpTabCandidate {
	m.mu.Lock()
	blocks := make(map[string]*blockState, len(m.blocks))
	for id, st := range m.blocks {
		blocks[id] = st
	}
	m.mu.Unlock()

	ids := make([]string, 0, len(blocks))
	for id := range blocks {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	seen := make(map[tabTargetKey]bool)
	out := make([]cdpTabCandidate, 0)
	add := func(key tabTargetKey, rawURL string) {
		if key.tabID == "" || seen[key] {
			return
		}
		seen[key] = true
		out = append(out, cdpTabCandidate{key: key, url: rawURL})
	}
	for _, id := range ids {
		for _, tab := range blocks[id].model.Tabs() {
			add(tabTargetKey{blockID: id, tabID: tab.ID}, tab.URL)
		}
	}
	for _, info := range infos {
		add(tabTargetKey{blockID: blockID, tabID: info.TabID}, info.URL)
	}
	return out
}

// reconcileTargets applies claims under claimMu and returns the current target
// for each requested info. Claims are stable across calls; new matches prefer
// exact normalized URLs, choose duplicate-URL candidates by target ID, never
// reuse a foreign/claimed target, and only fall back to an unsettled
// (blank/empty) target when exactly one tab and one such target remain.
func (m *Manager) reconcileTargets(targets []cdpTarget, blockID string, infos []TabInfo) map[tabTargetKey]string {
	candidates := m.liveTabCandidates(blockID, infos)

	byID := make(map[string]cdpTarget, len(targets))
	for _, target := range targets {
		if !cdpTargetEligible(target) {
			continue
		}
		if _, exists := byID[target.ID]; exists {
			continue
		}
		byID[target.ID] = target
	}
	eligible := make([]cdpTarget, 0, len(byID))
	for _, target := range byID {
		eligible = append(eligible, target)
	}
	sort.Slice(eligible, func(i, j int) bool { return eligible[i].ID < eligible[j].ID })

	m.claimMu.Lock()
	defer m.claimMu.Unlock()
	if m.targetOwners == nil {
		m.targetOwners = make(map[string]tabTargetKey)
	}
	if m.tabTargets == nil {
		m.tabTargets = make(map[tabTargetKey]string)
	}

	// Forget claims whose target vanished from a non-empty discovery result.
	if len(eligible) > 0 {
		for targetID, owner := range m.targetOwners {
			if _, ok := byID[targetID]; ok {
				if _, ok := m.tabTargets[owner]; !ok {
					delete(m.targetOwners, targetID)
				}
				continue
			}
			delete(m.targetOwners, targetID)
			if current, ok := m.tabTargets[owner]; ok && current == targetID {
				delete(m.tabTargets, owner)
			}
		}
	}

	// Honor explicit caller handles only while the target exists and is unowned.
	for _, info := range infos {
		if info.TargetID == "" || info.TabID == "" {
			continue
		}
		if _, ok := byID[info.TargetID]; !ok {
			continue
		}
		key := tabTargetKey{blockID: blockID, tabID: info.TabID}
		if owner, ok := m.targetOwners[info.TargetID]; ok && owner != key {
			continue
		}
		if existing := m.tabTargets[key]; existing != "" && existing != info.TargetID {
			continue
		}
		m.claimTargetLocked(key, info.TargetID)
	}

	// Keep valid existing claims; match new tabs by URL deterministically.
	for _, candidate := range candidates {
		if targetID, ok := m.tabTargets[candidate.key]; ok {
			if _, live := byID[targetID]; live {
				continue
			}
			delete(m.tabTargets, candidate.key)
		}
		bestID := ""
		for _, target := range eligible {
			if _, owned := m.targetOwners[target.ID]; owned {
				continue
			}
			if sameCDPURL(target.URL, candidate.url) {
				bestID = target.ID
				break
			}
		}
		if bestID != "" {
			m.claimTargetLocked(candidate.key, bestID)
		}
	}

	// A single remaining tab and single remaining blank/unsettled page target
	// belong together even before the target reports its requested URL. A
	// concrete foreign URL is never paired this way.
	var unmatched []cdpTabCandidate
	for _, candidate := range candidates {
		if m.tabTargets[candidate.key] == "" {
			unmatched = append(unmatched, candidate)
		}
	}
	var unsettled []cdpTarget
	for _, target := range eligible {
		if _, owned := m.targetOwners[target.ID]; owned {
			continue
		}
		if cdpTargetUnsettled(target) {
			unsettled = append(unsettled, target)
		}
	}
	if len(unmatched) == 1 && len(unsettled) == 1 {
		m.claimTargetLocked(unmatched[0].key, unsettled[0].ID)
	}

	resolved := make(map[tabTargetKey]string, len(infos))
	for _, info := range infos {
		key := tabTargetKey{blockID: blockID, tabID: info.TabID}
		if targetID := m.tabTargets[key]; targetID != "" {
			resolved[key] = targetID
			continue
		}
		if info.TargetID != "" {
			if owner, ok := m.targetOwners[info.TargetID]; !ok || owner == key {
				resolved[key] = info.TargetID
			}
		}
	}
	return resolved
}

func (m *Manager) enrichTabs(ctx context.Context, blockID string, infos []TabInfo) []TabInfo {
	return m.enrichTabsBounded(ctx, blockID, infos, true)
}

func (m *Manager) enrichTabsOnce(ctx context.Context, blockID string, infos []TabInfo) []TabInfo {
	return m.enrichTabsBounded(ctx, blockID, infos, false)
}

func (m *Manager) enrichTabsBounded(ctx context.Context, blockID string, infos []TabInfo, poll bool) []TabInfo {
	// Fill a stable positive handle even when the engine exposes no real
	// webContents id. The agent bridge uses it only as a tab handle.
	for i := range infos {
		if infos[i].WebContentsID <= 0 {
			infos[i].WebContentsID = tabWebContentsID(blockID, infos[i].TabID)
		}
	}
	if len(infos) == 0 {
		return infos
	}
	if ctx == nil {
		ctx = context.Background()
	}
	m.mu.Lock()
	endpoint := m.cdpEndpoint
	m.mu.Unlock()
	if endpoint == "" {
		return infos
	}

	interval := m.cdpPollInterval
	if interval <= 0 {
		interval = defaultCDPPollInterval
	}
	timeout := m.cdpPollTimeout
	if !poll || timeout < 0 {
		timeout = 0
	}
	deadline := time.Now().Add(timeout)

	apply := func(resolved map[tabTargetKey]string, clearUnresolved bool) bool {
		allResolved := true
		for i := range infos {
			key := tabTargetKey{blockID: blockID, tabID: infos[i].TabID}
			if targetID := resolved[key]; targetID != "" {
				infos[i].TargetID = targetID
			} else if clearUnresolved {
				infos[i].TargetID = ""
			}
			if infos[i].TargetID == "" {
				allResolved = false
			}
		}
		return allResolved
	}
	applyCurrentClaims := func() bool {
		m.claimMu.Lock()
		resolved := make(map[tabTargetKey]string, len(infos))
		for _, info := range infos {
			key := tabTargetKey{blockID: blockID, tabID: info.TabID}
			if targetID := m.tabTargets[key]; targetID != "" {
				resolved[key] = targetID
			}
		}
		m.claimMu.Unlock()
		return apply(resolved, false)
	}

	for {
		reqTimeout := cdpRequestTimeout
		if poll && timeout > 0 {
			if remaining := time.Until(deadline); remaining < reqTimeout {
				reqTimeout = remaining
			}
		}
		targets, ok := m.fetchCDPTargets(ctx, reqTimeout)
		if ok {
			if apply(m.reconcileTargets(targets, blockID, infos), true) || !poll {
				return infos
			}
		} else {
			if applyCurrentClaims() || !poll {
				return infos
			}
		}
		if ctx.Err() != nil {
			return infos
		}
		if !poll || timeout <= 0 || !time.Now().Before(deadline) {
			return infos
		}
		wait := interval
		if remaining := time.Until(deadline); remaining < wait {
			wait = remaining
		}
		if wait <= 0 {
			return infos
		}
		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return infos
		case <-timer.C:
		}
	}
}

func tabWebContentsID(blockID, tabID string) int {
	h := fnv.New32a()
	_, _ = h.Write([]byte(blockID))
	_, _ = h.Write([]byte{0})
	_, _ = h.Write([]byte(tabID))
	id := int(h.Sum32() & 0x7fffffff)
	if id == 0 {
		id = 1
	}
	return id
}

func (st *blockState) publish() {
	snap := st.model.Snapshot()
	st.tabs.Set(snap.Tabs)
	st.active.Set(snap.ActiveTabID)
	var active *Tab
	for i := range snap.Tabs {
		if snap.Tabs[i].ID == snap.ActiveTabID {
			active = &snap.Tabs[i]
			break
		}
	}
	if active != nil {
		if st.shownTabID != active.ID || st.shownURL != active.URL || st.urlText.Peek() == "" {
			st.urlText.Set(active.URL)
		}
		st.shownTabID = active.ID
		st.shownURL = active.URL
	} else {
		st.urlText.Set("")
		st.shownTabID, st.shownURL = "", ""
	}
	view := st.views[snap.ActiveTabID]
	if view != nil {
		page := view.Page()
		st.canBack.Set(page.CanGoBack())
		st.canFwd.Set(page.CanGoForward())
		st.loading.Set(page.IsLoading())
	} else {
		st.canBack.Set(false)
		st.canFwd.Set(false)
		st.loading.Set(false)
	}
}

func (st *blockState) viewForMain(tabID string) *mygo.WebView {
	return st.views[tabID]
}

func (st *blockState) syncViewsMain() {
	if st.manager.win == nil {
		return
	}
	for _, tab := range st.model.Tabs() {
		if st.views[tab.ID] != nil {
			continue
		}
		v, err := st.manager.win.NewWebView(mygo.WebViewOptions{
			URL: tab.URL,
			Page: mygo.PageOptions{
				Untrusted:      true,
				DevTools:       mygo.DevToolsDisabled,
				UserAgent:      "",
				TrustedOrigins: nil,
			},
		})
		if err != nil {
			st.loadErr.Set(err.Error())
			continue
		}
		st.views[tab.ID] = v
		st.attachMain(tab.ID, v)
	}
}

func (st *blockState) attachMain(tabID string, view *mygo.WebView) {
	page := view.Page()
	page.OnDidNavigate(func(rawURL string) {
		mygo.RunOnMain(func() {
			if st.views[tabID] != view {
				return
			}
			if _, err := ValidateURL(rawURL); err != nil {
				return
			}
			st.loadErr.Set("")
			st.model.Update(tabID, TabPatch{URL: &rawURL})
			st.publish()
		})
	})
	page.OnPageTitleUpdated(func(e *mygo.TitleEvent) {
		e.PreventDefault()
		title := e.Title
		mygo.RunOnMain(func() {
			if st.views[tabID] != view {
				return
			}
			st.model.Update(tabID, TabPatch{Title: &title})
			st.publish()
		})
	})
	page.OnDidFinishLoad(func() {
		mygo.RunOnMain(func() {
			if st.views[tabID] != view {
				return
			}
			st.loadingByID[tabID] = false
			st.loadErr.Set("")
			st.publish()
		})
	})
	page.OnDidFailLoad(func(err *mygo.LoadError) {
		if err == nil {
			return
		}
		desc := err.Description
		mygo.RunOnMain(func() {
			if st.views[tabID] != view {
				return
			}
			st.loadingByID[tabID] = false
			st.loadErr.Set(desc)
			st.publish()
		})
	})
	page.OnWillNavigate(func(e *mygo.NavigateEvent) {
		if _, err := ValidateURL(e.URL); err != nil {
			e.PreventDefault()
		}
	})
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillDownload(func(e *mygo.DownloadEvent) { e.PreventDefault() })
	page.SetWindowOpenHandler(func(req mygo.WindowOpenRequest) *mygo.WindowOptions {
		rawURL := req.URL
		mygo.RunOnMain(func() {
			if st.views[tabID] != view {
				return
			}
			if normalized, err := ValidateURL(rawURL); err == nil {
				st.addTabMain(normalized, TabAddOptions{Automation: true})
			}
		})
		return nil
	})
}

func (st *blockState) newTabURL() string {
	if url := strings.TrimSpace(st.homepage); url != "" && url != "about:blank" {
		return url
	}
	return "about:blank"
}

func (st *blockState) addTabMain(rawURL string, opts TabAddOptions) *Tab {
	if st.manager.win == nil {
		return nil
	}
	normalized, err := ValidateURL(rawURL)
	if err != nil {
		normalized = "about:blank"
	}
	tab := st.model.Add(normalized, opts)
	if tab == nil {
		st.loadErr.Set("browser tab limit reached")
		return nil
	}
	st.syncViewsMain()
	st.publish()
	return tab
}

func (st *blockState) navigateActive() {
	raw := strings.TrimSpace(st.urlText.Peek())
	if raw == "" {
		return
	}
	normalized, err := NormalizeUserURLWithSearch(raw, st.searchTemplate)
	if err != nil {
		st.loadErr.Set(err.Error())
		return
	}
	activeID := st.model.Active()
	if activeID == "" {
		st.addTabMain(normalized, TabAddOptions{})
		return
	}
	st.model.Update(activeID, TabPatch{URL: &normalized})
	if v := st.views[activeID]; v != nil {
		if err := v.Page().LoadURL(normalized); err != nil {
			st.loadErr.Set(err.Error())
		}
	}
	st.publish()
}

func (st *blockState) activeViewMain() *mygo.WebView {
	return st.views[st.model.Active()]
}

func (st *blockState) goBack() {
	if v := st.activeViewMain(); v != nil {
		v.Page().GoBack()
	}
}
func (st *blockState) goForward() {
	if v := st.activeViewMain(); v != nil {
		v.Page().GoForward()
	}
}
func (st *blockState) reload() {
	if v := st.activeViewMain(); v != nil {
		if v.Page().IsLoading() {
			v.Page().Stop()
		} else {
			v.Page().Reload()
		}
		st.publish()
	}
}

// View builds the native browser block view. Call from a view on the main thread.
func (m *Manager) View(blockID string) ui.Element {
	return m.ViewURL(blockID, "")
}

// ViewURL builds the browser block view and seeds a new block state with the
// block's configured URL. Existing persisted tabs win over initialURL.
func (m *Manager) ViewURL(blockID, initialURL string) ui.Element {
	return m.ViewURLWithSearch(blockID, initialURL, "")
}

// ViewURLWithSearch seeds the block homepage and the search template used by
// the address bar. Existing persisted tabs win over the homepage.
func (m *Manager) ViewURLWithSearch(blockID, initialURL, searchTemplate string) ui.Element {
	st := m.ensureBlockURLSearchMain(blockID, initialURL, searchTemplate)
	st.syncViewsMain()
	root := ui.Column().Style(browserRoot).Children(func() {
		st.renderTabStrip()
		st.renderNavBar()
		ui.Dynamic(func() {
			if msg := st.loadErr.Get(); msg != "" {
				ui.Row().Style(errorBanner).Children(func() {
					ui.Icon(widgets.Icons.Warning).Style(
						s.Width(theme.IconSM), s.Height(theme.IconSM),
					)
					ui.Text(msg).Style(s.Grow(1), s.FontSize(theme.FontSM), s.SingleLine(true))
					widgets.IconButton(widgets.Icons.Close, "Dismiss", func() { st.loadErr.Set("") })
				})
			}
		})
		ui.Show(func() bool { return len(st.tabs.Get()) == 0 }, func() {
			ui.Column().Style(browserEmpty).Children(func() {
				ui.Text("No browser tabs").Style(
					s.FontSize(theme.FontXL), s.FontWeight(s.Semibold),
				)
				ui.Text("Start a new tab to browse.").Style(
					s.FontSize(theme.FontSM), theme.TextMuted,
				)
				widgets.PrimaryButton("New tab", func() { st.addTabMain(st.newTabURL(), TabAddOptions{}) })
			})
		}, func() {
			ui.Column().Style(browserContent).Children(func() {
				ui.For(st.tabs, func(t Tab) string { return t.ID }, func(t Tab) {
					v := st.viewForMain(t.ID)
					if v == nil {
						return
					}
					ui.Box().Style(fillBox).Hidden(func() bool { return st.active.Get() != t.ID }).Children(func() {
						ui.WebView(v).Style(fillBox)
					})
				})
			})
		})
	})
	return root
}

func (st *blockState) renderTabStrip() {
	widgets.TabStrip("Browser tabs", func() {
		ui.ScrollView().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Fill)).Children(func() {
			ui.Dynamic(func() {
				tabs := st.tabs.Get()
				active := st.active.Get()
				row := ui.Row().Style(
					s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceXS), s.Height(s.Fill),
				)
				row.Children(func() {
					for _, tab := range tabs {
						tab := tab
						title := strings.TrimSpace(tab.Title)
						if title == "" {
							title = strings.TrimSpace(tab.URL)
						}
						if title == "" {
							title = "New tab"
						}
						if len(title) > 36 {
							title = title[:35] + "…"
						}
						var tabEl ui.Element
						tabEl = widgets.TabFrom(widgets.TabSpec{
							Active:  tab.ID == active,
							Label:   title,
							Icon:    widgets.Icons.Globe,
							OnClose: func() { st.closeTabMain(tab.ID) },
							OnClick: func() {
								if st.model.Activate(tab.ID) {
									st.publish()
								}
							},
							DragValue: browserTabDragID(tab.ID),
							OnDrop: func(v any, at ui.Point) {
								src, ok := v.(browserTabDragID)
								if !ok {
									return
								}
								bounds := tabEl.Bounds()
								before := at.X < bounds.X+bounds.W/2
								to, ok := browserTabDropIndex(st.tabs.Peek(), string(src), tab.ID, before)
								if !ok {
									return
								}
								if st.model.Move(string(src), to) {
									st.publish()
								}
							},
							Menu: func(m *ui.Menu) {
								m.Item("Close tab").OnClick(func() { st.closeTabMain(tab.ID) })
								m.Item("Close other tabs").Disabled(len(st.tabs.Peek()) <= 1).OnClick(func() { st.closeOtherTabsMain(tab.ID) })
								m.Separator()
								m.Item("New tab").OnClick(func() {
									st.addTabMain(st.newTabURL(), TabAddOptions{})
								})
							},
						})
					}
				})
			})
		})
		widgets.IconButton(widgets.Icons.Plus, "New tab", func() {
			st.addTabMain(st.newTabURL(), TabAddOptions{})
		})
	})
}

func (st *blockState) renderNavBar() {
	widgets.Toolbar(func() {
		widgets.IconButton(widgets.Icons.ChevronLeft, "Back", st.goBack).
			Disabled(func() bool { return !st.canBack.Get() })
		widgets.IconButton(widgets.Icons.ChevronRight, "Forward", st.goForward).
			Disabled(func() bool { return !st.canFwd.Get() })
		widgets.IconButtonDynamic(func() *ui.SVG {
			if st.loading.Get() {
				return widgets.Icons.Stop
			}
			return widgets.Icons.Reload
		}, "Reload / stop", st.reload)
		ui.TextInput(st.urlText).Placeholder("Enter URL or search").OnSubmit(st.navigateActive).
			Style(s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM))
		widgets.PrimaryButton("Go", st.navigateActive)
	})
}

func (st *blockState) closeOtherTabsMain(keepID string) {
	tabs := st.model.Tabs()
	if len(tabs) <= 1 {
		return
	}
	keepFound := false
	for _, tab := range tabs {
		if tab.ID == keepID {
			keepFound = true
			break
		}
	}
	if !keepFound {
		return
	}
	for _, tab := range tabs {
		if tab.ID == keepID {
			continue
		}
		if v := st.views[tab.ID]; v != nil {
			delete(st.views, tab.ID)
			v.Destroy()
		}
		delete(st.loadingByID, tab.ID)
		_, _, _ = st.model.Close(tab.ID)
	}
	st.model.Activate(keepID)
	st.syncViewsMain()
	st.publish()
}

func (st *blockState) closeTabMain(tabID string) {
	_, next, ok := st.model.Close(tabID)
	if !ok {
		return
	}
	if v := st.views[tabID]; v != nil {
		delete(st.views, tabID)
		v.Destroy()
	}
	delete(st.loadingByID, tabID)
	if next != "" {
		st.syncViewsMain()
	}
	st.publish()
}

// Close destroys all browser WebViews owned by this manager.
func (m *Manager) Close() {
	mygo.RunOnMain(func() {
		m.mu.Lock()
		blocks := m.blocks
		m.blocks = make(map[string]*blockState)
		m.mu.Unlock()
		for _, st := range blocks {
			for id, v := range st.views {
				delete(st.views, id)
				v.Destroy()
			}
		}
	})
	m.clearTargetClaims()
	if m.cdpClient != nil {
		m.cdpClient.CloseIdleConnections()
	}
}

// ListTabs returns current tab info for a block.
func (m *Manager) ListTabs(blockID string) []TabInfo {
	st := m.block(blockID)
	if st == nil {
		return nil
	}
	snap := st.model.Snapshot()
	out := make([]TabInfo, 0, len(snap.Tabs))
	for _, tab := range snap.Tabs {
		out = append(out, tabInfo(st.blockID, tab, tab.ID == snap.ActiveTabID))
	}
	return m.enrichTabs(context.Background(), blockID, out)
}

func tabInfo(blockID string, tab Tab, active bool) TabInfo {
	return TabInfo{
		BlockID: blockID, TabID: tab.ID, URL: tab.URL, Title: tab.Title,
		Persist: tab.Persist, Active: active, Automation: tab.Automation,
	}
}

// OpenTab opens a tab in blockID (creating the block state if needed).
func (m *Manager) OpenTab(blockID, rawURL string, persist bool) (TabInfo, error) {
	normalized, err := ValidateURL(rawURL)
	if err != nil {
		return TabInfo{}, err
	}
	var info TabInfo
	var openErr error
	mygo.RunOnMain(func() {
		if m.win == nil {
			openErr = errors.New("browser manager has no window")
			return
		}
		st := m.ensureBlockMain(blockID)
		tab := st.addTabMain(normalized, TabAddOptions{Persist: persist, Automation: true})
		if tab == nil {
			openErr = errors.New("block reached the tab limit")
			return
		}
		info = tabInfo(blockID, *tab, true)
	})
	if openErr == nil {
		info = m.enrichTabs(context.Background(), blockID, []TabInfo{info})[0]
	}
	return info, openErr
}

// CloseTab closes one tab.
func (m *Manager) CloseTab(blockID, tabID string) (TabInfo, error) {
	var info TabInfo
	var closeErr error
	mygo.RunOnMain(func() {
		st := m.block(blockID)
		if st == nil {
			closeErr = fmt.Errorf("no mounted web block %s", blockID)
			return
		}
		tab, ok := st.model.Get(tabID)
		if !ok {
			closeErr = fmt.Errorf("unknown tab %s", tabID)
			return
		}
		info = tabInfo(blockID, tab, false)
		st.closeTabMain(tabID)
	})
	if closeErr == nil {
		info = m.enrichTabsOnce(context.Background(), blockID, []TabInfo{info})[0]
	}
	return info, closeErr
}

// ActivateTab selects one tab.
func (m *Manager) ActivateTab(blockID, tabID string) (TabInfo, error) {
	var info TabInfo
	var actErr error
	mygo.RunOnMain(func() {
		st := m.block(blockID)
		if st == nil {
			actErr = fmt.Errorf("no mounted web block %s", blockID)
			return
		}
		tab, ok := st.model.Get(tabID)
		if !ok {
			actErr = fmt.Errorf("unknown tab %s", tabID)
			return
		}
		if !st.model.Activate(tabID) {
			actErr = fmt.Errorf("unknown tab %s", tabID)
			return
		}
		st.syncViewsMain()
		st.publish()
		if v := st.views[tabID]; v != nil {
			v.Focus()
		}
		info = tabInfo(blockID, tab, true)
	})
	if actErr == nil {
		info = m.enrichTabsOnce(context.Background(), blockID, []TabInfo{info})[0]
	}
	return info, actErr
}

// PersistTab updates a tab's persist flag.
func (m *Manager) PersistTab(blockID, tabID string, persist bool) (TabInfo, error) {
	var info TabInfo
	var persistErr error
	mygo.RunOnMain(func() {
		st := m.block(blockID)
		if st == nil {
			persistErr = fmt.Errorf("no mounted web block %s", blockID)
			return
		}
		tab, ok := st.model.SetPersist(tabID, persist)
		if !ok {
			persistErr = fmt.Errorf("unknown tab %s", tabID)
			return
		}
		st.publish()
		info = tabInfo(blockID, tab, st.model.Active() == tabID)
	})
	if persistErr == nil {
		info = m.enrichTabsOnce(context.Background(), blockID, []TabInfo{info})[0]
	}
	return info, persistErr
}

// selectorExpression builds a safe JS expression for Page.EvalContext.
func selectorExpression(selector string, all, inner bool) string {
	method := "querySelector"
	if all {
		method = "querySelectorAll"
	}
	prop := "outerHTML"
	if inner {
		prop = "innerHTML"
	}
	selJSON, _ := json.Marshal(selector)
	return fmt.Sprintf(
		"return (() => { const toArr = x => (x instanceof NodeList) ? Array.from(x) : (x ? [x] : []); try { const result = document.%s(%s); const value = toArr(result).map(el => el.%s); return { value }; } catch (error) { return { error: error.message }; } })();",
		method, selJSON, prop,
	)
}

// WebSelector evaluates a selector in a tab via Page.EvalContext.
func (m *Manager) WebSelector(ctx context.Context, blockID, tabID, selector string, all, inner bool) ([]string, error) {
	if strings.TrimSpace(selector) == "" {
		return nil, errors.New("selector is required")
	}
	var view *mygo.WebView
	mygo.RunOnMain(func() {
		st := m.block(blockID)
		if st == nil {
			return
		}
		if tabID == "" {
			tabID = st.model.Active()
		}
		view = st.views[tabID]
		if view == nil {
			st.syncViewsMain()
			view = st.views[tabID]
		}
	})
	if view == nil {
		return nil, fmt.Errorf("no mounted web tab %s/%s", blockID, tabID)
	}
	raw, err := view.Page().EvalContext(ctx, selectorExpression(selector, all, inner))
	if err != nil {
		return nil, err
	}
	mObj, ok := raw.(map[string]any)
	if !ok {
		return nil, fmt.Errorf("unexpected selector result %T", raw)
	}
	if msg, ok := mObj["error"].(string); ok && msg != "" {
		return nil, errors.New(msg)
	}
	vals, ok := mObj["value"].([]any)
	if !ok {
		return nil, nil
	}
	out := make([]string, 0, len(vals))
	for _, v := range vals {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out, nil
}

var (
	browserRoot    = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Background(s.Palette.Background), s.Align(s.Stretch))
	fillBox        = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
	browserContent = s.Of(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch))
	browserEmpty   = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.SpaceSM), s.Padding(theme.SpaceXL))
	errorBanner    = s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceSM),
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		s.Background(s.Palette.Danger), s.TextColor(s.Palette.AccentText),
	)
)
