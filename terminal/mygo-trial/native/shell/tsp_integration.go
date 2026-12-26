// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/browser"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

var tspPageHeaderStyle = s.Of(
	s.Width(s.Fill), s.Height(theme.ControlSM), s.Padding(0, theme.SpaceSM),
	s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
	s.Background(theme.ToolbarBg),
	s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
)

// renderTSPHost renders the active native TSP surface for one terminal block.
// The host snapshot signal drives the stateful renderer and the tab strip, so
// streamed transcript/tool updates neither recreate the surrounding terminal
// nor reset disclosures, menus and editors.
func (a *App) renderTSPHost(blockID string, host *tsp.Host, sig *ui.Signal[tsp.HostSnapshot]) {
	if host == nil || sig == nil {
		return
	}
	state := termHostUIFor(host)
	if state == nil {
		return
	}
	if state.renderer == nil {
		state.renderer = tsp.NewRenderer(nil, tsp.RenderOptions{})
		state.rendererSurfaceID = ""
		state.rendererRev = -1
	}
	ui.Watch(func() int {
		return sig.Get().Revision
	}, func(_ int, _ int) {
		a.syncTSPSurfaceRenderer(host, state, sig)
	})
	root := ui.Column().Style(
		s.Width(s.Fill), s.Height(s.Fill), s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Background(s.Palette.Background), s.Overflow(s.Clip),
	).OnKey(func(ev ui.KeyEvent) bool {
		if host == nil || !host.SupportsSurfaceInput() {
			return false
		}
		surface := activeTSPSurface(sig.Peek())
		if surface == nil || !surface.Listen {
			return false
		}
		seq, ok := encodeSurfaceKey(ev)
		if !ok {
			return false
		}
		host.SendKey(surface.ID, seq)
		return true
	})
	root.Children(func() {
		ui.Dynamic(func() {
			snapshot := sig.Get()
			surface := activeTSPSurface(snapshot)
			if surface == nil {
				return
			}
			visible := visibleSurfaces(snapshot)
			if !showTSPSurfaceStrip(surface, visible) {
				return
			}
			widgets.CompactTabStrip(a.t(i18n.TspPages), func() {
				for _, vs := range visible {
					vs := vs
					a.renderTSPSurfaceTab(blockID, host, state, vs, vs.ID == surface.ID)
				}
			})
		})
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch)).Children(func() {
			state.renderer.Render()
		})
		a.renderImageViewer(host)
	})
}

func showTSPSurfaceStrip(active *tsp.Surface, visible []tsp.Surface) bool {
	if active != nil && active.Closable {
		return true
	}
	if len(visible) > 1 {
		return true
	}
	for _, surface := range visible {
		if surface.Mode != tsp.SurfaceInline && !surface.Kept {
			return true
		}
	}
	return false
}

func (a *App) renderTSPSurfaceTab(blockID string, host *tsp.Host, state *termHostUIState, surface tsp.Surface, active bool) {
	title := a.surfaceTitleFor(surface)
	onClose := func() {
		if state != nil && state.viewer != nil {
			state.viewer.open.Set(false)
		}
		host.CloseSurface(surface.ID)
	}
	row := ui.Row().Style(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceTiny),
		s.Height(theme.ControlSM),
	)
	if surface.Closable {
		row = row.OnPointer(func(ev ui.PointerEvent) {
			if ev.Kind == ui.PointerPress && ev.Button == 2 {
				onClose()
			}
		})
	}
	row.Children(func() {
		widgets.Tab(active, title, nil, nil, func() { host.ActivateSurface(surface.ID) })
		if surface.Closable {
			widgets.CompactIconButton(widgets.Icons.Close, a.tf(i18n.TspCloseSurface, title), onClose)
		}
		if surface.Mode != tsp.SurfaceInline {
			detachLabel := a.tf(i18n.TspOpenInPane, title)
			widgets.Button(func() {
				ui.Text("⧉").Style(s.FontSize(theme.FontSM), s.SingleLine(true))
			}, detachLabel, func() {
				a.openTSPPage(blockID, surface)
			})
		}
	})
}

func visibleSurfaces(snapshot tsp.HostSnapshot) []tsp.Surface {
	out := make([]tsp.Surface, 0, len(snapshot.Surfaces))
	for _, surface := range snapshot.Surfaces {
		if surface.Kept {
			continue
		}
		if snapshot.Detached != nil && snapshot.Detached[surface.ID] != "" {
			continue
		}
		out = append(out, surface)
	}
	return out
}

func (a *App) surfaceTitleFor(surface tsp.Surface) string {
	switch surface.Role {
	case "zeta.git":
		return a.t(i18n.TspGitPage)
	case "zeta.resume":
		return a.t(i18n.TspResumePage)
	case "zeta.team.workspace":
		return a.t(i18n.TspTeamWorkspace)
	case "zeta.inspect":
		return a.t(i18n.TspInspectPage)
	}
	if title := strings.TrimSpace(surface.Title); title != "" {
		return title
	}
	return a.t(i18n.TspPage)
}

