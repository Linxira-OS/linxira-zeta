// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build windows

package resourcecontrol

import (
	"time"

	"golang.org/x/sys/windows"
)

// ProcessStartTimeMillis returns the process start time in Unix milliseconds,
// or 0 when it is unavailable.
func ProcessStartTimeMillis(pid int) int64 {
	if pid <= 0 {
		return 0
	}
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return 0
	}
	defer windows.CloseHandle(handle)
	var creation, exit, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(handle, &creation, &exit, &kernel, &user); err != nil {
		return 0
	}
	return creation.Nanoseconds() / int64(time.Millisecond)
}
