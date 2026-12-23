// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package resourcecontrol

import (
	"errors"
	"math"
	"reflect"
	"strings"
	"testing"
)

func TestValidateLimits(t *testing.T) {
	cases := []struct {
		name    string
		limits  Limits
		numCPU  int
		wantErr string
	}{
		{name: "unlimited", limits: Limits{}, numCPU: 8},
		{name: "cpu only", limits: Limits{CPUCores: 2}, numCPU: 8},
		{name: "fractional cpu", limits: Limits{CPUCores: 0.5}, numCPU: 8},
		{name: "memory only", limits: Limits{MemoryMB: 64}, numCPU: 8},
		{name: "both", limits: Limits{CPUCores: 8, MemoryMB: 4096}, numCPU: 8},
		{name: "nan cpu", limits: Limits{CPUCores: math.NaN()}, numCPU: 8, wantErr: "finite"},
		{name: "inf cpu", limits: Limits{CPUCores: math.Inf(1)}, numCPU: 8, wantErr: "finite"},
		{name: "negative cpu", limits: Limits{CPUCores: -1}, numCPU: 8, wantErr: ">= 0"},
		{name: "cpu above machine", limits: Limits{CPUCores: 8.5}, numCPU: 8, wantErr: "exceeds 8"},
		{name: "negative memory", limits: Limits{MemoryMB: -1}, numCPU: 8, wantErr: ">= 0"},
		{name: "memory below minimum", limits: Limits{MemoryMB: 63}, numCPU: 8, wantErr: "at least 64"},
		{name: "memory one", limits: Limits{MemoryMB: 1}, numCPU: 8, wantErr: "at least 64"},
		{name: "memory too large", limits: Limits{MemoryMB: math.MaxInt64}, numCPU: 8, wantErr: "too large"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateLimitsWithCPU(tc.limits, tc.numCPU)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("ValidateLimitsWithCPU() = %v, want nil", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("ValidateLimitsWithCPU() = %v, want error containing %q", err, tc.wantErr)
			}
		})
	}
}

func TestSystemdUnitName(t *testing.T) {
	cases := map[string]string{
		"abc123":       "zeta-terminal-abc123",
		"abc/def ghi":  "zeta-terminal-abc-def-ghi",
		"":             "zeta-terminal-block",
		"..":           "zeta-terminal-..",
		"a:b\tc\n":     "zeta-terminal-a-b-c-",
		"block.42_x-Y": "zeta-terminal-block.42_x-Y",
	}
	for input, want := range cases {
		if got := SystemdUnitName(input); got != want {
			t.Errorf("SystemdUnitName(%q) = %q, want %q", input, got, want)
		}
	}
	long := strings.Repeat("a", 200)
	got := SystemdUnitName(long)
	if len(got) != len("zeta-terminal-")+128 {
		t.Fatalf("long unit name length = %d, want %d", len(got), len("zeta-terminal-")+128)
	}
}

func TestBuildSystemdRunArgs(t *testing.T) {
	t.Run("both limits", func(t *testing.T) {
		got := BuildSystemdRunArgs("block1", Limits{CPUCores: 1.5, MemoryMB: 512})
		want := []string{
			"--user", "--scope", "--collect", "--quiet", "--unit=zeta-terminal-block1",
			"-p", "CPUQuota=150%",
			"-p", "MemoryMax=536870912",
			"-p", "MemorySwapMax=0",
			"--",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("BuildSystemdRunArgs() = %#v, want %#v", got, want)
		}
	})
	t.Run("cpu only", func(t *testing.T) {
		got := BuildSystemdRunArgs("b", Limits{CPUCores: 0.5})
		want := []string{
			"--user", "--scope", "--collect", "--quiet", "--unit=zeta-terminal-b",
			"-p", "CPUQuota=50%",
			"--",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("BuildSystemdRunArgs() = %#v, want %#v", got, want)
		}
	})
	t.Run("memory only", func(t *testing.T) {
		got := BuildSystemdRunArgs("b", Limits{MemoryMB: 64})
		want := []string{
			"--user", "--scope", "--collect", "--quiet", "--unit=zeta-terminal-b",
			"-p", "MemoryMax=67108864",
			"-p", "MemorySwapMax=0",
			"--",
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("BuildSystemdRunArgs() = %#v, want %#v", got, want)
		}
	})
}

func TestFormatCPUQuota(t *testing.T) {
	cases := map[float64]string{
		0.5:   "50%",
		1.4:   "140%",
		2:     "200%",
		0.333: "33.3%",
		0.005: "0.5%",
		8:     "800%",
	}
	for cores, want := range cases {
		if got := FormatCPUQuota(cores); got != want {
			t.Errorf("FormatCPUQuota(%v) = %q, want %q", cores, got, want)
		}
	}
}