func defaultSurfaceTitle(surface tsp.Surface) string {
	switch surface.Role {
	case "zeta.git":
		return "Git"
	case "zeta.resume":
		return "Resume conversation"
	case "zeta.team.workspace":
		return "Team workspace"
	case "zeta.inspect":
		return "Inspect"
	}
	if title := strings.TrimSpace(surface.Title); title != "" {
		return title
	}
	return "TSP page"
}

func findTSPSurface(snapshot tsp.HostSnapshot, id string) *tsp.Surface {
	for i := range snapshot.Surfaces {
		if snapshot.Surfaces[i].ID == id {
			return &snapshot.Surfaces[i]
		}
	}
	return nil
}

func (a *App) syncTSPSurfaceRenderer(host *tsp.Host, state *termHostUIState, sig *ui.Signal[tsp.HostSnapshot]) {
	if host == nil || state == nil || state.renderer == nil || sig == nil {
		return
	}
	snapshot := sig.Peek()
	surface := activeTSPSurface(snapshot)
	if surface == nil {
		if state.rendererSurfaceID != "" || state.rendererRev >= 0 {
			state.renderer.SetDocument(nil)
			state.rendererSurfaceID = ""
			state.rendererRev = -1
		}
		return
	}
	if state.rendererSurfaceID == surface.ID && state.rendererRev == snapshot.Revision {
		return
	}
	state.renderer.SetOptions(a.tspRenderOptions(host, *surface, snapshot, state.viewer))
	doc := surface.Document
	state.renderer.SetDocument(&doc)
	state.rendererSurfaceID = surface.ID
	state.rendererRev = snapshot.Revision
}

func (a *App) tspRenderOptions(host *tsp.Host, surface tsp.Surface, snapshot tsp.HostSnapshot, viewer *imageViewerState) tsp.RenderOptions {
	doc := surface.Document
	// Markdown and `el` images resolve against the pane's working directory,
	// not the app's: the agent runs in a terminal block whose cwd the shell
	// tracks (OSC 7 / cmd:cwd). Fall back to the process cwd, then the app's.
	baseDir := a.filesRootForSnapshot(a.currentSnapshot())
	if baseDir == "" {
		if wd, err := os.Getwd(); err == nil {
			baseDir = wd
		}
	}
	if baseDir == "" {
		baseDir = a.WorkingDir()
	}
	return tsp.RenderOptions{
		Cell:    snapshot.Cell,
		BaseDir: baseDir,
		Locale:  a.Locale(),
		Emit: func(ev tsp.Event) {
			if host != nil {
				host.SendSurfaceEvent(surface.ID, ev)
			}
		},
		Blobs:    host.Blobs(),
		Features: snapshot.Features,
		OnOpenURL: func(raw string) {
			if ui.SafeToOpen(raw) {
				_ = mygo.Shell.OpenExternal(raw)
			}
		},
		OpenWeb: func(node *tsp.Node) {
			if node == nil {
				return
			}
			if u, ok := node.Props["url"].(string); ok && u != "" {
				if ui.SafeToOpen(u) {
					title, _ := node.Props["title"].(string)
					a.openWebBlock(u, title)
				}
			}
		},
		OpenImage: func(node *tsp.Node) {
			if viewer != nil {
				viewer.openNode(node, &doc)
			}
		},
		FocusID:      surface.FocusedID,
		Conversation: surface.Mode == tsp.SurfaceInline && surface.Role == "zeta.session",
	}
}

// ── Detached TSP pages ──────────────────────────────────────────────────────

type tspPageState struct {
	blockID           string
	hostID            string
	surfaceID         string
	gen               uint64
	everLive          bool
	hostSeen          bool
	attached          bool
	closing           bool
	renderer          *tsp.Renderer
	viewer            *imageViewerState
	live              *ui.Signal[bool]
	title             *ui.Signal[string]
	closable          *ui.Signal[bool]
	emptyMsg          *ui.Signal[string]
	rendererSurfaceID string
	rendererRev       int
}

type tspPageObservation struct {
	hostsRev          int
	hostFound         bool
	hostBlockLive     bool
	snapshotAvailable bool
	snapshotRev       int
	surfaceFound      bool
	kept              bool
	inline            bool
	owner             string
	ownerLive         bool
	live              bool
	closable          bool
}

