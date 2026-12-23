// SPDX-License-Identifier: Apache-2.0

// Package sysmon samples real CPU, memory, GPU, VRAM, thermal/fan and process
// metrics for the native Performance view. Platform implementations live in
// build-tagged files; unsupported platforms degrade honestly.
package sysmon

import (
	"math"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CPUMetrics is the latest CPU sample. Cores holds one usage value per
// logical processor; CoreMap maps each logical processor to its physical core
// when TopologyKnown is set. SMT reports hyperthreading on any physical core.
type CPUMetrics struct {
	Usage         float64
	HasUsage      bool
	Cores         []float64
	CoreMap       []int
	PhysicalCores int
	SMT           bool
	TopologyKnown bool
	Load1         float64
	Load5         float64
	Load15        float64
	HasLoad       bool
}

// MemoryMetrics is the latest physical memory sample in GiB.
type MemoryMetrics struct {
	TotalGB     float64
	UsedGB      float64
	FreeGB      float64
	AvailableGB float64
	Has         bool
}

// GPU metrics describe one detected GPU or adapter.
type GPU struct {
	Name      string
	Usage     float64
	HasUsage  bool
	VRAMUsed  float64
	VRAMTotal float64
	HasVRAM   bool
	TempC     float64
	HasTemp   bool
	FanRPM    int
	HasFan    bool
}

// FanMetric is a named cooling fan reading.
type FanMetric struct {
	Name string
	RPM  int
}

// ProcessInfo is one running process row.
type ProcessInfo struct {
	PID     int
	PPID    int
	Name    string
	State   string
	Threads int
	CPU     float64
	RSSMB   float64
	HasRSS  bool
	HasCPU  bool
}

// Snapshot is one sampled frame for the Performance page.
type Snapshot struct {
	TS        int64
	CPU       CPUMetrics
	Memory    MemoryMetrics
	GPUs      []GPU
	Fans      []FanMetric
	Processes []ProcessInfo
	ProcErr   string
	GPUErr    string
}

// Clone returns a deep copy safe to read across goroutines.
func (s Snapshot) Clone() Snapshot {
	if len(s.CPU.Cores) > 0 {
		s.CPU.Cores = append([]float64(nil), s.CPU.Cores...)
	}
	if len(s.CPU.CoreMap) > 0 {
		s.CPU.CoreMap = append([]int(nil), s.CPU.CoreMap...)
	}
	if len(s.GPUs) > 0 {
		s.GPUs = append([]GPU(nil), s.GPUs...)
	}
	if len(s.Fans) > 0 {
		s.Fans = append([]FanMetric(nil), s.Fans...)
	}
	if len(s.Processes) > 0 {
		s.Processes = append([]ProcessInfo(nil), s.Processes...)
	}
	return s
}

func clampPercent(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

func parseCSVFloat(raw string) (float64, bool) {
	text := strings.TrimSpace(raw)
	if text == "" || strings.EqualFold(text, "n/a") || strings.Contains(text, "[N/A]") {
		return 0, false
	}
	v, err := strconv.ParseFloat(text, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, false
	}
	return v, true
}

// Sampler keeps previous samples needed for rate calculations.
type Sampler struct {
	mu    sync.Mutex
	state samplerState
}

type samplerState struct {
	platform any
	lastAt   time.Time
}

// NewSampler creates a sampler with per-platform rate state.
func NewSampler() *Sampler {
	return &Sampler{state: newSamplerState()}
}

// Sample returns the latest metrics. It is safe to call from a worker
// goroutine; the first call establishes baseline for delta-based metrics.
func (s *Sampler) Sample() Snapshot {
	if s == nil {
		return Snapshot{TS: time.Now().UnixMilli()}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	elapsed := now.Sub(s.state.lastAt).Seconds()
	s.state.lastAt = now
	snap := s.state.sample(now, elapsed)
	snap.TS = now.UnixMilli()
	return snap
}
