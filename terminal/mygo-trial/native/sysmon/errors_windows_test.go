//go:build windows

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"errors"
	"fmt"
	"testing"

	"golang.org/x/sys/windows"
)

func TestIsPermissionErrorRecognizesWindowsAccessDenied(t *testing.T) {
	if !IsPermissionError(windows.ERROR_ACCESS_DENIED) {
		t.Fatal("windows.ERROR_ACCESS_DENIED not classified as permission error")
	}
	if !IsPermissionError(fmt.Errorf("open process 4: %w", windows.ERROR_ACCESS_DENIED)) {
		t.Fatal("wrapped ERROR_ACCESS_DENIED not classified as permission error")
	}
	if !IsPermissionError(windows.ERROR_PRIVILEGE_NOT_HELD) {
		t.Fatal("ERROR_PRIVILEGE_NOT_HELD not classified as permission error")
	}
	if IsPermissionError(errors.New("not enough memory")) {
		t.Fatal("unrelated error classified as permission error")
	}
}