func TestBuildSystemctlSetPropertyArgs(t *testing.T) {
	cases := []struct {
		name   string
		limits Limits
		want   []string
	}{
		{
			name:   "apply both",
			limits: Limits{CPUCores: 2, MemoryMB: 128},
			want: []string{
				"--user", "--runtime", "set-property", "zeta-terminal-b",
				"CPUQuota=200%", "MemoryMax=134217728", "MemorySwapMax=0",
			},
		},
		{
			name:   "clear everything",
			limits: Limits{},
			want: []string{
				"--user", "--runtime", "set-property", "zeta-terminal-b",
				"CPUQuota=", "MemoryMax=infinity", "MemorySwapMax=infinity",
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := BuildSystemctlSetPropertyArgs("b", tc.limits)
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("BuildSystemctlSetPropertyArgs() = %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestIsUnitNotFoundOutput(t *testing.T) {
	for _, output := range []string{
		"Unit zeta-terminal-b.scope could not be found.",
		"Failed to set properties: Unit not found.",
		"Unit does not exist",
		"No such unit",
	} {
		if !IsUnitNotFoundOutput(output) {
			t.Errorf("IsUnitNotFoundOutput(%q) = false, want true", output)
		}
	}
	if IsUnitNotFoundOutput("Failed to connect to bus: Permission denied") {
		t.Fatalf("permission error must not be treated as a missing unit")
	}
}

func TestScopeStateRequireActive(t *testing.T) {
	state := &ScopeState{Mode: ModeWindowsJob}
	if err := state.RequireActive(); !errors.Is(err, ErrRestartRequired) {
		t.Fatalf("inactive RequireActive() = %v, want ErrRestartRequired", err)
	}
	if !strings.Contains(ErrRestartRequired.Error(), "resource limits require restarting the terminal") {
		t.Fatalf("ErrRestartRequired text changed: %q", ErrRestartRequired.Error())
	}
	state.Active = true
	state.Enforced = Limits{CPUCores: 1.5, MemoryMB: 64}
	if err := state.RequireActive(); err != nil {
		t.Fatalf("active RequireActive() = %v, want nil", err)
	}
	status := state.Status()
	if status.Mode != ModeWindowsJob || status.CPUCores != 1.5 || status.MemoryMB != 64 {
		t.Fatalf("Status() = %#v", status)
	}
	state.Released = true
	if err := state.RequireActive(); !errors.Is(err, ErrRestartRequired) {
		t.Fatalf("released RequireActive() = %v, want ErrRestartRequired", err)
	}
}

func TestUnsupportedStatusIsExplicit(t *testing.T) {
	status := UnsupportedStatus("hard resource limits are not supported for SSH connections")
	if status.Mode != ModeUnsupported {
		t.Fatalf("Mode = %q, want %q", status.Mode, ModeUnsupported)
	}
	if status.CPUCores != 0 || status.MemoryMB != 0 {
		t.Fatalf("unsupported status must not claim caps: %#v", status)
	}
	if status.Error == "" {
		t.Fatalf("unsupported status must include a reason")
	}
	if !errors.Is(UnsupportedError("test reason"), ErrUnsupported) {
		t.Fatalf("UnsupportedError must wrap ErrUnsupported")
	}
}

func TestWindowsJobCPURate(t *testing.T) {
	cases := []struct {
		cores  float64
		numCPU int
		want   uint32
	}{
		{2, 8, 2500},
		{4, 8, 5000},
		{8, 8, 10000},
		{0, 8, 0},
		{0.0001, 8, 1},
		{2, 0, 10000},
	}
	for _, tc := range cases {
		if got := WindowsJobCPURate(tc.cores, tc.numCPU); got != tc.want {
			t.Errorf("WindowsJobCPURate(%v, %d) = %d, want %d", tc.cores, tc.numCPU, got, tc.want)
		}
	}
	if got := WindowsJobMemoryBytes(64); got != 64*1024*1024 {
		t.Fatalf("WindowsJobMemoryBytes(64) = %d", got)
	}
}

func TestProcessStartTimeRejectsBadPid(t *testing.T) {
	if got := ProcessStartTimeMillis(0); got != 0 {
		t.Fatalf("ProcessStartTimeMillis(0) = %d, want 0", got)
	}
	if got := ProcessStartTimeMillis(-1); got != 0 {
		t.Fatalf("ProcessStartTimeMillis(-1) = %d, want 0", got)
	}
}