func (a *App) renderTSPPageBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if block == nil {
		return
	}
	hostID, _ := block.Meta["tsp:host"].(string)
	surfaceID, _ := block.Meta["tsp:surface"].(string)
	hostID = strings.TrimSpace(hostID)
	surfaceID = strings.TrimSpace(surfaceID)
	if hostID == "" || surfaceID == "" {
		a.renderTSPPageEmpty(a.t(i18n.TspPageUnbound))
		return
	}
	if block.OID == "" {
		a.renderTSPPageEmpty(a.t(i18n.TspPageUnbound))
		return
	}
	state := a.tspPageStateFor(block.OID, hostID, surfaceID)
	state.gen++
	gen := state.gen
	ui.OnCleanup(func() {
		if state.gen != gen {
			return
		}
		a.releaseTSPPageState(state)
		if current, ok := a.tspPages[state.blockID]; ok && current == state {
			delete(a.tspPages, state.blockID)
		}
	})
	ui.Watch(func() tspPageObservation {
		return a.observeTSPPage(state.blockID, state.hostID, state.surfaceID)
	}, func(obs tspPageObservation, _ tspPageObservation) {
		if state.gen != gen {
			return
		}
		a.applyTSPPageObservation(state, obs)
	})
	root := ui.Column().Style(blockStyle).OnKey(func(ev ui.KeyEvent) bool {
		host := a.hostForTSPPage(state)
		if host == nil || !host.SupportsSurfaceInput() {
			return false
		}
		sig := a.tspSnaps[state.hostID]
		if sig == nil {
			return false
		}
		surface := findTSPSurface(sig.Peek(), state.surfaceID)
		if surface == nil || surface.Kept || surface.Mode == tsp.SurfaceInline || !surface.Listen {
			return false
		}
		seq, ok := encodeSurfaceKey(ev)
		if !ok {
			return false
		}
		host.SendKey(surface.ID, seq)
		return true
	})
	root.Children(func() {
		ui.Show(state.live, func() {
			ui.Column().Style(blockContentStyle).Children(func() {
				ui.Row().Style(tspPageHeaderStyle).Children(func() {
					title := func() string { return state.title.Get() }
					ui.Text(title).Style(
						s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
						s.FontWeight(s.Semibold), s.SingleLine(true),
					).Tooltip(title)
					ui.Text(a.t(i18n.TspPageHint)).Style(
						s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.NoShrink(true),
					)
					ui.Show(state.closable, func() {
						widgets.CompactIconButton(widgets.Icons.Close, a.t(i18n.CommonClose), func() {
							if host := a.hostForTSPPage(state); host != nil {
								host.CloseSurface(state.surfaceID)
							}
						})
					})
					widgets.CompactIconButton(widgets.Icons.Minimize, a.t(i18n.TspPageClose), func() {
						a.closeTSPPage(state)
					})
				})
				ui.Column().Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch),
				).Children(func() {
					state.renderer.Render()
				})
			})
			a.renderImageViewerState(state.viewer, func() map[string]tsp.Blob {
				if host := a.hostForTSPPage(state); host != nil {
					return host.Blobs()
				}
				return nil
			})
		}, func() {
			ui.Column().Style(blockStyle).Children(func() {
				ui.Dynamic(func() {
					message := state.emptyMsg.Get()
					if strings.TrimSpace(message) == "" {
						return
					}
					widgets.EmptyState(message, "")
				})
			})
		})
	})
}

func (a *App) renderTSPPageEmpty(message string) {
	ui.Column().Style(blockStyle).Children(func() {
		widgets.EmptyState(message, "")
	})
}

func (a *App) tspPageStateFor(blockID, hostID, surfaceID string) *tspPageState {
	if a.tspPages == nil {
		a.tspPages = make(map[string]*tspPageState)
	}
	if existing := a.tspPages[blockID]; existing != nil {
		if existing.hostID == hostID && existing.surfaceID == surfaceID {
			return existing
		}
		a.releaseTSPPageState(existing)
		delete(a.tspPages, blockID)
	}
	state := &tspPageState{
		blockID:     blockID,
		hostID:      hostID,
		surfaceID:   surfaceID,
		renderer:    tsp.NewRenderer(nil, tsp.RenderOptions{}),
		viewer:      &imageViewerState{open: ui.NewSignal(false), index: ui.NewSignal(0)},
		live:        ui.NewSignal(false),
		title:       ui.NewSignal(""),
		closable:    ui.NewSignal(false),
		emptyMsg:    ui.NewSignal(""),
		rendererRev: -1,
	}
	a.tspPages[blockID] = state
	return state
}

func (a *App) releaseTSPPageState(state *tspPageState) {
	if state == nil {
		return
	}
	if state.attached {
		if host := a.hostForTSPPage(state); host != nil {
			host.ReleasePagePane(state.surfaceID, state.blockID)
		}
		state.attached = false
	}
}

func (a *App) hostForTSPPage(state *tspPageState) *tsp.Host {
	if state == nil || a == nil {
		return nil
	}
	return a.tspHosts[state.hostID]
}

