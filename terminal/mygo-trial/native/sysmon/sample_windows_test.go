// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"math"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestNormalizeWindowsTemp(t *testing.T) {
	if got := normalizeWindowsTemp(2981.5); math.Abs(got-25) > 0.01 {
		t.Fatalf("tenths of Kelvin 2981.5 => %v, want 25°C", got)
	}
	if got := normalizeWindowsTemp(300); math.Abs(got-26.85) > 0.01 {
		t.Fatalf("Kelvin 300 => %v, want 26.85°C", got)
	}
	if got := normalizeWindowsTemp(310.15); math.Abs(got-37) > 0.01 {
		t.Fatalf("Kelvin 310.15 => %v, want 37°C", got)
	}
	for _, raw := range []float64{-5, 0, 50, 1e6} {
		if got := normalizeWindowsTemp(raw); got != 0 {
			t.Errorf("normalizeWindowsTemp(%v) = %v, want 0", raw, got)
		}
	}
}

func TestFiletimeValueCombinesHighAndLow(t *testing.T) {
	ft := windows.Filetime{LowDateTime: 1, HighDateTime: 2}
	if got := filetimeValue(ft); got != (uint64(2)<<32)|1 {
		t.Fatalf("filetimeValue = %d", got)
	}
}

func TestQueryNvidiaReturnsCachedSliceCopy(t *testing.T) {
	ws := &windowsSamplerState{
		nvidiaChecked: true,
		nvidiaAt:      time.Now(),
		nvidiaGPUs:    []GPU{{Name: "NVIDIA Test", Usage: 25, HasUsage: true}},
	}
	got := ws.queryNvidia(time.Now())
	if len(got) != 1 || got[0].Name != "NVIDIA Test" {
		t.Fatalf("cached query = %+v", got)
	}
	got[0].Name = "mutated"
	if ws.nvidiaGPUs[0].Name != "NVIDIA Test" {
		t.Fatal("queryNvidia exposed its cache slice")
	}
}
