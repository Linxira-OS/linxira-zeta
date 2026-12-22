// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

//go:build linux

package resourcecontrol

import (
	"errors"
	"os/exec"
	"reflect"
	"testing"
)

func TestLinuxWrapCommandBuildsSystemdRunArgv(t *testing.T) {
	h := &Handle{
		systemdRun: "/usr/bin/systemd-run",
		state: ScopeState{
			BlockID:   "block1",
			Unit:      SystemdUnitName("block1"),
			Mode:      ModeSystemdScope,
			Requested: Limits{CPUCores: 1.5, MemoryMB: 128},
			Active:    true,
		},
	}
	cmd := exec.Command("/bin/bash", "-i")
	if err := h.WrapCommand(cmd); err != nil {
		t.Fatalf("WrapCommand() = %v", err)
	}
	want := []string{"/usr/bin/systemd-run"}
	want = append(want, BuildSystemdRunArgs("block1", Limits{CPUCores: 1.5, MemoryMB: 128})...)
	want = append(want, "/bin/bash", "-i")
	if cmd.Path != "/usr/bin/systemd-run" {
		t.Fatalf("cmd.Path = %q", cmd.Path)
	}
	if !reflect.DeepEqual(cmd.Args, want) {
		t.Fatalf("cmd.Args = %#v, want %#v", cmd.Args, want)
	}
}

func TestLinuxPrepareRejectsInvalidLimits(t *testing.T) {
	if _, err := PrepareLocal("block1", Limits{MemoryMB: 1}); err == nil {
		t.Fatalf("PrepareLocal must reject a sub-64 MB memory limit")
	}
}

func TestLinuxUnlimitedKeepsLaunchPath(t *testing.T) {
	h, err := PrepareLocal("block1", Limits{})
	if err != nil {
		t.Fatalf("PrepareLocal() = %v", err)
	}
	cmd := exec.Command("/bin/bash", "-i")
	if err := h.WrapCommand(cmd); err != nil {
		t.Fatalf("WrapCommand() = %v", err)
	}
	if cmd.Path != "/bin/bash" {
		t.Fatalf("cmd.Path = %q, want unchanged", cmd.Path)
	}
	if !reflect.DeepEqual(cmd.Args, []string{"/bin/bash", "-i"}) {
		t.Fatalf("cmd.Args = %#v, want unchanged", cmd.Args)
	}
	if err := h.AfterStart(123); err != nil {
		t.Fatalf("AfterStart() = %v", err)
	}
	if status := h.Status(); status.Mode != "" || status.CPUCores != 0 || status.MemoryMB != 0 {
		t.Fatalf("unlimited status = %#v", status)
	}
}

func TestLinuxUpdateWithoutScopeRequiresRestart(t *testing.T) {
	h := &Handle{}
	if err := h.Update(Limits{CPUCores: 1}); !errors.Is(err, ErrRestartRequired) {
		t.Fatalf("Update() = %v, want ErrRestartRequired", err)
	}
	if err := h.Update(Limits{}); err != nil {
		t.Fatalf("clearing unlimited limits must succeed: %v", err)
	}
}