func (a *App) observeTSPPage(blockID, hostID, surfaceID string) tspPageObservation {
	var obs tspPageObservation
	if a.hostsRev != nil {
		obs.hostsRev = a.hostsRev.Get()
	}
	if snap := a.Snapshot.Get(); snap != nil {
		obs.snapshotAvailable = true
		obs.hostBlockLive = snap.Blocks[hostID] != nil
	}
	if a.tspHosts[hostID] == nil {
		return obs
	}
	sig := a.tspSnaps[hostID]
	if sig == nil {
		return obs
	}
	obs.hostFound = true
	snapshot := sig.Get()
	obs.snapshotRev = snapshot.Revision
	surface := findTSPSurface(snapshot, surfaceID)
	if surface == nil {
		return obs
	}
	obs.surfaceFound = true
	obs.kept = surface.Kept
	obs.inline = surface.Mode == tsp.SurfaceInline
	obs.owner = snapshot.Detached[surfaceID]
	obs.live = !obs.kept && !obs.inline && (obs.owner == "" || obs.owner == blockID)
	obs.closable = surface.Closable
	if obs.owner != "" && obs.owner != blockID {
		snap := a.Snapshot.Get()
		obs.ownerLive = snap != nil && snap.Blocks[obs.owner] != nil
	}
	return obs
}

func (a *App) applyTSPPageObservation(state *tspPageState, obs tspPageObservation) {
	if state.closing {
		return
	}
	host := a.hostForTSPPage(state)
	// The owning terminal block went away (tab closed, pane closed, block
	// deleted): the detached page has nothing left to show. A page restored
	// before its terminal registers (hostSeen false) keeps waiting instead.
	hostBlockGone := obs.snapshotAvailable && !obs.hostBlockLive && state.hostSeen
	if host == nil || !obs.hostFound {
		state.attached = false
		state.live.Set(false)
		state.closable.Set(false)
		if hostBlockGone {
			a.closeTSPPage(state)
			return
		}
		// A restored page can bind its host after the page's first frame.
		state.emptyMsg.Set(a.t(i18n.TspPageUnbound))
		return
	}
	if hostBlockGone {
		state.closable.Set(false)
		a.closeTSPPage(state)
		return
	}
	state.hostSeen = state.hostSeen || obs.hostBlockLive
	if !obs.surfaceFound {
		if state.attached {
			host.ReleasePagePane(state.surfaceID, state.blockID)
			state.attached = false
		}
		state.live.Set(false)
		state.closable.Set(false)
		state.emptyMsg.Set(a.t(i18n.TspPageClosed))
		if state.everLive && !state.closing {
			a.closeTSPPage(state)
		}
		return
	}
	if obs.kept || obs.inline {
		if state.attached {
			host.ReleasePagePane(state.surfaceID, state.blockID)
			state.attached = false
		}
		state.live.Set(false)
		state.closable.Set(false)
		state.emptyMsg.Set(a.t(i18n.TspPageNotDetachable))
		// A surface that turned kept or inline can no longer be a page; the
		// terminal host owns it again, so its page must not linger.
		if state.everLive && !state.closing {
			a.closeTSPPage(state)
		}
		return
	}
	if obs.owner != "" && obs.owner != state.blockID {
		// A page whose previous owner block no longer exists takes the
		// surface over instead of becoming a second zombie viewer.
		if obs.ownerLive || !state.hostSeen {
			if state.attached {
				host.ReleasePagePane(state.surfaceID, state.blockID)
				state.attached = false
			}
			state.live.Set(false)
			state.closable.Set(false)
			state.emptyMsg.Set(a.t(i18n.TspPageOwnedElsewhere))
			return
		}
		host.TransferPagePane(state.surfaceID, obs.owner, state.blockID)
	}
	if !state.attached {
		if !host.AttachPagePane(state.surfaceID, state.blockID) {
			state.live.Set(false)
			state.closable.Set(false)
			state.emptyMsg.Set(a.t(i18n.TspPageNotDetachable))
			return
		}
		state.attached = true
	}
	state.closing = false
	state.everLive = true
	sig := a.tspSnaps[state.hostID]
	if sig == nil {
		state.live.Set(false)
		return
	}
	snapshot := sig.Peek()
	surface := findTSPSurface(snapshot, state.surfaceID)
	if surface == nil {
		return
	}
	state.title.Set(a.surfaceTitleFor(*surface))
	state.closable.Set(surface.Closable)
	if state.rendererSurfaceID != surface.ID || state.rendererRev != snapshot.Revision {
		state.renderer.SetOptions(a.tspRenderOptions(host, *surface, snapshot, state.viewer))
		doc := surface.Document
		state.renderer.SetDocument(&doc)
		state.rendererSurfaceID = surface.ID
		state.rendererRev = snapshot.Revision
	}
	state.emptyMsg.Set("")
	state.live.Set(true)
}

// closeTSPPageBlock removes a detached page using the same helpers as pane
// closes: a page inside a pane closes as a pane child, otherwise as a block.
func (a *App) closeTSPPageBlock(blockID string) {
	if blockID == "" {
		return
	}
	if snap := a.currentSnapshot(); snap != nil {
		for key, candidate := range snap.Blocks {
			if candidate == nil {
				continue
			}
			if view, _ := candidate.Meta["view"].(string); view != "pane" {
				continue
			}
			for _, child := range candidate.SubBlockIDs {
				if child == blockID {
					paneID := candidate.OID
					if paneID == "" {
						paneID = key
					}
					a.closePaneChild(paneID, blockID)
					return
				}
			}
		}
	}
	a.deleteBlockByID(blockID)
}

