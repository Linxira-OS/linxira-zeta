//go:build !windows && !linux

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"fmt"
	"time"
)

type stubSamplerState struct{}

func newSamplerState() samplerState {
	return samplerState{platform: &stubSamplerState{}}
}

func (st *samplerState) sample(now time.Time, elapsed float64) Snapshot {
	return Snapshot{ProcErr: "system metrics are not supported on this platform"}
}

func KillProcess(pid int) error {
	return fmt.Errorf("ending processes is not supported on this platform")
}
