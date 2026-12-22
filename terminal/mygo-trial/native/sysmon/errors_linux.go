//go:build linux

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"errors"
	"syscall"
)

func isPlatformPermissionError(err error) bool {
	return errors.Is(err, syscall.EPERM) || errors.Is(err, syscall.EACCES)
}