// closeTSPPage closes one detached page block. A live closable surface is
// closed from the page chrome first — the same `gone` the surface tab's ✕
// sends — so a fullscreen guest app runs its page.onClose instead of
// reappearing on the terminal viewport. Non-closable, kept and inline
// surfaces keep the presentation-only close: their page claim is released so
// the terminal tab strip shows them again. The terminal block is never
// touched.
func (a *App) closeTSPPage(state *tspPageState) {
	if state == nil || state.closing {
		return
	}
	state.closing = true
	a.closeTSPPageGuestSurface(state)
	a.releaseTSPPageClaim(state.blockID)
	state.attached = false
	state.live.Set(false)
	state.closable.Set(false)
	state.emptyMsg.Set(a.t(i18n.TspPageClosed))
	hostID := state.hostID
	a.closeTSPPageBlock(state.blockID)
	a.restoreTSPOwnerFocus(hostID)
}

// closeTSPPageGuestSurface closes the page's surface on its host when the
// guest made it closable, exactly as the surface tab's ✕ does. CloseSurface
// is a no-op for unknown, non-closable, kept and inline surfaces, so the
// presentation-only close keeps working for them.
func (a *App) closeTSPPageGuestSurface(state *tspPageState) {
	host := a.hostForTSPPage(state)
	if host == nil {
		return
	}
	sig := a.tspSnaps[state.hostID]
	if sig == nil {
		return
	}
	surface := findTSPSurface(sig.Peek(), state.surfaceID)
	if surface == nil || !surface.Closable || surface.Kept || surface.Mode == tsp.SurfaceInline {
		return
	}
	host.CloseSurface(state.surfaceID)
}

// releaseTSPPageClaim releases every surface the block owns on any live host,
// including a surface the page attached before its first mouse close. Hosts
// emit the release snapshot synchronously, so the terminal tab strip comes
// back before the block is deleted.
func (a *App) releaseTSPPageClaim(blockID string) {
	if blockID == "" {
		return
	}
	for hostID, host := range a.tspHosts {
		if host == nil {
			continue
		}
		sig := a.tspSnaps[hostID]
		if sig == nil {
			continue
		}
		snapshot := sig.Peek()
		for surfaceID, owner := range snapshot.Detached {
			if owner == blockID {
				host.ReleasePagePane(surfaceID, blockID)
			}
		}
	}
	for _, state := range a.tspPages {
		if state.blockID == blockID {
			state.attached = false
		}
	}
}

// restoreTSPOwnerFocus returns the keyboard to the terminal block that owns a
// closed page, since the page control that opened it is gone.
func (a *App) restoreTSPOwnerFocus(blockID string) {
	if blockID == "" {
		return
	}
	if !a.focusBlockByID(blockID) {
		return
	}
	if el, ok := a.focusTargets[blockID]; ok && el.ID() != 0 {
		el.Focus()
	}
}

// focusBlockByID focuses the leaf or pane tab showing blockID without any
// workspace mutation.
func (a *App) focusBlockByID(blockID string) bool {
	snap := a.Snapshot.Peek()
	if snap == nil || snap.Layout == nil || snap.Layout.RootNode == nil || blockID == "" {
		return false
	}
	if snap.Blocks[blockID] == nil {
		return false
	}
	if node := findLayoutNodeForBlock(snap.Layout.RootNode, blockID); node != nil {
		a.focusPane(node.ID)
		return true
	}
	for key, pane := range snap.Blocks {
		if pane == nil {
			continue
		}
		if view, _ := pane.Meta["view"].(string); view != "pane" {
			continue
		}
		for _, child := range pane.SubBlockIDs {
			if child != blockID {
				continue
			}
			paneID := pane.OID
			if paneID == "" {
				paneID = key
			}
			a.setPaneActive(paneID, blockID)
			if node := findLayoutNodeForBlock(snap.Layout.RootNode, paneID); node != nil {
				a.focusPane(node.ID)
			}
			return true
		}
	}
	return false
}

func findLayoutNodeForBlock(node *wavesrv.LayoutNode, blockID string) *wavesrv.LayoutNode {
	if node == nil || blockID == "" {
		return nil
	}
	if len(node.Children) == 0 && leafBlockID(node) == blockID {
		return node
	}
	for _, child := range node.Children {
		if found := findLayoutNodeForBlock(child, blockID); found != nil {
			return found
		}
	}
	return nil
}

func tspPageKey(hostID, surfaceID string) string {
	return hostID + "\x00" + surfaceID
}

