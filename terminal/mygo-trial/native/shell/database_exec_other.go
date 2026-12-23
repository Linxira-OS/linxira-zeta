// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build !windows

package shell

import "os/exec"

func hideDatabaseWindow(cmd *exec.Cmd) {}
