//go:build !windows && !linux

// SPDX-License-Identifier: Apache-2.0

package sysmon

func isPlatformPermissionError(err error) bool {
	return false
}
