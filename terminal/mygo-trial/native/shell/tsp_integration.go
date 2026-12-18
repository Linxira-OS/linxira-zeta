// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/browser"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

// renderTSPHost renders the active native TSP surface for one terminal block.
// The host snapshot signal drives inner rebuilds so streamed transcript and
// tool updates do not recreate the surrounding native terminal.
func (a *App) renderTSPHost(blockID string, host *tsp.Host, sig *ui.Signal[tsp.HostSnapshot]) {
	_ = blockID
	ui.Dynamic(func() {
		snapshot := sig.Get()
		surface := activeTSPSurface(snapshot)
		if surface == nil {
			return
		}
		opts := tsp.RenderOptions{
			Emit: func(ev tsp.Event) {
				host.SendSurfaceEvent(surface.ID, ev)
			},
			Blobs:    host.Blobs(),
			Features: snapshot.Features,
			OnOpenURL: func(raw string) {
				if ui.SafeToOpen(raw) {
					_ = mygo.Shell.OpenExternal(raw)
				}
			},
			OpenWeb: func(node *tsp.Node) {
				if u, ok := node.Props["url"].(string); ok && u != "" {
					if ui.SafeToOpen(u) {
						title, _ := node.Props["title"].(string)
						a.openWebBlock(u, title)
					}
				}
			},
			FocusID:      surface.FocusedID,
			Conversation: surface.Mode == tsp.SurfaceInline && surface.Role == "zeta.session",
		}
		ui.Column().Style(
			s.Width(s.Fill), s.Height(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Align(s.Stretch), s.Background(s.Palette.Background), s.Overflow(s.Clip),
		).Children(func() {
			visible := visibleSurfaces(snapshot)
			if len(visible) > 1 {
				widgets.CompactTabStrip("Surfaces", func() {
					for _, vs := range visible {
						vs := vs
						title := vs.Title
						if title == "" {
							title = defaultSurfaceTitle(vs)
						}
						widgets.Tab(
							vs.ID == surface.ID, title, nil, nil,
							func() { host.ActivateSurface(vs.ID) },
						)
					}
				})
			}
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)), s.Align(s.Stretch)).Children(func() {
				doc := surface.Document
				tsp.Render(&doc, opts)
			})
		})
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

func defaultSurfaceTitle(surface tsp.Surface) string {
	if surface.Role != "" {
		return surface.Role
	}
	return "Surface"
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
