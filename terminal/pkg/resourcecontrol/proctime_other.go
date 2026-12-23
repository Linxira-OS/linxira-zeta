// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build !linux && !windows

package resourcecontrol

// ProcessStartTimeMillis is unavailable on this platform.
func ProcessStartTimeMillis(pid int) int64 {
	return 0
}
