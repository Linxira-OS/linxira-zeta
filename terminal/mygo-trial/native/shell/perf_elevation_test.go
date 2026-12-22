// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"strings"
	"testing"
)

func TestBuildElevationCommandPlatforms(t *testing.T) {
	cases := []struct {
		name   string
		goos   string
		pid    int
		pkexec bool
		file   string
		args   string
		disp   string
	}{
		{"windows", "windows", 1234, false, "taskkill.exe", "/PID 1234 /F", "taskkill.exe /PID 1234 /F"},
		{"linux pkexec", "linux", 4321, true, "pkexec", "kill -KILL 4321", "pkexec kill -KILL 4321"},
		{"linux sudo", "linux", 4321, false, "sudo", "kill -KILL 4321", "sudo kill -KILL 4321"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cmd, err := buildElevationCommand(tc.goos, tc.pid, tc.pkexec)
			if err != nil {
				t.Fatalf("buildElevationCommand: %v", err)
			}
			if !cmd.Valid() {
				t.Fatalf("command invalid: %+v", cmd)
			}
			if cmd.File != tc.file || cmd.ArgString() != tc.args || cmd.Display() != tc.disp {
				t.Fatalf("command = %+v display %q argString %q", cmd, cmd.Display(), cmd.ArgString())
			}
		})
	}
}

func TestBuildElevationCommandRejectsInvalidInput(t *testing.T) {
	for _, pid := range []int{0, -1} {
		if cmd, err := buildElevationCommand("windows", pid, false); err == nil {
			t.Errorf("pid %d accepted: %+v", pid, cmd)
		}
		if cmd, err := buildElevationCommand("linux", pid, true); err == nil {
			t.Errorf("linux pid %d accepted: %+v", pid, cmd)
		}
	}
	if cmd, err := buildElevationCommand("darwin", 12, false); err == nil || !strings.Contains(err.Error(), "not supported") {
		t.Errorf("darwin = %+v, err %v; want unsupported error", cmd, err)
	}
	if (elevationCommand{}).Valid() {
		t.Fatal("empty elevation command reported valid")
	}
}
