// SPDX-License-Identifier: Apache-2.0

package sysmon

import "sync"

// DefaultHistoryCapacity is the number of samples kept for the System Info
// history graphs. At the shell's 1.5s sampling cadence this is about three
// minutes of history.
const DefaultHistoryCapacity = 120

// HistoryPoint is one CPU/memory sample retained for the history graphs.
// HasCPU and HasMemory say whether that metric was actually available for
// the sample; unavailable values are never fabricated.
type HistoryPoint struct {
	TS            int64
	CPUUsage      float64
	HasCPU        bool
	MemoryUsedGB  float64
	MemoryTotalGB float64
	HasMemory     bool
}

// History is a bounded ring buffer of HistoryPoints. Appending runs on the
// sampler goroutine and reading copies under a short lock, so the UI never
// blocks on sampling.
type History struct {
	mu       sync.Mutex
	capacity int
	points   []HistoryPoint
	start    int
	count    int
}

// NewHistory creates a ring buffer holding at most capacity samples. A
// non-positive capacity uses DefaultHistoryCapacity.
func NewHistory(capacity int) *History {
	if capacity <= 0 {
		capacity = DefaultHistoryCapacity
	}
	return &History{
		capacity: capacity,
		points:   make([]HistoryPoint, capacity),
	}
}

// Capacity returns the maximum number of points retained.
func (h *History) Capacity() int {
	if h == nil {
		return 0
	}
	return h.capacity
}

// Len returns the number of points currently retained.
func (h *History) Len() int {
	if h == nil {
		return 0
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.count
}

// AppendSnapshot records one sampler frame. It returns false when h is nil
// or the frame has no timestamp.
func (h *History) AppendSnapshot(snap Snapshot) bool {
	if h == nil || snap.TS <= 0 {
		return false
	}
	p := HistoryPoint{
		TS:            snap.TS,
		MemoryUsedGB:  snap.Memory.UsedGB,
		MemoryTotalGB: snap.Memory.TotalGB,
		HasMemory:     snap.Memory.Has && snap.Memory.TotalGB > 0,
	}
	if snap.CPU.HasUsage {
		p.CPUUsage = snap.CPU.Usage
		p.HasCPU = true
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.count < h.capacity {
		idx := (h.start + h.count) % h.capacity
		h.points[idx] = p
		h.count++
		return true
	}
	h.points[h.start] = p
	h.start = (h.start + 1) % h.capacity
	return true
}

// Points returns a chronological copy of the retained points.
func (h *History) Points() []HistoryPoint {
	if h == nil {
		return nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.count == 0 {
		return nil
	}
	out := make([]HistoryPoint, h.count)
	for i := range h.count {
		out[i] = h.points[(h.start+i)%h.capacity]
	}
	return out
}

// Reset clears the retained points.
func (h *History) Reset() {
	if h == nil {
		return
	}
	h.mu.Lock()
	h.start = 0
	h.count = 0
	h.mu.Unlock()
}
