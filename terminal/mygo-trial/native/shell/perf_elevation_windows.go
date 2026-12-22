//go:build windows

// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	shell32DLL        = windows.NewLazySystemDLL("shell32.dll")
	procShellExecuteW = shell32DLL.NewProc("ShellExecuteW")
)

func pkexecAvailable() bool { return false }

// runElevatedKill asks UAC to run the exact taskkill command elevated via
// ShellExecuteW("runas"). The app itself stays unprivileged and no
// credentials or elevation state are persisted.
func runElevatedKill(cmd elevationCommand) error {
	if !cmd.Valid() {
		return fmt.Errorf("invalid elevation command")
	}
	verb, err := windows.UTF16PtrFromString("runas")
	if err != nil {
		return err
	}
	file, err := windows.UTF16PtrFromString(cmd.File)
	if err != nil {
		return err
	}
	params, err := windows.UTF16PtrFromString(cmd.ArgString())
	if err != nil {
		return err
	}
	const swHide = 0
	r1, _, callErr := procShellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(verb)),
		uintptr(unsafe.Pointer(file)),
		uintptr(unsafe.Pointer(params)),
		0,
		swHide,
	)
	if r1 <= 32 {
		if callErr != nil && callErr != windows.ERROR_SUCCESS {
			return fmt.Errorf("ShellExecuteW failed (code %d): %v", r1, callErr)
		}
		return fmt.Errorf("ShellExecuteW failed (code %d)", r1)
	}
	return nil
}