// tspPageBlockFor returns the block already showing hostID's surface, so
// navigation focuses it instead of opening a second viewer for the same page.
func (a *App) tspPageBlockFor(hostID, surfaceID string) string {
	snap := a.Snapshot.Peek()
	if snap == nil || hostID == "" || surfaceID == "" {
		return ""
	}
	ids := make([]string, 0, len(snap.Blocks))
	for id := range snap.Blocks {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		block := snap.Blocks[id]
		if block == nil {
			continue
		}
		if view, _ := block.Meta["view"].(string); view != "tsp" {
			continue
		}
		if host, _ := block.Meta["tsp:host"].(string); strings.TrimSpace(host) != hostID {
			continue
		}
		if surface, _ := block.Meta["tsp:surface"].(string); strings.TrimSpace(surface) != surfaceID {
			continue
		}
		return id
	}
	return ""
}

// tspPageChoice is one detachable surface and the page block that already
// shows it, empty while the page is not open.
type tspPageChoice struct {
	Surface tsp.Surface
	BlockID string
}

// tspPageChoices lists the terminal block's live, detachable surfaces. It is
// the single source for page navigation, so the entry point disappears on its
// own when the host has no page to offer.
func (a *App) tspPageChoices(hostID string) []tspPageChoice {
	if hostID == "" {
		return nil
	}
	sig := a.tspSnaps[hostID]
	if sig == nil {
		return nil
	}
	snapshot := sig.Peek()
	choices := make([]tspPageChoice, 0, len(snapshot.Surfaces))
	for _, surface := range snapshot.Surfaces {
		if surface.ID == "" || surface.Kept || surface.Mode == tsp.SurfaceInline {
			continue
		}
		choices = append(choices, tspPageChoice{
			Surface: surface,
			BlockID: a.tspPageBlockFor(hostID, surface.ID),
		})
	}
	sort.SliceStable(choices, func(i, j int) bool {
		return a.surfaceTitleFor(choices[i].Surface) < a.surfaceTitleFor(choices[j].Surface)
	})
	return choices
}

// openTSPPage shows a live non-inline surface in its own split block, or
// focuses the block already showing it. It never opens a second page for the
// same surface, never sends a guest event and never starts an agent turn.
func (a *App) openTSPPage(termBlockID string, surface tsp.Surface) {
	if termBlockID == "" || surface.ID == "" || surface.Kept || surface.Mode == tsp.SurfaceInline {
		return
	}
	if blockID := a.tspPageBlockFor(termBlockID, surface.ID); blockID != "" {
		a.focusTSPPageBlock(blockID)
		return
	}
	key := tspPageKey(termBlockID, surface.ID)
	if a.tspOpening[key] || a.Client == nil {
		return
	}
	if a.rpcClient() == nil {
		return
	}
	snap := a.Snapshot.Peek()
	if snap == nil || snap.TabID == "" {
		return
	}
	tabID := snap.TabID
	meta := map[string]any{
		"view":        "tsp",
		"tsp:host":    termBlockID,
		"tsp:surface": surface.ID,
	}
	a.tspOpening[key] = true
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		var err error
		if rpc := a.rpcClient(); rpc == nil {
			err = errors.New("wavesrv connection is not ready")
		} else {
			_, err = rpc.CreateBlock(ctx, tabID, map[string]any{"meta": meta}, termBlockID, "splitright")
		}
		a.post(func() {
			delete(a.tspOpening, key)
			if err != nil {
				a.Error.Set(err.Error())
				return
			}
			a.requestRefresh()
		})
	}()
}

// focusTSPPageBlock brings an existing page block forward.
func (a *App) focusTSPPageBlock(blockID string) bool {
	return a.focusBlockByID(blockID)
}

func (a *App) tspPageTitleForBlock(block *wavesrv.Block) string {
	if block == nil || block.Meta == nil {
		return ""
	}
	hostID, _ := block.Meta["tsp:host"].(string)
	surfaceID, _ := block.Meta["tsp:surface"].(string)
	hostID = strings.TrimSpace(hostID)
	surfaceID = strings.TrimSpace(surfaceID)
	if hostID == "" || surfaceID == "" {
		return ""
	}
	if sig := a.tspSnaps[hostID]; sig != nil {
		if surface := findTSPSurface(sig.Peek(), surfaceID); surface != nil {
			return a.surfaceTitleFor(*surface)
		}
	}
	return ""
}

// ── Image viewer (zoom modal) ───────────────────────────────────────────────

func collectImageNodes(doc *tsp.Document) []*tsp.Node {
	if doc == nil {
		return nil
	}
	seen := make(map[string]bool, len(doc.Nodes))
	var out []*tsp.Node
	var walk func(*tsp.Node)
	walk = func(node *tsp.Node) {
		if node == nil || seen[node.ID] {
			return
		}
		seen[node.ID] = true
		if node.Kind == "image" && node.Props != nil {
			blob, _ := node.Props["blob"].(string)
			builtin, _ := node.Props["builtin"].(string)
			if blob != "" || builtin != "" {
				out = append(out, node)
			}
		}
		for _, child := range node.Children {
			walk(child)
		}
	}
	for _, root := range doc.Roots {
		walk(root)
	}
	return out
}

