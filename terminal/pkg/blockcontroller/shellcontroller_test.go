// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package blockcontroller

import (
	"context"
	"io"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/shellexec"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// fakeShellConn implements the ConnInterface methods the shell controller uses
// in these tests; the embedded interface covers the PTY methods.
type fakeShellConn struct {
	shellexec.ConnInterface

	lock     sync.Mutex
	setSizes []waveobj.TermSize
	exitCode int
}

func (f *fakeShellConn) SetSize(rows int, cols int) error {
	f.lock.Lock()
	defer f.lock.Unlock()
	f.setSizes = append(f.setSizes, waveobj.TermSize{Rows: rows, Cols: cols})
	return nil
}

func (f *fakeShellConn) setSizeCount() int {
	f.lock.Lock()
	defer f.lock.Unlock()
	return len(f.setSizes)
}

func (f *fakeShellConn) lastSetSize() waveobj.TermSize {
	f.lock.Lock()
	defer f.lock.Unlock()
	if len(f.setSizes) == 0 {
		return waveobj.TermSize{}
	}
	return f.setSizes[len(f.setSizes)-1]
}

func (f *fakeShellConn) Read([]byte) (int, error)    { return 0, io.EOF }
func (f *fakeShellConn) Write(p []byte) (int, error) { return len(p), nil }
func (f *fakeShellConn) Close() error                { return nil }
func (f *fakeShellConn) KillGraceful(time.Duration)  {}
func (f *fakeShellConn) Wait() error                 { return nil }
func (f *fakeShellConn) ExitCode() int               { return f.exitCode }
func (f *fakeShellConn) ExitSignal() string          { return "" }

func initTermSizeTestStore(t *testing.T) context.Context {
	t.Helper()
	dataDir := t.TempDir()
	prevDataDir := wavebase.DataHome_VarCache
	t.Cleanup(func() { wavebase.DataHome_VarCache = prevDataDir })
	wavebase.DataHome_VarCache = dataDir
	if err := os.MkdirAll(filepath.Join(dataDir, wavebase.WaveDBDir), 0700); err != nil {
		t.Fatalf("failed to create wave db dir: %v", err)
	}
	if err := wstore.InitWStore(); err != nil {
		t.Fatalf("failed to init wstore: %v", err)
	}
	t.Cleanup(func() {
		if err := wstore.CloseWStore(); err != nil {
			t.Errorf("failed to close wstore: %v", err)
		}
	})
	return context.Background()
}

func insertTermSizeTestBlock(t *testing.T, ctx context.Context) string {
	t.Helper()
	blockId := uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId}); err != nil {
		t.Fatalf("failed to insert block: %v", err)
	}
	return blockId
}

func TestUpdateTermSizeSkipsUnchangedSize(t *testing.T) {
	ctx := initTermSizeTestStore(t)
	blockId := insertTermSizeTestBlock(t, ctx)
	conn := &fakeShellConn{}
	shellProc := &shellexec.ShellProc{Cmd: conn}
	state := &termSizeState{}

	first := waveobj.TermSize{Rows: 40, Cols: 120}
	updateTermSize(shellProc, blockId, state, first)
	if got := conn.setSizeCount(); got != 1 {
		t.Fatalf("SetSize calls after first update = %d, want 1", got)
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatalf("DBMustGet: %v", err)
	}
	version := waveobj.GetVersion(block)
	if block.RuntimeOpts == nil || block.RuntimeOpts.TermSize != first {
		t.Fatalf("RuntimeOpts.TermSize = %+v, want %+v", block.RuntimeOpts, first)
	}

	updateTermSize(shellProc, blockId, state, first)
	if got := conn.setSizeCount(); got != 1 {
		t.Fatalf("duplicate size issued %d SetSize calls, want 1", got)
	}
	block, err = wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatalf("DBMustGet: %v", err)
	}
	if got := waveobj.GetVersion(block); got != version {
		t.Fatalf("duplicate size wrote DB (version %d -> %d)", version, got)
	}

	second := waveobj.TermSize{Rows: 41, Cols: 121}
	updateTermSize(shellProc, blockId, state, second)
	if got := conn.setSizeCount(); got != 2 {
		t.Fatalf("changed size issued %d SetSize calls, want 2", got)
	}
	if got := conn.lastSetSize(); got != second {
		t.Fatalf("last SetSize = %+v, want %+v", got, second)
	}
}

