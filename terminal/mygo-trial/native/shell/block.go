// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"errors"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/term"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/tsp"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
)

const (
	defaultTermCols = 80
	defaultTermRows = 24
)

type termSize struct {
	cols int
	rows int
}

var errTermRPCUnavailable = errors.New("wavesrv connection is not ready")

// appTermRPC resolves the active wavesrv RPC per call so a terminal block
// created before wavesrv connects, or one that survives a reconnect, routes
// input, resize and TSP replies through the current connection instead of a
// nil or closed one captured at view construction.
type appTermRPC struct {
	app *App
}

func (r appTermRPC) ControllerInput(ctx context.Context, blockID string, input []byte) error {
	rpc := r.app.rpcClient()
	if rpc == nil {
		return errTermRPCUnavailable
	}
	return rpc.ControllerInput(ctx, blockID, input)
}

func (r appTermRPC) ControllerInputRaw(ctx context.Context, blockID string, extra map[string]any) error {
	rpc := r.app.rpcClient()
	if rpc == nil {
		return errTermRPCUnavailable
	}
	return rpc.ControllerInputRaw(ctx, blockID, extra)
}

func (a *App) termSize(blockID string) (int, int) {
	if size, ok := a.termSizes[blockID]; ok && size.cols > 0 && size.rows > 0 {
		return size.cols, size.rows
	}
	return defaultTermCols, defaultTermRows
}

func (a *App) rememberTermSize(blockID string, cols, rows int) {
	if blockID == "" || cols <= 0 || rows <= 0 {
		return
	}
	a.termSizes[blockID] = termSize{cols: cols, rows: rows}
}

// maybeResyncTerminal asks wavesrv to attach the block controller once per
// RPC connection. A reconnect or a late RPC attach therefore resyncs on the
// next render with the last known terminal grid size.
func (a *App) maybeResyncTerminal(blockID, tabID string) {
	rpc := a.rpcClient()
	if rpc == nil || blockID == "" || tabID == "" {
		return
	}
	if a.termRPCs[blockID] == rpc {
		return
	}
	a.termRPCs[blockID] = rpc
	cols, rows := a.termSize(blockID)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = rpc.ResyncTerminal(ctx, tabID, blockID, cols, rows)
	}()
}

// newTerminalTransport builds the native TSP host and wavesrv PTY connection
// for a block with RPC routing that follows the active connection. It is
// independent of the MyGo terminal plugin so connection and reconnect
// behavior stays testable without the native VT library.
func (a *App) newTerminalTransport(block *wavesrv.Block, dark bool) (*tsp.Host, *ui.Signal[tsp.HostSnapshot], *term.Conn, error) {
	var sig *ui.Signal[tsp.HostSnapshot]
	rpc := appTermRPC{app: a}
	host := tsp.NewHost(tsp.HostOptions{
		Send: func(data string) {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_ = rpc.ControllerInput(ctx, block.OID, []byte(data))
		},
		Cols: func() int {
			cols, _ := a.termSize(block.OID)
			return cols
		},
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
		return host, sig, nil, err
	}
	return host, sig, conn, nil
}

func (a *App) ensureTerminal(snap *wavesrv.Snapshot, block *wavesrv.Block) (*term.Block, *tsp.Host, *ui.Signal[tsp.HostSnapshot], error) {
	if b := a.termBlocks[block.OID]; b != nil {
		a.maybeResyncTerminal(block.OID, snap.TabID)
		return b, a.tspHosts[block.OID], a.tspSnaps[block.OID], nil
	}
	titleSig := a.blockTitle(block.OID, blockTitleText(snap, block.OID))
	dark := true
	if c := ui.Current(); c != nil {
		dark = c.Theme().Dark
	}
	host, sig, conn, err := a.newTerminalTransport(block, dark)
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
			a.rememberTermSize(block.OID, cols, rows)
			host.Resize(cols)
			_ = conn.Resize(cols, rows)
		},
	})
	if err != nil {
		_ = conn.Close()
		return nil, host, sig, err
	}
	a.termBlocks[block.OID] = tb
	a.maybeResyncTerminal(block.OID, snap.TabID)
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
