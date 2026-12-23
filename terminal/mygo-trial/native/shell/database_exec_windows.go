// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build windows

package shell

import (
	"os/exec"
	"syscall"
)

// hideDatabaseWindow keeps the short-lived sqlite3 console process invisible
// on Windows.
func hideDatabaseWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
