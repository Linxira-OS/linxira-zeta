// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build !linux && !windows

package resourcecontrol

import (
	"fmt"
	"os/exec"
	"runtime"
	"sync"
)

// Handle is the explicit unsupported state for local terminals on platforms
// without a hard-cap mechanism. The shell still starts and its pid may be
// used for read-only attribution, but no cap is ever reported as enforced.
type Handle struct {
	mu    sync.Mutex
	state ScopeState
	pid   int
}

func unsupportedReason() string {
	return fmt.Sprintf("%s on %s", ErrUnsupported, runtime.GOOS)
}

func PrepareLocal(blockID string, limits Limits) (*Handle, error) {
	h := &Handle{state: ScopeState{
		BlockID:   blockID,
		Mode:      ModeUnsupported,
		Requested: limits,
		Error:     unsupportedReason(),
	}}
	return h, nil
}

func (h *Handle) WrapCommand(cmd *exec.Cmd) error {
	return nil
}

func (h *Handle) AfterStart(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid shell pid %d", pid)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.pid = pid
	return nil
}

func (h *Handle) Update(limits Limits) error {
	if err := ValidateLimits(limits); err != nil {
		return err
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if !limits.IsUnlimited() {
		return fmt.Errorf("%w on %s", ErrUnsupported, runtime.GOOS)
	}
	h.state.Requested = limits
	h.state.Enforced = Limits{}
	h.state.Error = unsupportedReason()
	return nil
}

func (h *Handle) Release() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.state.Released = true
	h.state.Active = false
	h.state.Enforced = Limits{}
}

func (h *Handle) Status() Status {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.state.Status()
}