func (v *imageViewerState) openNode(node *tsp.Node, doc *tsp.Document) {
	if v == nil || node == nil {
		return
	}
	images := collectImageNodes(doc)
	index := -1
	for i, image := range images {
		if image.ID == node.ID {
			index = i
			break
		}
	}
	if index < 0 {
		images = []*tsp.Node{node}
		index = 0
	}
	v.images = images
	v.index.Set(index)
	v.open.Set(true)
}

func (v *imageViewerState) step(delta int) {
	if v == nil || len(v.images) <= 1 {
		return
	}
	index := (v.index.Peek() + delta) % len(v.images)
	if index < 0 {
		index += len(v.images)
	}
	v.index.Set(index)
}

func nativeImageElement(src ui.ImageSource) *ui.ImageElement {
	switch x := src.(type) {
	case *ui.Bitmap:
		return ui.Image(x)
	case *ui.SVG:
		return ui.Image(x)
	}
	return nil
}

func (a *App) renderImageViewer(host *tsp.Host) {
	if host == nil {
		return
	}
	state := termHostUIFor(host)
	if state == nil || state.viewer == nil {
		return
	}
	a.renderImageViewerState(state.viewer, host.Blobs)
}

func (a *App) renderImageViewerState(viewer *imageViewerState, blobs func() map[string]tsp.Blob) {
	if viewer == nil || viewer.open == nil {
		return
	}
	ui.Dialog(viewer.open, func(panel ui.Element) {
		panel.Style(
			s.Width(s.Px(720)), s.Height(s.Px(540)),
			s.Direction(s.Vertical), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			s.Padding(theme.SpaceLG), s.Background(s.Palette.Background),
			s.BorderWidth(theme.Hairline), s.BorderColor(s.Palette.Border),
			s.Radius(theme.RadiusLG),
		).Label(a.t(i18n.TspImageViewer))
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Text(a.t(i18n.TspImageViewer)).Style(
				s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.Grow(1), s.SingleLine(true),
			)
			ui.Button(a.t(i18n.CommonClose)).OnClick(func() { viewer.open.Set(false) })
		})
		ui.Dynamic(func() {
			images := viewer.images
			if len(images) == 0 {
				ui.Text(a.t(i18n.TspImageUnavailable)).Style(muted, s.FontSize(theme.FontSM))
				return
			}
			index := viewer.index.Get()
			if index < 0 || index >= len(images) {
				index = 0
			}
			image := images[index]
			name := tsp.ImageDisplayName(image, a.t(i18n.TspImageFallback))
			ui.Column().Style(
				s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				s.Align(s.Stretch), s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Row().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Direction(s.Horizontal), s.Align(s.Center), s.Justify(s.Center), s.Gap(theme.SpaceSM),
				).Children(func() {
					if len(images) > 1 {
						ui.Button("‹").Label(a.t(i18n.TspImagePrevious)).OnClick(func() { viewer.step(-1) })
					}
					var blobMap map[string]tsp.Blob
					if blobs != nil {
						blobMap = blobs()
					}
					src, ok := tsp.ImageSourceForNode(image, blobMap)
					if img := nativeImageElement(src); ok && img != nil {
						img.Fit(ui.Contain).Style(
							s.Width(s.Fill), s.Height(s.Fill),
							s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
						)
					} else {
						ui.Text(a.t(i18n.TspImageUnavailable)).Style(muted, s.FontSize(theme.FontSM))
					}
					if len(images) > 1 {
						ui.Button("›").Label(a.t(i18n.TspImageNext)).OnClick(func() { viewer.step(1) })
					}
				})
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
				).Children(func() {
					ui.Text(name).Style(muted, s.FontSize(theme.FontSM), s.Grow(1), s.SingleLine(true))
					if len(images) > 1 {
						ui.Text(fmt.Sprintf("%d / %d", index+1, len(images))).Style(muted, s.FontSize(theme.FontXS))
					}
				})
			})
		})
	})
}

// ── Addressed surface key sequences (zeta-input) ────────────────────────────

var surfaceNavigationKeys = map[ui.Key]string{
	ui.KeyUp:    "A",
	ui.KeyDown:  "B",
	ui.KeyRight: "C",
	ui.KeyLeft:  "D",
	ui.KeyHome:  "H",
	ui.KeyEnd:   "F",
	ui.KeyF1:    "P",
	ui.KeyF2:    "Q",
	ui.KeyF3:    "R",
	ui.KeyF4:    "S",
}

var surfaceTildeKeys = map[ui.Key]int{
	ui.KeyInsert:   2,
	ui.KeyDelete:   3,
	ui.KeyPageUp:   5,
	ui.KeyPageDown: 6,
	ui.KeyF5:       15,
	ui.KeyF6:       17,
	ui.KeyF7:       18,
	ui.KeyF8:       19,
	ui.KeyF9:       20,
	ui.KeyF10:      21,
	ui.KeyF11:      23,
	ui.KeyF12:      24,
}

var surfaceNamedCharKeys = map[ui.Key]int{
	ui.KeyEscape:    27,
	ui.KeyEnter:     13,
	ui.KeyTab:       9,
	ui.KeyBackspace: 127,
}

