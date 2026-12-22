// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build windows

package resourcecontrol

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

func TestMakeJobLimitInfo(t *testing.T) {
	limits := Limits{CPUCores: 2, MemoryMB: 128}
	ext := makeJobExtendedLimitInfo(limits)
	wantFlags := uint32(windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE |
		windows.JOB_OBJECT_LIMIT_PROCESS_MEMORY |
		windows.JOB_OBJECT_LIMIT_JOB_MEMORY)
	if ext.BasicLimitInformation.LimitFlags != wantFlags {
		t.Fatalf("LimitFlags = %#x, want %#x", ext.BasicLimitInformation.LimitFlags, wantFlags)
	}
	wantBytes := uintptr(128 * 1024 * 1024)
	if ext.ProcessMemoryLimit != wantBytes || ext.JobMemoryLimit != wantBytes {
		t.Fatalf("memory limits = %d/%d, want %d", ext.ProcessMemoryLimit, ext.JobMemoryLimit, wantBytes)
	}
	cpu := makeJobCPURateInfo(limits, 8)
	if cpu.ControlFlags != jobObjectCPURateControlEnable|jobObjectCPURateControlHardCap {
		t.Fatalf("CPU ControlFlags = %#x", cpu.ControlFlags)
	}
	if cpu.CpuRate != 2500 {
		t.Fatalf("CPU rate = %d, want 2500", cpu.CpuRate)
	}

	memOnly := makeJobExtendedLimitInfo(Limits{MemoryMB: 64})
	if memOnly.BasicLimitInformation.LimitFlags != uint32(windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE|
		windows.JOB_OBJECT_LIMIT_PROCESS_MEMORY|windows.JOB_OBJECT_LIMIT_JOB_MEMORY) {
		t.Fatalf("memory-only flags = %#x", memOnly.BasicLimitInformation.LimitFlags)
	}

	cpuOnly := makeJobExtendedLimitInfo(Limits{CPUCores: 1})
	if cpuOnly.BasicLimitInformation.LimitFlags != uint32(windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) {
		t.Fatalf("cpu-only flags = %#x", cpuOnly.BasicLimitInformation.LimitFlags)
	}
	if cpuOnly.ProcessMemoryLimit != 0 || cpuOnly.JobMemoryLimit != 0 {
		t.Fatalf("cpu-only memory limits must stay zero: %#v", cpuOnly)
	}
	if unlimited := makeJobCPURateInfo(Limits{}, 8); unlimited.ControlFlags != 0 || unlimited.CpuRate != 0 {
		t.Fatalf("unlimited CPU info = %#v", unlimited)
	}
}

func TestPrepareLocalRejectsInvalidLimitsBeforeJobCreation(t *testing.T) {
	origCreate := createJobObject
	created := false
	createJobObject = func(attr *windows.SecurityAttributes, name *uint16) (windows.Handle, error) {
		created = true
		return 0, fmt.Errorf("unexpected CreateJobObject")
	}
	t.Cleanup(func() { createJobObject = origCreate })

	if _, err := PrepareLocal("b", Limits{MemoryMB: 10}); err == nil {
		t.Fatalf("PrepareLocal must reject 10 MB")
	}
	if created {
		t.Fatalf("CreateJobObject must not run for invalid limits")
	}
}

func TestPrepareLocalJobCreationFailure(t *testing.T) {
	origCreate := createJobObject
	createJobObject = func(attr *windows.SecurityAttributes, name *uint16) (windows.Handle, error) {
		return 0, windows.ERROR_ACCESS_DENIED
	}
	t.Cleanup(func() { createJobObject = origCreate })

	_, err := PrepareLocal("b", Limits{CPUCores: 1, MemoryMB: 64})
	if err == nil || !strings.Contains(err.Error(), "cannot create Windows Job Object") {
		t.Fatalf("PrepareLocal() = %v, want create failure", err)
	}
}

func TestPrepareLocalRealJob(t *testing.T) {
	h, err := PrepareLocal("test-block", Limits{CPUCores: 1, MemoryMB: 64})
	if err != nil {
		t.Fatalf("PrepareLocal() error = %v", err)
	}
	defer h.Release()
	status := h.Status()
	if status.Mode != ModeWindowsJob {
		t.Fatalf("Mode = %q, want %q", status.Mode, ModeWindowsJob)
	}
	if status.CPUCores != 0 || status.MemoryMB != 0 {
		t.Fatalf("caps must not be reported before the shell is assigned: %#v", status)
	}
}

