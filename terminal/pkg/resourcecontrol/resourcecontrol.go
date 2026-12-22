// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

// Package resourcecontrol owns the terminal's per-block CPU and memory caps.
//
// A local terminal may be launched inside a platform scope (a systemd user
// scope on Linux, a Job Object on Windows) so the shell and its descendants
// share one hard limit. Platforms without a hard-cap mechanism report
// ModeUnsupported instead of pretending a limit is enforced.
package resourcecontrol

import (
	"errors"
	"fmt"
	"math"
	"runtime"
	"strconv"
	"strings"
)

const (
	ModeSystemdScope = "systemd-scope"
	ModeWindowsJob   = "windows-job"
	ModeUnsupported  = "unsupported"
)

const (
	// MinMemoryMB is the smallest meaningful hard memory cap. Values between
	// 1 and 63 MB are rejected rather than rounded up silently.
	MinMemoryMB int64 = 64

	bytesPerMB int64 = 1024 * 1024
)

var (
	// ErrRestartRequired means the live terminal has no scope that can accept
	// the requested caps. The caller may persist the limits and restart the
	// terminal to apply them.
	ErrRestartRequired = errors.New("resource limits require restarting the terminal")

	// ErrUnsupported means the platform or connection has no hard-cap
	// mechanism. Callers must never report the requested values as enforced.
	ErrUnsupported = errors.New("hard resource limits are not supported")
)

// Limits is a block's requested hard cap. A zero value in either dimension
// means unlimited for that dimension.
type Limits struct {
	CPUCores float64 `json:"cpucores"`
	MemoryMB int64   `json:"memlimitmb"`
}

func (l Limits) IsUnlimited() bool {
	return l.CPUCores == 0 && l.MemoryMB == 0
}

// Status is the honest state of one terminal's resource scope.
type Status struct {
	Mode     string
	CPUCores float64
	MemoryMB int64
	Error    string
}

// PlatformSupportsHardLimits reports whether this build has a local hard-cap
// mechanism. Unsupported platforms still report read-only pid attribution.
func PlatformSupportsHardLimits() bool {
	return runtime.GOOS == "linux" || runtime.GOOS == "windows"
}

// ValidateLimits validates against the current machine's CPU count.
func ValidateLimits(limits Limits) error {
	return ValidateLimitsWithCPU(limits, runtime.NumCPU())
}

// ValidateLimitsWithCPU is ValidateLimits with an explicit CPU count so tests
// are stable across machines.
func ValidateLimitsWithCPU(limits Limits, numCPU int) error {
	if math.IsNaN(limits.CPUCores) || math.IsInf(limits.CPUCores, 0) {
		return fmt.Errorf("invalid CPU limit %v: must be a finite number", limits.CPUCores)
	}
	if limits.CPUCores < 0 {
		return fmt.Errorf("invalid CPU limit %v: must be >= 0", limits.CPUCores)
	}
	if numCPU < 1 {
		numCPU = 1
	}
	if limits.CPUCores > float64(numCPU) {
		return fmt.Errorf("invalid CPU limit %v: exceeds %d available CPUs", limits.CPUCores, numCPU)
	}
	if limits.MemoryMB < 0 {
		return fmt.Errorf("invalid memory limit %d MB: must be >= 0", limits.MemoryMB)
	}
	if limits.MemoryMB > 0 && limits.MemoryMB < MinMemoryMB {
		return fmt.Errorf("invalid memory limit %d MB: must be 0 (unlimited) or at least %d MB", limits.MemoryMB, MinMemoryMB)
	}
	if limits.MemoryMB > math.MaxInt64/bytesPerMB {
		return fmt.Errorf("invalid memory limit %d MB: too large", limits.MemoryMB)
	}
	return nil
}

// MemoryBytes converts a megabyte cap to bytes.
func MemoryBytes(memoryMB int64) int64 {
	return memoryMB * bytesPerMB
}

// FormatCPUQuota formats a core count as a systemd CPUQuota percentage.
// Rounding to two decimal places of a percent avoids float artifacts such as
// 140.00000000000003 for 1.4 cores.
func FormatCPUQuota(cores float64) string {
	percent := math.Round(cores*100*100) / 100
	return strconv.FormatFloat(percent, 'f', -1, 64) + "%"
}

