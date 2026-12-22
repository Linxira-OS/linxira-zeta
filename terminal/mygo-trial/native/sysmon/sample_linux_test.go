// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestParseProcStatCPUAndDelta(t *testing.T) {
	total, idle := parseProcStatCPU([]string{"100", "0", "50", "40", "5", "0", "0", "9"})
	if total != 204 || idle != 45 {
		t.Fatalf("parseProcStatCPU = total %d idle %d, want 204/45", total, idle)
	}
	usage, ok := cpuUsageFromDelta(linuxCoreTimes{total: 100, idle: 40}, linuxCoreTimes{total: 200, idle: 70})
	if !ok {
		t.Fatal("valid delta reported unavailable")
	}
	want := (200.0 - 70.0 - (100.0 - 40.0)) / 100.0 * 100.0
	if usage < want-0.001 || usage > want+0.001 {
		t.Fatalf("usage = %v, want %v", usage, want)
	}
	if _, ok := cpuUsageFromDelta(linuxCoreTimes{total: 200}, linuxCoreTimes{total: 200}); ok {
		t.Fatal("non-increasing delta should be unavailable")
	}
}

func TestGPUNameLinuxFromUevent(t *testing.T) {
	dir := t.TempDir()
	uevent := "DRIVER=amdgpu\nPCI_SLOT_NAME=0000:03:00.0\n"
	if err := os.WriteFile(filepath.Join(dir, "uevent"), []byte(uevent), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := gpuNameLinux(dir, "0x1002", "card0"); got != "AMD amdgpu 0000:03:00.0" {
		t.Fatalf("gpuNameLinux = %q", got)
	}
	if got := gpuNameLinux(t.TempDir(), "0x9999", "card9"); got != "GPU card9" {
		t.Fatalf("fallback gpuNameLinux = %q", got)
	}
}

func TestQueryNvidiaLinuxReturnsCachedSliceCopy(t *testing.T) {
	ls := &linuxSamplerState{
		nvidiaChecked: true,
		nvidiaAt:      time.Now(),
		nvidiaGPUs:    []GPU{{Name: "NVIDIA Test", Usage: 10, HasUsage: true}},
	}
	got := ls.queryNvidiaLinux(time.Now())
	if len(got) != 1 || got[0].Name != "NVIDIA Test" {
		t.Fatalf("cached query = %+v", got)
	}
	got[0].Name = "mutated"
	if ls.nvidiaGPUs[0].Name != "NVIDIA Test" {
		t.Fatal("queryNvidiaLinux exposed its cache slice")
	}
}
