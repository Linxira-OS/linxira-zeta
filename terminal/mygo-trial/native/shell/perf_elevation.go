// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"runtime"
	"strconv"
	"strings"
)

// elevationCommand is the exact command shown to the user before requesting
// OS elevation to end a process. It is built by a pure helper so tests cover
// Windows and Linux command lines without opening a UAC/polkit prompt.
type elevationCommand struct {
	File string
	Args []string
}

// ArgString returns the arguments joined for ShellExecuteW parameters.
func (c elevationCommand) ArgString() string {
	return strings.Join(c.Args, " ")
}

// Display returns the human-readable exact command line.
func (c elevationCommand) Display() string {
	if len(c.Args) == 0 {
		return c.File
	}
	return c.File + " " + strings.Join(c.Args, " ")
}

// Valid reports whether the command has a program and arguments.
func (c elevationCommand) Valid() bool {
	return strings.TrimSpace(c.File) != "" && len(c.Args) > 0
}

// buildElevationCommand builds the per-platform elevated kill command.
// Windows asks UAC to run taskkill.exe for just this PID; Linux prefers
// pkexec when available and otherwise uses the interactive sudo path.
func buildElevationCommand(goos string, pid int, pkexecAvailable bool) (elevationCommand, error) {
	if pid <= 0 {
		return elevationCommand{}, fmt.Errorf("invalid process id %d", pid)
	}
	id := strconv.Itoa(pid)
	switch goos {
	case "windows":
		return elevationCommand{
			File: "taskkill.exe",
			Args: []string{"/PID", id, "/F"},
		}, nil
	case "linux":
		if pkexecAvailable {
			return elevationCommand{
				File: "pkexec",
				Args: []string{"kill", "-KILL", id},
			}, nil
		}
		return elevationCommand{
			File: "sudo",
			Args: []string{"kill", "-KILL", id},
		}, nil
	default:
		return elevationCommand{}, fmt.Errorf("elevation is not supported on %s", goos)
	}
}

// elevationCommandFor builds the command for the running platform, probing
// for pkexec on Linux.
func elevationCommandFor(pid int) (elevationCommand, error) {
	return buildElevationCommand(runtime.GOOS, pid, pkexecAvailable())
}