func shiftSurfaceRune(r rune) rune {
	switch r {
	case '1':
		return '!'
	case '2':
		return '@'
	case '3':
		return '#'
	case '4':
		return '$'
	case '5':
		return '%'
	case '6':
		return '^'
	case '7':
		return '&'
	case '8':
		return '*'
	case '9':
		return '('
	case '0':
		return ')'
	case '-':
		return '_'
	case '=':
		return '+'
	case ',':
		return '<'
	case '.':
		return '>'
	case '/':
		return '?'
	case ';':
		return ':'
	case '\'':
		return '"'
	case '[':
		return '{'
	case ']':
		return '}'
	case '\\':
		return '|'
	case '`':
		return '~'
	}
	return r
}

func keyRune(key ui.Key, shift bool) (rune, bool) {
	var r rune
	switch {
	case key >= ui.KeyA && key <= ui.KeyZ:
		r = 'a' + rune(key-ui.KeyA)
		if shift {
			r = unicode.ToUpper(r)
		}
	case key >= ui.Key0 && key <= ui.Key9:
		r = '0' + rune(key-ui.Key0)
		if shift {
			r = shiftSurfaceRune(r)
		}
	default:
		switch key {
		case ui.KeySpace:
			r = ' '
		case ui.KeyMinus:
			r = '-'
		case ui.KeyEqual:
			r = '='
		case ui.KeyComma:
			r = ','
		case ui.KeyPeriod:
			r = '.'
		case ui.KeySlash:
			r = '/'
		case ui.KeySemicolon:
			r = ';'
		case ui.KeyQuote:
			r = '\''
		case ui.KeyBracketLeft:
			r = '['
		case ui.KeyBracketRight:
			r = ']'
		case ui.KeyBackslash:
			r = '\\'
		case ui.KeyBackquote:
			r = '`'
		default:
			return 0, false
		}
		if shift && r != ' ' {
			r = shiftSurfaceRune(r)
		}
	}
	return r, true
}

// encodeSurfaceKey ports the frontend's encodeSurfaceKey: a complete xterm or
// CSI-u sequence for a key the native widgets did not consume.
func encodeSurfaceKey(ev ui.KeyEvent) (string, bool) {
	mods := 1
	if ev.Mods&ui.Shift != 0 {
		mods++
	}
	if ev.Mods&ui.Alt != 0 {
		mods += 2
	}
	if ev.Mods&ui.Ctrl != 0 {
		mods += 4
	}
	if ev.Mods&ui.Super != 0 {
		mods += 8
	}
	if nav, ok := surfaceNavigationKeys[ev.Key]; ok {
		if mods != 1 {
			return fmt.Sprintf("\x1b[1;%d%s", mods, nav), true
		}
		if ev.Key >= ui.KeyF1 && ev.Key <= ui.KeyF4 {
			return "\x1bO" + nav, true
		}
		return "\x1b[" + nav, true
	}
	if tilde, ok := surfaceTildeKeys[ev.Key]; ok {
		if mods == 1 {
			return fmt.Sprintf("\x1b[%d~", tilde), true
		}
		return fmt.Sprintf("\x1b[%d;%d~", tilde, mods), true
	}
	if named, ok := surfaceNamedCharKeys[ev.Key]; ok {
		if mods == 1 {
			return string(rune(named)), true
		}
		return fmt.Sprintf("\x1b[%d;%du", named, mods), true
	}
	r, ok := keyRune(ev.Key, ev.Mods&ui.Shift != 0)
	if !ok {
		return "", false
	}
	if ev.Mods&(ui.Ctrl|ui.Alt|ui.Super) == 0 {
		return string(r), true
	}
	lower := unicode.ToLower(r)
	if ev.Mods == ui.Ctrl && lower >= 'a' && lower <= 'z' && lower != 'j' && lower != 'm' && lower != 'i' {
		return string(rune(lower - 'a' + 1)), true
	}
	return fmt.Sprintf("\x1b[%d;%du", lower, mods), true
}

// openWebBlock opens a TSP web node in a real native browser block through
// the WSH createblock command; the ordinary external-browser path remains
// available when the RPC connection or URL validation fails.
func (a *App) openWebBlock(rawURL, title string) {
	normalized, err := browser.ValidateURL(rawURL)
	if err != nil {
		if ui.SafeToOpen(rawURL) {
			_ = mygo.Shell.OpenExternal(rawURL)
		}
		return
	}
	snap := a.currentSnapshot()
	rpc := a.rpcClient()
	if snap == nil || snap.TabID == "" || rpc == nil {
		_ = mygo.Shell.OpenExternal(normalized)
		return
	}
	meta := map[string]any{"view": "web", "url": normalized}
	if title = strings.TrimSpace(title); title != "" {
		meta["title"] = title
	}
	a.runAsync(func(ctx context.Context) error {
		_, err := rpc.CreateBlock(ctx, snap.TabID, map[string]any{"meta": meta}, "", "")
		return err
	})
}
