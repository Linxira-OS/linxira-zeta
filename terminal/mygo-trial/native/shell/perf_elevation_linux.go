//go:build linux

// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"fmt"
	"os"
	"os/exec"
)

func pkexecAvailable() bool {
	_, err := exec.LookPath("pkexec")
	return err == nil
}

// runElevatedKill runs the exact elevated kill command. pkexec uses the
// desktop polkit agent; sudo falls back to the interactive terminal path.
// The app is never restarted or kept elevated, and no credentials are
// stored.
func runElevatedKill(cmd elevationCommand) error {
	if !cmd.Valid() {
		return fmt.Errorf("invalid elevation command")
	}
	c := exec.Command(cmd.File, cmd.Args...)
	c.Stdin = os.Stdin
	c.Stdout = os.Stdout
	c.Stderr = os.Stderr
	if err := c.Run(); err != nil {
		return fmt.Errorf("%s: %w", cmd.Display(), err)
	}
	return nil
}