func TestAfterStartRejectsBadPid(t *testing.T) {
	h := &Handle{}
	if err := h.AfterStart(0); err == nil {
		t.Fatalf("AfterStart(0) must fail")
	}
}

func TestAfterStartAssignmentFailureClosesJob(t *testing.T) {
	origOpen := openProcess
	origAssign := assignProcessToJobObject
	origClose := closeHandle
	var closed []windows.Handle
	openProcess = func(access uint32, inherit bool, pid uint32) (windows.Handle, error) {
		return windows.Handle(99), nil
	}
	assignProcessToJobObject = func(job windows.Handle, process windows.Handle) error {
		return windows.ERROR_ACCESS_DENIED
	}
	closeHandle = func(h windows.Handle) error {
		closed = append(closed, h)
		return nil
	}
	t.Cleanup(func() {
		openProcess = origOpen
		assignProcessToJobObject = origAssign
		closeHandle = origClose
	})

	h := &Handle{
		state:  ScopeState{Mode: ModeWindowsJob, Active: true, Requested: Limits{CPUCores: 1}},
		job:    windows.Handle(42),
		numCPU: 8,
	}
	err := h.AfterStart(1234)
	if err == nil || !strings.Contains(err.Error(), "cannot assign shell to Job Object") {
		t.Fatalf("AfterStart() = %v, want assignment error", err)
	}
	if !containsHandle(closed, windows.Handle(42)) {
		t.Fatalf("job handle must be closed after assignment failure, closed = %v", closed)
	}
	status := h.Status()
	if status.Mode != ModeWindowsJob || status.CPUCores != 0 || status.Error == "" {
		t.Fatalf("status after failed assignment = %#v", status)
	}
	if err := h.Update(Limits{CPUCores: 1}); !errors.Is(err, ErrRestartRequired) {
		t.Fatalf("Update after failed assignment = %v, want ErrRestartRequired", err)
	}
}

func TestUpdateWithoutJobRequiresRestart(t *testing.T) {
	h := &Handle{numCPU: 8}
	if err := h.Update(Limits{CPUCores: 1, MemoryMB: 64}); !errors.Is(err, ErrRestartRequired) {
		t.Fatalf("Update() = %v, want ErrRestartRequired", err)
	}
	if err := h.Update(Limits{}); err != nil {
		t.Fatalf("clearing unlimited limits must succeed: %v", err)
	}
}

func TestApplyJobLimitsReportsConfigurationErrors(t *testing.T) {
	origSet := setInformationJobObject
	calls := 0
	setInformationJobObject = func(job windows.Handle, class uint32, info uintptr, size uint32) (int, error) {
		calls++
		if calls == 1 {
			return 0, windows.ERROR_INVALID_PARAMETER
		}
		return 1, nil
	}
	t.Cleanup(func() { setInformationJobObject = origSet })

	err := applyJobLimits(windows.Handle(1), Limits{CPUCores: 1, MemoryMB: 64}, 8)
	if err == nil || !strings.Contains(err.Error(), "CPU rate control") {
		t.Fatalf("applyJobLimits() = %v, want CPU rate control error", err)
	}
}

func containsHandle(handles []windows.Handle, want windows.Handle) bool {
	for _, h := range handles {
		if h == want {
			return true
		}
	}
	return false
}

func TestUpdateJobLimitsSuccess(t *testing.T) {
	origSet := setInformationJobObject
	calls := 0
	setInformationJobObject = func(job windows.Handle, class uint32, info uintptr, size uint32) (int, error) {
		calls++
		return 1, nil
	}
	t.Cleanup(func() { setInformationJobObject = origSet })

	h := &Handle{
		state: ScopeState{
			Mode:      ModeWindowsJob,
			Active:    true,
			Requested: Limits{CPUCores: 1, MemoryMB: 64},
			Enforced:  Limits{CPUCores: 1, MemoryMB: 64},
		},
		job:    windows.Handle(42),
		numCPU: 8,
	}
	if err := h.Update(Limits{CPUCores: 2, MemoryMB: 128}); err != nil {
		t.Fatalf("Update() = %v", err)
	}
	if calls != 2 {
		t.Fatalf("SetInformationJobObject calls = %d, want 2", calls)
	}
	status := h.Status()
	if status.CPUCores != 2 || status.MemoryMB != 128 || status.Error != "" {
		t.Fatalf("status = %#v", status)
	}
	if err := h.Update(Limits{}); err != nil {
		t.Fatalf("clearing limits = %v", err)
	}
	if status := h.Status(); status.CPUCores != 0 || status.MemoryMB != 0 {
		t.Fatalf("cleared status = %#v", status)
	}
}
