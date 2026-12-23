//go:build !windows && !linux

// SPDX-License-Identifier: Apache-2.0

package shell

import "fmt"

func pkexecAvailable() bool { return false }

func runElevatedKill(cmd elevationCommand) error {
	return fmt.Errorf("elevation is not supported on this platform")
}
