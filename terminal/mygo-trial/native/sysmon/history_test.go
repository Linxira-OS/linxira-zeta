// SPDX-License-Identifier: Apache-2.0

package sysmon

import "testing"

func historySnapshot(ts int64, cpu float64, hasCPU bool, used, total float64, hasMem bool) Snapshot {
	return Snapshot{
		TS: ts,
		CPU: CPUMetrics{
			Usage:    cpu,
			HasUsage: hasCPU,
		},
		Memory: MemoryMetrics{
			UsedGB:  used,
			TotalGB: total,
			Has:     hasMem,
		},
	}
}

func TestHistoryBoundedRingRetainsNewestInOrder(t *testing.T) {
	h := NewHistory(3)
	if h.Capacity() != 3 || h.Len() != 0 || h.Points() != nil {
		t.Fatalf("new history = cap %d len %d points %v", h.Capacity(), h.Len(), h.Points())
	}
	for i := int64(1); i <= 5; i++ {
		if !h.AppendSnapshot(historySnapshot(i, float64(i)*10, true, float64(i), 16, true)) {
			t.Fatalf("append %d rejected", i)
		}
	}
	if h.Len() != 3 {
		t.Fatalf("len = %d, want bounded 3", h.Len())
	}
	points := h.Points()
	if len(points) != 3 {
		t.Fatalf("points = %d, want 3", len(points))
	}
	for i, wantTS := range []int64{3, 4, 5} {
		if points[i].TS != wantTS {
			t.Errorf("point %d TS = %d, want %d", i, points[i].TS, wantTS)
		}
		if !points[i].HasCPU || !points[i].HasMemory {
			t.Errorf("point %d lost availability: %+v", i, points[i])
		}
	}
	if points[2].CPUUsage != 50 || points[2].MemoryUsedGB != 5 {
		t.Fatalf("newest values = %+v", points[2])
	}
	points[0].CPUUsage = 999
	if again := h.Points(); again[0].CPUUsage == 999 {
		t.Fatal("Points exposed the internal ring buffer")
	}
	h.Reset()
	if h.Len() != 0 || h.Points() != nil {
		t.Fatalf("reset left %d points", h.Len())
	}
}

func TestHistoryDefaultsAndUnavailableMetrics(t *testing.T) {
	h := NewHistory(0)
	if h.Capacity() != DefaultHistoryCapacity {
		t.Fatalf("default capacity = %d, want %d", h.Capacity(), DefaultHistoryCapacity)
	}
	if h.AppendSnapshot(Snapshot{}) {
		t.Fatal("snapshot without timestamp was appended")
	}
	if !h.AppendSnapshot(historySnapshot(7, 0, false, 2, 8, true)) {
		t.Fatal("memory-only snapshot rejected")
	}
	points := h.Points()
	if len(points) != 1 || points[0].HasCPU || !points[0].HasMemory {
		t.Fatalf("availability flags = %+v", points)
	}
	// A memory metric with no total is not usable for the memory graph.
	if !h.AppendSnapshot(historySnapshot(8, 12, true, 0, 0, false)) {
		t.Fatal("cpu-only snapshot rejected")
	}
	last := h.Points()[1]
	if !last.HasCPU || last.CPUUsage != 12 || last.HasMemory {
		t.Fatalf("last point = %+v", last)
	}
	var nilHistory *History
	if nilHistory.Len() != 0 || nilHistory.AppendSnapshot(Snapshot{TS: 1}) || nilHistory.Points() != nil {
		t.Fatal("nil history must be a safe no-op")
	}
}

func TestHistoryConcurrentAppendAndRead(t *testing.T) {
	h := NewHistory(64)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := int64(1); i <= 200; i++ {
			h.AppendSnapshot(historySnapshot(i, 50, true, 4, 16, true))
		}
	}()
	for h.Len() < 64 {
		_ = h.Points()
	}
	<-done
	points := h.Points()
	if len(points) != 64 || points[len(points)-1].TS != 200 {
		t.Fatalf("points after concurrent appends: len %d last %+v", len(points), points[len(points)-1])
	}
}
