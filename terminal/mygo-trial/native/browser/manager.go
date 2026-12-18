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
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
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

// Manager owns native browser blocks inside one MyGo window.
type Manager struct {
	win        *mygo.Window
	storageDir string

	// cdpEndpoint is the loopback CDP discovery URL, when the system WebView
	// exposes one (WebView2 on Windows). Empty on platforms without CDP.
	cdpEndpoint string

	mu     sync.Mutex
	blocks map[string]*blockState
}

// NewManager creates a browser manager for win. storageDir may be empty.
func NewManager(win *mygo.Window, storageDir string) *Manager {
	return &Manager{win: win, storageDir: storageDir, blocks: make(map[string]*blockState)}
}

type blockState struct {
	blockID string
	manager *Manager
	model   *TabsModel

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
	model := NewTabsModel(blockID, initialURL, m.storageDir)
	snap := model.Snapshot()
	activeURL := ""
	for _, tab := range snap.Tabs {
		if tab.ID == snap.ActiveTabID {
			activeURL = tab.URL
			break
		}
	}
	st := &blockState{
		blockID:     blockID,
		manager:     m,
		model:       model,
		tabs:        ui.NewSignalFunc(append([]Tab(nil), snap.Tabs...), tabsEqual),
		active:      ui.NewSignal(snap.ActiveTabID),
		urlText:     ui.NewSignal(activeURL),
		loadErr:     ui.NewSignal(""),
		canBack:     ui.NewSignal(false),
		canFwd:      ui.NewSignal(false),
		loading:     ui.NewSignal(false),
		views:       make(map[string]*mygo.WebView),
		loadingByID: make(map[string]bool),
		shownTabID:  snap.ActiveTabID,
		shownURL:    activeURL,
	}
	return st
}

// ensureBlockMain must run on the main thread.
func (m *Manager) ensureBlockMain(blockID string) *blockState {
	return m.ensureBlockURLMain(blockID, "")
}

func (m *Manager) ensureBlockURLMain(blockID, initialURL string) *blockState {
	m.mu.Lock()
	st := m.blocks[blockID]
	if st == nil {
		if initialURL == "" {
			initialURL = "about:blank"
		}
		st = m.newBlockState(blockID, initialURL)
		m.blocks[blockID] = st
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
	if raw == "" {
		m.mu.Lock()
		m.cdpEndpoint = ""
		m.mu.Unlock()
		return
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		raw = ""
	}
	m.mu.Lock()
	m.cdpEndpoint = raw
	m.mu.Unlock()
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

func (m *Manager) cdpTargets(ctx context.Context) []cdpTarget {
	m.mu.Lock()
	endpoint := m.cdpEndpoint
	m.mu.Unlock()
	if endpoint == "" {
		return nil
	}
	url := endpoint
	if !strings.HasSuffix(url, "/json/list") && !strings.HasSuffix(url, "/json") {
		url += "/json/list"
	}
	reqCtx, cancel := context.WithTimeout(ctx, 600*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
	if err != nil {
		return nil
	}
	client := &http.Client{Transport: &http.Transport{Proxy: nil}}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var list []cdpTarget
	if json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&list) != nil {
		return nil
	}
	return list
}

func (m *Manager) enrichTabs(ctx context.Context, blockID string, infos []TabInfo) []TabInfo {
	// Fill a stable positive handle even when the engine exposes no real
	// webContents id. The agent bridge uses it only as a tab handle.
	for i := range infos {
		if infos[i].WebContentsID <= 0 {
			infos[i].WebContentsID = tabWebContentsID(blockID, infos[i].TabID)
		}
	}
	targets := m.cdpTargets(ctx)
	if len(targets) == 0 {
		return infos
	}
	used := map[string]bool{}
	for i := range infos {
		if infos[i].TargetID != "" {
			used[infos[i].TargetID] = true
			continue
		}
		for _, target := range targets {
			if target.Type != "" && target.Type != "page" || target.ID == "" || used[target.ID] {
				continue
			}
			if sameCDPURL(target.URL, infos[i].URL) ||
				(target.URL == "about:blank" && infos[i].URL == "about:blank") {
				infos[i].TargetID = target.ID
				used[target.ID] = true
				break
			}
		}
	}
	// A single page target with no URL match still belongs to the only tab.
	if len(infos) == 1 && infos[0].TargetID == "" {
		pageCount := 0
		onlyID := ""
		for _, target := range targets {
			if (target.Type == "" || target.Type == "page") && target.ID != "" {
				pageCount++
				onlyID = target.ID
			}
		}
		if pageCount == 1 {
			infos[0].TargetID = onlyID
		}
	}
	return infos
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
	normalized, err := NormalizeUserURL(raw)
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
	st := m.ensureBlockURLMain(blockID, initialURL)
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
				widgets.PrimaryButton("New tab", func() { st.addTabMain("about:blank", TabAddOptions{}) })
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
									st.addTabMain("about:blank", TabAddOptions{})
								})
							},
						})
					}
				})
			})
		})
		widgets.IconButton(widgets.Icons.Plus, "New tab", func() {
			st.addTabMain("about:blank", TabAddOptions{})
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
		info = m.enrichTabs(context.Background(), blockID, []TabInfo{info})[0]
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
		info = m.enrichTabs(context.Background(), blockID, []TabInfo{info})[0]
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
		info = m.enrichTabs(context.Background(), blockID, []TabInfo{info})[0]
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