func TestTermSizeUpdaterCoalescesBurst(t *testing.T) {
	ctx := initTermSizeTestStore(t)
	blockId := insertTermSizeTestBlock(t, ctx)
	conn := &fakeShellConn{}
	shellProc := &shellexec.ShellProc{Cmd: conn}
	state := &termSizeState{}
	updater := newTermSizeUpdater(time.Hour, func(termSize waveobj.TermSize) {
		updateTermSize(shellProc, blockId, state, termSize)
	})

	var last waveobj.TermSize
	for i := range 10 {
		last = waveobj.TermSize{Rows: 30 + i, Cols: 100 + i}
		updater.Submit(last)
	}
	updater.Stop()

	if got := conn.setSizeCount(); got < 1 || got > 2 {
		t.Fatalf("10 rapid updates issued %d SetSize calls, want 1-2", got)
	}
	if got := conn.lastSetSize(); got != last {
		t.Fatalf("last SetSize = %+v, want final size %+v", got, last)
	}
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatalf("DBMustGet: %v", err)
	}
	if block.RuntimeOpts == nil || block.RuntimeOpts.TermSize != last {
		t.Fatalf("RuntimeOpts.TermSize = %+v, want final size %+v", block.RuntimeOpts, last)
	}
	if got := waveobj.GetVersion(block); got > 2 {
		t.Fatalf("10 rapid updates wrote DB %d times, want at most 2", got)
	}
}

func TestTermSizeUpdaterAppliesFinalSizeAfterWindow(t *testing.T) {
	ctx := initTermSizeTestStore(t)
	blockId := insertTermSizeTestBlock(t, ctx)
	conn := &fakeShellConn{}
	shellProc := &shellexec.ShellProc{Cmd: conn}
	state := &termSizeState{}
	applied := make(chan waveobj.TermSize, 4)
	updater := newTermSizeUpdater(25*time.Millisecond, func(termSize waveobj.TermSize) {
		updateTermSize(shellProc, blockId, state, termSize)
		applied <- termSize
	})
	defer updater.Stop()

	first := waveobj.TermSize{Rows: 31, Cols: 101}
	last := waveobj.TermSize{Rows: 39, Cols: 109}
	updater.Submit(first)

	select {
	case got := <-applied:
		if got != first {
			t.Fatalf("first applied size = %+v, want %+v", got, first)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for the leading size")
	}

	updater.Submit(last)
	select {
	case got := <-applied:
		if got != last {
			t.Fatalf("trailing applied size = %+v, want final size %+v", got, last)
		}
		if calls := conn.setSizeCount(); calls < 1 || calls > 2 {
			t.Fatalf("burst issued %d SetSize calls, want 1-2", calls)
		}
		block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
		if err != nil {
			t.Fatalf("DBMustGet: %v", err)
		}
		if block.RuntimeOpts == nil || block.RuntimeOpts.TermSize != last {
			t.Fatalf("RuntimeOpts.TermSize = %+v, want final size %+v", block.RuntimeOpts, last)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for final size %+v (last SetSize = %+v)", last, conn.lastSetSize())
	}
}

func TestTerminatingShellPublishesExitMarker(t *testing.T) {
	prevAppend := appendTermBlockFile
	t.Cleanup(func() { appendTermBlockFile = prevAppend })

	tests := []struct {
		name           string
		controllerType string
		exitCode       int
		want           string
	}{
		{"shell", BlockController_Shell, 0, "\r\nprocess finished with exit code = 0\r\n\r\n"},
		{"cmd", BlockController_Cmd, 3, "\r\nprocess finished with exit code = 3\r\n\r\n"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			markers := make(chan string, 4)
			appendTermBlockFile = func(blockId string, blockFile string, data []byte) error {
				markers <- string(data)
				return nil
			}
			bc := MakeShellController("tab-id", "block-id", tt.controllerType, "local").(*ShellController)
			shellProc := &shellexec.ShellProc{
				Cmd:       &fakeShellConn{exitCode: tt.exitCode},
				CloseOnce: &sync.Once{},
				DoneCh:    make(chan any),
			}
			if err := bc.manageRunningShellProcess(shellProc, nil, nil); err != nil {
				t.Fatalf("manageRunningShellProcess: %v", err)
			}
			select {
			case got := <-markers:
				if got != tt.want {
					t.Fatalf("exit marker = %q, want %q", got, tt.want)
				}
			case <-time.After(2 * time.Second):
				t.Fatal("timed out waiting for exit marker")
			}
		})
	}
}
