// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build windows

package resourcecontrol

import (
	"fmt"
	"os/exec"
	"runtime"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	jobObjectCPURateControlEnable  = 0x00000001
	jobObjectCPURateControlHardCap = 0x00000004
)

// jobObjectCPURateControlInformation mirrors
// JOBOBJECT_CPU_RATE_CONTROL_INFORMATION. ControlFlags selects which union
// member applies; with hard-cap control the CpuRate field is used.
type jobObjectCPURateControlInformation struct {
	ControlFlags uint32
	CpuRate      uint32
}

// Package variables allow tests to exercise failure paths without a real job
// or process. Production always uses the Windows API.
var (
	createJobObject          = windows.CreateJobObject
	setInformationJobObject  = windows.SetInformationJobObject
	assignProcessToJobObject = windows.AssignProcessToJobObject
	openProcess              = windows.OpenProcess
	closeHandle              = windows.CloseHandle
)

// Handle is one Windows terminal's Job Object. When limits are unlimited the
// handle is inert, matching the Linux no-scope path.
type Handle struct {
	mu     sync.Mutex
	state  ScopeState
	job    windows.Handle
	numCPU int
	pid    int
}

func PrepareLocal(blockID string, limits Limits) (*Handle, error) {
	h := &Handle{
		state:  ScopeState{BlockID: blockID, Requested: limits},
		numCPU: runtime.NumCPU(),
	}
	if err := ValidateLimitsWithCPU(limits, h.numCPU); err != nil {
		return nil, err
	}
	if limits.IsUnlimited() {
		return h, nil
	}
	job, err := createJobObject(nil, nil)
	if err != nil {
		return nil, fmt.Errorf("cannot create Windows Job Object: %w", err)
	}
	h.job = job
	if err := applyJobLimits(job, limits, h.numCPU); err != nil {
		closeHandle(job)
		return nil, fmt.Errorf("cannot configure Windows Job Object: %w", err)
	}
	h.state.Mode = ModeWindowsJob
	h.state.Active = true
	return h, nil
}

func makeJobExtendedLimitInfo(limits Limits) windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if limits.MemoryMB > 0 {
		info.BasicLimitInformation.LimitFlags |= windows.JOB_OBJECT_LIMIT_PROCESS_MEMORY | windows.JOB_OBJECT_LIMIT_JOB_MEMORY
		bytes := WindowsJobMemoryBytes(limits.MemoryMB)
		info.ProcessMemoryLimit = bytes
		info.JobMemoryLimit = bytes
	}
	return info
}

func makeJobCPURateInfo(limits Limits, numCPU int) jobObjectCPURateControlInformation {
	var info jobObjectCPURateControlInformation
	if limits.CPUCores <= 0 {
		return info
	}
	info.ControlFlags = jobObjectCPURateControlEnable | jobObjectCPURateControlHardCap
	info.CpuRate = WindowsJobCPURate(limits.CPUCores, numCPU)
	return info
}

func setJobInfo(job windows.Handle, class uint32, ptr unsafe.Pointer, size uintptr) error {
	ret, err := setInformationJobObject(job, class, uintptr(ptr), uint32(size))
	if err != nil {
		return err
	}
	if ret == 0 {
		return fmt.Errorf("SetInformationJobObject returned 0")
	}
	return nil
}

func applyJobLimits(job windows.Handle, limits Limits, numCPU int) error {
	cpuInfo := makeJobCPURateInfo(limits, numCPU)
	if err := setJobInfo(job, windows.JobObjectCpuRateControlInformation, unsafe.Pointer(&cpuInfo), unsafe.Sizeof(cpuInfo)); err != nil {
		return fmt.Errorf("CPU rate control: %w", err)
	}
	extInfo := makeJobExtendedLimitInfo(limits)
	if err := setJobInfo(job, windows.JobObjectExtendedLimitInformation, unsafe.Pointer(&extInfo), unsafe.Sizeof(extInfo)); err != nil {
		return fmt.Errorf("memory limits: %w", err)
	}
	return nil
}

// WrapCommand is a no-op on Windows: the Job Object is assigned to the shell
// process itself after pty.StartWithSize returns its pid.
func (h *Handle) WrapCommand(cmd *exec.Cmd) error {
	return nil
}

// AfterStart assigns the started shell to the configured job. On failure the
// job is closed and the caller must terminate the shell; no cap is claimed.
func (h *Handle) AfterStart(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid shell pid %d", pid)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.state.Released {
		return fmt.Errorf("resource job has been released")
	}
	if !h.state.Active {
		h.pid = pid
		return nil
	}
	if h.job == 0 {
		h.state.Error = "resource job is not configured"
		return fmt.Errorf("%s", h.state.Error)
	}
	process, err := openProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		return h.failAssignmentLocked(fmt.Errorf("cannot open shell process: %w", err))
	}
	defer closeHandle(process)
	if err := assignProcessToJobObject(h.job, process); err != nil {
		return h.failAssignmentLocked(fmt.Errorf("cannot assign shell to Job Object: %w", err))
	}
	h.pid = pid
	h.state.Enforced = h.state.Requested
	h.state.Error = ""
	return nil
}

func (h *Handle) failAssignmentLocked(err error) error {
	if h.job != 0 {
		closeHandle(h.job)
		h.job = 0
	}
	h.state.Active = false
	h.state.Released = true
	h.state.Enforced = Limits{}
	h.state.Error = err.Error()
	return err
}

// Update applies new caps to the live job with SetInformationJobObject.
func (h *Handle) Update(limits Limits) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := ValidateLimitsWithCPU(limits, h.numCPU); err != nil {
		return err
	}
	if h.job == 0 || h.state.Released {
		if limits.IsUnlimited() {
			h.state.Requested = limits
			h.state.Enforced = Limits{}
			return nil
		}
		return fmt.Errorf("terminal has no live Job Object: %w", ErrRestartRequired)
	}
	previous := h.state.Enforced
	if err := applyJobLimits(h.job, limits, h.numCPU); err != nil {
		_ = applyJobLimits(h.job, previous, h.numCPU)
		return fmt.Errorf("cannot update Windows Job Object: %w", err)
	}
	h.state.Requested = limits
	h.state.Enforced = limits
	h.state.Error = ""
	return nil
}

// Release closes the job handle. Kill-on-job-close terminates any remaining
// constrained processes.
func (h *Handle) Release() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.state.Released {
		return
	}
	h.state.Released = true
	h.state.Active = false
	h.state.Enforced = Limits{}
	if h.job != 0 {
		closeHandle(h.job)
		h.job = 0
	}
}

func (h *Handle) Status() Status {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.state.Status()
}
