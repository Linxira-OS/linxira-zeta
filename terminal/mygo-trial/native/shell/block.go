// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

func (a *App) ensureTerminal(snap *wavesrv.Snapshot, block *wavesrv.Block) (*term.Block, *tsp.Host, *ui.Signal[tsp.HostSnapshot], error) {
	if b := a.termBlocks[block.OID]; b != nil {
		return b, a.tspHosts[block.OID], a.tspSnaps[block.OID], nil
	}
	titleSig := a.blockTitle(block.OID, blockTitleText(snap, block.OID))
	var sig *ui.Signal[tsp.HostSnapshot]
	rpc := a.rpcClient()
	dark := true
	if c := ui.Current(); c != nil {
		dark = c.Theme().Dark
	}
	host := tsp.NewHost(tsp.HostOptions{
		Send: func(data string) {
			if rpc == nil {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_ = rpc.ControllerInput(ctx, block.OID, []byte(data))
		},
		Cols: func() int { return 80 },
		Dark: dark,
		Visible: func() *bool {
			v := true
			return &v
		}(),
		OnSnapshot: func(snapshot tsp.HostSnapshot) {
			a.post(func() {
				if sig != nil {
					sig.Set(snapshot)
				}
			})
		},
	})
	sig = ui.NewSignalFunc(host.Snapshot(), hostSnapshotEqual)
	a.tspHosts[block.OID] = host
	a.tspSnaps[block.OID] = sig

	if rpc != nil {
		tabID := snap.TabID
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
			defer cancel()
			_ = rpc.ResyncTerminal(ctx, tabID, block.OID, 80, 24)
		}()
	}
	conn, err := term.NewConn(term.ConnConfig{
		HTTPClient: a.Client.HTTPClient(),
		FileURL:    a.Client.TermFileURL(block.OID),
		Header:     a.termHTTPHeader(),
		BlockID:    block.OID,
		RPC:        rpc,
		Filter: func(raw []byte) []byte {
			vt, _ := host.Accept(raw)
			return vt
		},
		Context: context.Background(),
	})
	if err != nil {
		return nil, host, sig, err
	}
	tb, err := term.NewBlock(term.BlockOptions{
		Conn:          conn,
		NoExitMessage: true,
		OnTitle: func(title string) {
			if strings.TrimSpace(title) != "" {
				a.post(func() { titleSig.Set(title) })
			}
		},
		OnResize: func(cols, rows int) {
			host.Resize(cols)
			_ = conn.Resize(cols, rows)
		},
	})
	if err != nil {
		_ = conn.Close()
		return nil, host, sig, err
	}
	a.termBlocks[block.OID] = tb
	return tb, host, sig, nil
}

func (a *App) renderTerminalBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	tb, host, sig, err := a.ensureTerminal(snap, block)
	if err != nil {
		ui.Column().Style(blockContentStyle, s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM)).Children(func() {
			ui.Text("Native terminal unavailable").Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold))
			ui.Text(err.Error()).Style(muted, s.FontSize(theme.FontSM)).Selectable()
		})
		return
	}
	_ = host
	active := func() bool {
		snapshot := sig.Get()
		return snapshot.Active && activeTSPSurface(snapshot) != nil
	}
	ui.Show(active, func() {
		a.renderTSPHost(block.OID, host, sig)
	}, func() {
		ui.Column().Style(blockContentStyle).Children(func() {
			tb.View().Style(s.Width(s.Fill), s.Height(s.Fill))
		})
	})
}

func activeTSPSurface(snapshot tsp.HostSnapshot) *tsp.Surface {
	if !snapshot.Active || len(snapshot.Surfaces) == 0 {
		return nil
	}
	for i := range snapshot.Surfaces {
		surface := &snapshot.Surfaces[i]
		if surface.ID == snapshot.ActiveSurfaceID && !surface.Kept {
			return surface
		}
	}
	for i := range snapshot.Surfaces {
		surface := &snapshot.Surfaces[i]
		if !surface.Kept && snapshot.Detached[surface.ID] == "" {
			return surface
		}
	}
	return nil
}

func hostSnapshotEqual(a, b tsp.HostSnapshot) bool {
	return a.Revision == b.Revision && a.Active == b.Active && a.Fallback == b.Fallback && a.HelloSeen == b.HelloSeen && a.ActiveSurfaceID == b.ActiveSurfaceID
}
