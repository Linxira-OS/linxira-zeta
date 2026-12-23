// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"math"
	"os"
	"strings"
	"testing"
)

func TestClampPercentBoundsAndNaN(t *testing.T) {
	cases := []struct {
		in   float64
		want float64
	}{
		{50, 50},
		{-1, 0},
		{101, 100},
		{math.NaN(), 0},
		{math.Inf(1), 0},
		{math.Inf(-1), 0},
	}
	for _, tc := range cases {
		if got := clampPercent(tc.in); got != tc.want {
			t.Errorf("clampPercent(%v) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestParseCSVFloatUnavailableValues(t *testing.T) {
	if v, ok := parseCSVFloat(" 42.5 "); !ok || v != 42.5 {
		t.Fatalf("parse 42.5 = %v %v", v, ok)
	}
	for _, raw := range []string{"", "n/a", "N/A", "[N/A]", "NaN", "Inf", "garbage"} {
		if v, ok := parseCSVFloat(raw); ok {
			t.Errorf("parseCSVFloat(%q) = %v, want unavailable", raw, v)
		}
	}
}

func TestSnapshotCloneIsDeepCopy(t *testing.T) {
	orig := Snapshot{
		CPU:       CPUMetrics{Usage: 10, HasUsage: true, Cores: []float64{1, 2}, CoreMap: []int{0, 1}, PhysicalCores: 2, TopologyKnown: true},
		GPUs:      []GPU{{Name: "GPU", Usage: 20, HasUsage: true}},
		Fans:      []FanMetric{{Name: "cpu_fan", RPM: 900}},
		Processes: []ProcessInfo{{PID: 1, Name: "init"}},
	}
	clone := orig.Clone()
	clone.CPU.Cores[0] = 99
	clone.CPU.CoreMap[0] = 9
	clone.GPUs[0].Name = "changed"
	clone.Fans[0].RPM = 1
	clone.Processes[0].Name = "changed"
	if orig.CPU.Cores[0] != 1 || orig.CPU.CoreMap[0] != 0 || orig.GPUs[0].Name != "GPU" || orig.Fans[0].RPM != 900 || orig.Processes[0].Name != "init" {
		t.Fatalf("Clone did not deep-copy slices: %+v", orig)
	}
}

func TestSamplerFirstSampleReturnsTimestampAndHonestBounds(t *testing.T) {
	snap := NewSampler().Sample()
	if snap.TS <= 0 {
		t.Fatalf("sample timestamp = %d, want > 0", snap.TS)
	}
	if snap.CPU.HasUsage && (snap.CPU.Usage < 0 || snap.CPU.Usage > 100 || math.IsNaN(snap.CPU.Usage)) {
		t.Fatalf("CPU usage out of bounds: %v", snap.CPU.Usage)
	}
	if snap.Memory.Has && (snap.Memory.UsedGB < 0 || snap.Memory.TotalGB <= 0 || snap.Memory.UsedGB > snap.Memory.TotalGB+0.01) {
		t.Fatalf("memory metrics inconsistent: %+v", snap.Memory)
	}
	for _, gpu := range snap.GPUs {
		if gpu.HasUsage && (gpu.Usage < 0 || gpu.Usage > 100) {
			t.Fatalf("GPU usage out of bounds: %+v", gpu)
		}
		if gpu.HasVRAM && gpu.VRAMTotal > 0 && gpu.VRAMUsed > gpu.VRAMTotal+0.01 {
			t.Fatalf("VRAM used exceeds total: %+v", gpu)
		}
	}
	if nilSnap := (*Sampler)(nil).Sample(); nilSnap.TS <= 0 {
		t.Fatal("nil sampler should still return a timestamp")
	}
}

func TestKillProcessRejectsInvalidAndSelf(t *testing.T) {
	if err := KillProcess(0); err == nil || !strings.Contains(err.Error(), "invalid process id") {
		t.Fatalf("KillProcess(0) = %v", err)
	}
	if err := KillProcess(os.Getpid()); err == nil || !strings.Contains(err.Error(), "current Zeta Terminal") {
		t.Fatalf("KillProcess(self) = %v", err)
	}
}