// SafeUnitSuffix makes a block id safe for a systemd unit name.
func SafeUnitSuffix(blockID string) string {
	var b strings.Builder
	for _, r := range blockID {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	suffix := b.String()
	if suffix == "" {
		suffix = "block"
	}
	if len(suffix) > 128 {
		suffix = suffix[:128]
	}
	return suffix
}

// SystemdUnitName is the fixed, collision-resistant unit name for one block.
func SystemdUnitName(blockID string) string {
	return "zeta-terminal-" + SafeUnitSuffix(blockID)
}

// SystemdProperties returns the systemd resource properties for limits.
// A zero value omits that property so an unlimited dimension stays unlimited.
func SystemdProperties(limits Limits) []string {
	var props []string
	if limits.CPUCores > 0 {
		props = append(props, "CPUQuota="+FormatCPUQuota(limits.CPUCores))
	}
	if limits.MemoryMB > 0 {
		props = append(props, fmt.Sprintf("MemoryMax=%d", MemoryBytes(limits.MemoryMB)))
		props = append(props, "MemorySwapMax=0")
	}
	return props
}

// BuildSystemdRunArgs is the argv systemd-run receives, up to (but excluding)
// the wrapped command itself.
func BuildSystemdRunArgs(blockID string, limits Limits) []string {
	args := []string{
		"--user",
		"--scope",
		"--collect",
		"--quiet",
		"--unit=" + SystemdUnitName(blockID),
	}
	for _, prop := range SystemdProperties(limits) {
		args = append(args, "-p", prop)
	}
	return append(args, "--")
}

// BuildSystemctlSetPropertyArgs is the argv used to update a live scope.
// CPUQuota= (empty) and MemoryMax=infinity clear a previous cap.
func BuildSystemctlSetPropertyArgs(blockID string, limits Limits) []string {
	args := []string{"--user", "--runtime", "set-property", SystemdUnitName(blockID)}
	if limits.CPUCores > 0 {
		args = append(args, "CPUQuota="+FormatCPUQuota(limits.CPUCores))
	} else {
		args = append(args, "CPUQuota=")
	}
	if limits.MemoryMB > 0 {
		args = append(args, fmt.Sprintf("MemoryMax=%d", MemoryBytes(limits.MemoryMB)), "MemorySwapMax=0")
	} else {
		args = append(args, "MemoryMax=infinity", "MemorySwapMax=infinity")
	}
	return args
}

// IsUnitNotFoundOutput reports whether systemctl failed because the transient
// scope no longer exists. Older systemd versions use different wording.
func IsUnitNotFoundOutput(output string) bool {
	out := strings.ToLower(output)
	for _, needle := range []string{
		"not found",
		"no such unit",
		"could not be found",
		"does not exist",
		"not loaded",
	} {
		if strings.Contains(out, needle) {
			return true
		}
	}
	return false
}

// UnsupportedStatus is the explicit, non-zero reporting for a platform or
// connection that cannot enforce a cap.
func UnsupportedStatus(reason string) Status {
	return Status{Mode: ModeUnsupported, Error: reason}
}

// UnsupportedError wraps ErrUnsupported with a human-readable reason.
func UnsupportedError(reason string) error {
	if reason == "" {
		return ErrUnsupported
	}
	return fmt.Errorf("%w: %s", ErrUnsupported, reason)
}

// ScopeState is the platform-neutral bookkeeping shared by the Linux and
// Windows scope handles. It is intentionally free of OS calls so restart
// decisions are unit-testable everywhere.
type ScopeState struct {
	BlockID   string
	Unit      string
	Mode      string
	Requested Limits
	Enforced  Limits
	Error     string
	Active    bool
	Released  bool
}

func (s *ScopeState) Status() Status {
	return Status{
		Mode:     s.Mode,
		CPUCores: s.Enforced.CPUCores,
		MemoryMB: s.Enforced.MemoryMB,
		Error:    s.Error,
	}
}

// RequireActive returns ErrRestartRequired when no live scope can accept an
// update. Both platform handles use this before touching the OS.
func (s *ScopeState) RequireActive() error {
	if !s.Active || s.Released {
		return fmt.Errorf("no live resource scope: %w", ErrRestartRequired)
	}
	return nil
}

// WindowsJobCPURate converts a core cap to the Job Object CPU rate units
// (1/100 of a percent of total machine capacity). The hard-cap API expresses
// the rate relative to all CPUs, so a 2-core cap on an 8-CPU machine is 25%.
func WindowsJobCPURate(cores float64, numCPU int) uint32 {
	if cores <= 0 {
		return 0
	}
	if numCPU < 1 {
		numCPU = 1
	}
	rate := math.Round(cores / float64(numCPU) * 10000)
	if rate < 1 {
		rate = 1
	}
	if rate > 10000 {
		rate = 10000
	}
	return uint32(rate)
}

// WindowsJobMemoryBytes converts a megabyte cap to the bytes used by the
// Job Object memory limits.
func WindowsJobMemoryBytes(memoryMB int64) uintptr {
	return uintptr(MemoryBytes(memoryMB))
}
