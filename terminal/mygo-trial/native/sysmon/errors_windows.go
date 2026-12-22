//go:build windows

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"errors"

	"golang.org/x/sys/windows"
)

func isPlatformPermissionError(err error) bool {
	return errors.Is(err, windows.ERROR_ACCESS_DENIED) ||
		errors.Is(err, windows.ERROR_PRIVILEGE_NOT_HELD)
}
