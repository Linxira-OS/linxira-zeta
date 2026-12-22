// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build linux

package resourcecontrol

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"sync"
	"time"
)

const systemctlTimeout = 5 * time.Second

// Handle is one Linux terminal's systemd user scope. When limits are
// unlimited the handle is inert so unlimited terminals keep their normal
// launch path.
type Handle struct {
	mu         sync.Mutex
	state      ScopeState
	systemdRun string
}

// PrepareLocal checks that hard limits can actually be enforced. It fails
// closed: if systemd-run or the user manager is unavailable, the shell start
// must fail rather than silently run unlimited.
func PrepareLocal(blockID string, limits Limits) (*Handle, error) {
	h := &Handle{state: ScopeState{BlockID: blockID, Requested: limits}}
	if err := ValidateLimits(limits); err != nil {
		return nil, err
	}
	if limits.IsUnlimited() {
		return h, nil
	}
	if blockID == "" {
		return nil, fmt.Errorf("block id is required to enforce resource limits")
	}
	systemdRun, err := exec.LookPath("systemd-run")
	if err != nil {
		return nil, fmt.Errorf("cannot enforce resource limits: systemd-run not found: %w", err)
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return nil, fmt.Errorf("cannot enforce resource limits: systemctl not found: %w", err)
	}
	if err := checkUserSystemd(); err != nil {
		return nil, err
	}
	h.systemdRun = systemdRun
	h.state.Mode = ModeSystemdScope
	h.state.Unit = SystemdUnitName(blockID)
	h.state.Active = true
	return h, nil
}

func checkUserSystemd() error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "systemctl", "--user", "show-environment").CombinedOutput()
	if err != nil {
		detail := strings.TrimSpace(string(out))
		if detail == "" {
			detail = err.Error()
		}
		return fmt.Errorf("cannot enforce resource limits: user systemd is unavailable: %s", detail)
	}
	return nil
}

// WrapCommand rewrites the exec command to run under systemd-run --scope.
func (h *Handle) WrapCommand(cmd *exec.Cmd) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.state.Active {
		return nil
	}
	if err := h.state.RequireActive(); err != nil {
		return err
	}
	if h.systemdRun == "" {
		return fmt.Errorf("resource scope is not prepared")
	}
	argv := make([]string, 0, 1+len(BuildSystemdRunArgs(h.state.BlockID, h.state.Requested))+len(cmd.Args))
	argv = append(argv, h.systemdRun)
	argv = append(argv, BuildSystemdRunArgs(h.state.BlockID, h.state.Requested)...)
	argv = append(argv, cmd.Args...)
	cmd.Path = h.systemdRun
	cmd.Args = argv
	return nil
}

// AfterStart records the started shell. systemd-run --scope execs the command
// in the newly created scope, so the exec pid is the shell pid.
func (h *Handle) AfterStart(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid shell pid %d", pid)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.state.Active && !h.state.Released {
		h.state.Enforced = h.state.Requested
	}
	return nil
}

// Update applies a live change through systemctl. A terminal that never had a
// scope cannot acquire one without restarting.
func (h *Handle) Update(limits Limits) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ValidateLimits(limits); err != nil {
		return err
	}
	if limits.IsUnlimited() && !h.state.Active {
		h.state.Requested = limits
		return nil
	}
	if err := h.state.RequireActive(); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), systemctlTimeout)
	defer cancel()
	args := BuildSystemctlSetPropertyArgs(h.state.BlockID, limits)
	out, err := exec.CommandContext(ctx, "systemctl", args...).CombinedOutput()
	if err != nil {
		detail := strings.TrimSpace(string(out))
		if IsUnitNotFoundOutput(detail) {
			return fmt.Errorf("resource scope no longer exists: %w", ErrRestartRequired)
		}
		if detail == "" {
			detail = err.Error()
		}
		return fmt.Errorf("systemctl set-property failed: %s", detail)
	}
	h.state.Requested = limits
	h.state.Enforced = limits
	h.state.Error = ""
	return nil
}

// Release stops the transient scope. It is idempotent and best effort; the
// shell has already exited by the time the controller releases it.
func (h *Handle) Release() {
	h.mu.Lock()
	if h.state.Released {
		h.mu.Unlock()
		return
	}
	unit := h.state.Unit
	active := h.state.Active
	h.state.Released = true
	h.state.Active = false
	h.state.Enforced = Limits{}
	h.mu.Unlock()
	if !active || unit == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = exec.CommandContext(ctx, "systemctl", "--user", "stop", unit).Run()
}

func (h *Handle) Status() Status {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.state.Status()
}
