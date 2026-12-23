// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification: 2026-12-22; see terminal/ZETA-MODIFICATIONS.md.

package blockcontroller

import (
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/resourcecontrol"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func TestSwapTokenEnvMatchesWaveshellEnv(t *testing.T) {
	tokenEnv := makeSwapTokenEnv(shellutil.AgentRenderer())
	wshEnv := shellutil.WaveshellLocalEnvVars(shellutil.DefaultTermType)
	for key, want := range tokenEnv {
		if got, ok := wshEnv[key]; !ok || got != want {
			t.Errorf("swap token env %s=%q, WaveshellLocalEnvVars has %q (present=%v)", key, want, got, ok)
		}
	}
	if got, ok := tokenEnv["TERM"]; ok {
		t.Errorf("swap token must not set TERM, got %q", got)
	}
}

func TestCreateCmdStrAndOptsDirectArgv(t *testing.T) {
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Cmd:      "zetacode",
		waveobj.MetaKey_CmdShell: false,
		waveobj.MetaKey_CmdArgs:  []any{"--standalone", "a b"},
	}
	_, opts, err := createCmdStrAndOpts("test-block", meta, "local")
	if err != nil {
		t.Fatalf("createCmdStrAndOpts: %v", err)
	}
	want := []string{"zetacode", "--standalone", "a b"}
	if !reflect.DeepEqual(opts.Argv, want) {
		t.Fatalf("Argv = %#v, want %#v", opts.Argv, want)
	}
}

func TestCreateCmdStrAndOptsDirectArgvAllowsSpacedExecutable(t *testing.T) {
	cli := `C:\Users\ETPau\AppData\Local\Programs\Zeta Terminal\zetacode.exe`
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Cmd:      cli,
		waveobj.MetaKey_CmdShell: false,
		waveobj.MetaKey_CmdArgs:  []any{"remote", "attach", "prod"},
	}
	cmdStr, opts, err := createCmdStrAndOpts("test-block", meta, "local")
	if err != nil {
		t.Fatalf("createCmdStrAndOpts: %v", err)
	}
	want := []string{cli, "remote", "attach", "prod"}
	if !reflect.DeepEqual(opts.Argv, want) {
		t.Fatalf("Argv = %#v, want %#v", opts.Argv, want)
	}
	// The shell-quoted form is what the remote/WSL launch paths run; it must
	// keep the spaced executable path as one word.
	if !strings.HasPrefix(cmdStr, "'") || !strings.Contains(cmdStr, "remote attach prod") {
		t.Fatalf("cmdStr = %q", cmdStr)
	}
}

func TestCreateCmdStrAndOptsShellHasNoArgv(t *testing.T) {
	meta := waveobj.MetaMapType{
		waveobj.MetaKey_Cmd:      "echo hi",
		waveobj.MetaKey_CmdShell: true,
	}
	_, opts, err := createCmdStrAndOpts("test-block", meta, "local")
	if err != nil {
		t.Fatalf("createCmdStrAndOpts: %v", err)
	}
	if len(opts.Argv) != 0 {
		t.Fatalf("Argv = %#v, want empty for shell command", opts.Argv)
	}
}

func TestSwapTokenEnvRendererContract(t *testing.T) {
	cases := []struct {
		name          string
		renderer      string
		wantNative    string
		wantMarker    string
		wantTspEnable string
	}{
		{"agent:renderer unset", "", "0", shellutil.AgentRendererTui, "0"},
		{"agent:renderer tui", shellutil.AgentRendererTui, "0", shellutil.AgentRendererTui, "0"},
		{"agent:renderer tsp", shellutil.AgentRendererTsp, "1", shellutil.AgentRendererTsp, "1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := makeSwapTokenEnv(tc.renderer)
			if got := env["PI_TUI_NATIVE"]; got != tc.wantNative {
				t.Errorf("PI_TUI_NATIVE = %q, want %q", got, tc.wantNative)
			}
			if got := env["ZETA_AGENT_RENDERER"]; got != tc.wantMarker {
				t.Errorf("ZETA_AGENT_RENDERER = %q, want %q", got, tc.wantMarker)
			}
			if got := env["TSP_ENABLE"]; got != tc.wantTspEnable {
				t.Errorf("TSP_ENABLE = %q, want %q", got, tc.wantTspEnable)
			}
			if got := env["TERM_PROGRAM"]; got != "zetaterm" {
				t.Errorf("TERM_PROGRAM = %q, want zetaterm", got)
			}
		})
	}
}

