// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build linux

package resourcecontrol

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// linuxUserHZ is the userspace clock tick rate used by /proc/<pid>/stat.
// USER_HZ is 100 on Linux regardless of the kernel's internal HZ.
const linuxUserHZ = 100

// ProcessStartTimeMillis returns the process start time in Unix milliseconds,
// or 0 when it is unavailable. This is best effort and used only to distinguish
// a reused pid from the original shell.
func ProcessStartTimeMillis(pid int) int64 {
	if pid <= 0 {
		return 0
	}
	statData, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
	if err != nil {
		return 0
	}
	stat := string(statData)
	// The comm field is parenthesized and may itself contain spaces or ")".
	closeParen := strings.LastIndex(stat, ")")
	if closeParen < 0 {
		return 0
	}
	fields := strings.Fields(stat[closeParen+1:])
	// fields[0] is field 3 (state), so field 22 (starttime) is fields[19].
	if len(fields) <= 19 {
		return 0
	}
	startTicks, err := strconv.ParseInt(fields[19], 10, 64)
	if err != nil {
		return 0
	}
	procStatData, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0
	}
	var bootTimeSec int64
	for _, line := range strings.Split(string(procStatData), "\n") {
		if strings.HasPrefix(line, "btime ") {
			value := strings.TrimSpace(strings.TrimPrefix(line, "btime "))
			bootTimeSec, err = strconv.ParseInt(value, 10, 64)
			if err != nil {
				return 0
			}
			break
		}
	}
	if bootTimeSec == 0 {
		return 0
	}
	return bootTimeSec*1000 + startTicks*1000/linuxUserHZ
}