func TestGetResourceLimitsFromMeta(t *testing.T) {
	t.Run("missing keys are unlimited", func(t *testing.T) {
		limits, err := getResourceLimitsFromMeta(waveobj.MetaMapType{})
		if err != nil {
			t.Fatalf("getResourceLimitsFromMeta() = %v", err)
		}
		if limits != (resourcecontrol.Limits{}) {
			t.Fatalf("limits = %#v, want zero", limits)
		}
	})
	t.Run("json numbers", func(t *testing.T) {
		meta := waveobj.MetaMapType{
			waveobj.MetaKey_TermCPULimit:   float64(1.5),
			waveobj.MetaKey_TermMemLimitMB: float64(128),
		}
		limits, err := getResourceLimitsFromMeta(meta)
		if err != nil {
			t.Fatalf("getResourceLimitsFromMeta() = %v", err)
		}
		want := resourcecontrol.Limits{CPUCores: 1.5, MemoryMB: 128}
		if limits != want {
			t.Fatalf("limits = %#v, want %#v", limits, want)
		}
	})
	t.Run("native ints", func(t *testing.T) {
		meta := waveobj.MetaMapType{
			waveobj.MetaKey_TermCPULimit:   int(2),
			waveobj.MetaKey_TermMemLimitMB: int64(64),
		}
		limits, err := getResourceLimitsFromMeta(meta)
		if err != nil {
			t.Fatalf("getResourceLimitsFromMeta() = %v", err)
		}
		if limits.CPUCores != 2 || limits.MemoryMB != 64 {
			t.Fatalf("limits = %#v", limits)
		}
	})
	t.Run("fractional memory rejected", func(t *testing.T) {
		_, err := getResourceLimitsFromMeta(waveobj.MetaMapType{
			waveobj.MetaKey_TermMemLimitMB: float64(64.5),
		})
		if err == nil {
			t.Fatalf("fractional MB must be rejected")
		}
	})
	t.Run("wrong type rejected", func(t *testing.T) {
		_, err := getResourceLimitsFromMeta(waveobj.MetaMapType{
			waveobj.MetaKey_TermCPULimit: "two",
		})
		if err == nil {
			t.Fatalf("string CPU limit must be rejected")
		}
	})
}

func TestShellControllerRuntimeStatusCarriesResourceFields(t *testing.T) {
	sc := &ShellController{
		Lock:              &sync.Mutex{},
		BlockId:           "block1",
		ConnName:          "local",
		ProcStatus:        Status_Running,
		ShellProcPid:      1234,
		ShellProcPidStart: 1700000000000,
		ResourceStatus: resourcecontrol.Status{
			Mode:     resourcecontrol.ModeWindowsJob,
			CPUCores: 2,
			MemoryMB: 256,
			Error:    "warning",
		},
	}
	status := sc.GetRuntimeStatus()
	if status.ShellProcPid != 1234 || status.ShellProcPidStart != 1700000000000 {
		t.Fatalf("pid fields = %d/%d", status.ShellProcPid, status.ShellProcPidStart)
	}
	if status.ResourceMode != resourcecontrol.ModeWindowsJob ||
		status.ResourceCPUCores != 2 ||
		status.ResourceMemoryMB != 256 ||
		status.ResourceError != "warning" {
		t.Fatalf("resource fields = %#v", status)
	}
}

func TestShellControllerSetResourceLimitsRequiresRunningScope(t *testing.T) {
	sc := &ShellController{Lock: &sync.Mutex{}, ProcStatus: Status_Init}
	err := sc.SetResourceLimits(resourcecontrol.Limits{CPUCores: 1})
	if !errors.Is(err, resourcecontrol.ErrRestartRequired) {
		t.Fatalf("SetResourceLimits() = %v, want ErrRestartRequired", err)
	}
}

func TestShellControllerSetResourceLimitsRejectsInvalid(t *testing.T) {
	sc := &ShellController{Lock: &sync.Mutex{}, ProcStatus: Status_Running}
	err := sc.SetResourceLimits(resourcecontrol.Limits{MemoryMB: 1})
	if err == nil || !reflect.DeepEqual(err.Error(), "invalid memory limit 1 MB: must be 0 (unlimited) or at least 64 MB") {
		t.Fatalf("SetResourceLimits() = %v, want validation error", err)
	}
}
