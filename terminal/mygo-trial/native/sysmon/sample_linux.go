//go:build linux

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"context"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type linuxCoreTimes struct {
	total uint64
	idle  uint64
}

type linuxProcCPU struct {
	ticks uint64
}

type linuxSamplerState struct {
	prevCPU       linuxCoreTimes
	hasCPU        bool
	lastCores     []linuxCoreTimes
	prevProc      map[int]linuxProcCPU
	nvidiaChecked bool
	nvidiaPath    string
	nvidiaAt      time.Time
	nvidiaGPUs    []GPU
}

const nvidiaProbeInterval = 5 * time.Second

var drmCardRe = regexp.MustCompile(`^card\d+$`)

func newSamplerState() samplerState {
	return samplerState{platform: &linuxSamplerState{prevProc: make(map[int]linuxProcCPU)}}
}

func (st *samplerState) sample(now time.Time, elapsed float64) Snapshot {
	ls, _ := st.platform.(*linuxSamplerState)
	if ls == nil {
		ls = &linuxSamplerState{prevProc: make(map[int]linuxProcCPU)}
		st.platform = ls
	}
	var snap Snapshot
	snap.CPU = ls.sampleCPU()
	snap.Memory = sampleMemoryLinux()
	load1, load5, load15, hasLoad := sampleLoadLinux()
	if hasLoad {
		snap.CPU.Load1, snap.CPU.Load5, snap.CPU.Load15, snap.CPU.HasLoad = load1, load5, load15, true
	}
	snap.GPUs, snap.Fans = ls.sampleGPU(now)
	snap.Processes, snap.ProcErr = ls.sampleProcesses(elapsed)
	return snap
}

func parseProcStatCPU(fields []string) (total, idle uint64) {
	for i := 0; i < len(fields) && i < 8; i++ {
		v, _ := strconv.ParseUint(fields[i], 10, 64)
		total += v
		if i == 3 || i == 4 { // idle + iowait
			idle += v
		}
	}
	return total, idle
}

func cpuUsageFromDelta(prev, cur linuxCoreTimes) (float64, bool) {
	if cur.total <= prev.total {
		return 0, false
	}
	dTotal := float64(cur.total - prev.total)
	dIdle := float64(cur.idle - prev.idle)
	if dIdle > dTotal {
		dIdle = dTotal
	}
	usage := (dTotal - dIdle) / dTotal * 100
	return clampPercent(usage), true
}

func (ls *linuxSamplerState) sampleCPU() CPUMetrics {
	var out CPUMetrics
	raw, err := os.ReadFile("/proc/stat")
	if err != nil {
		return out
	}
	var currentTotal linuxCoreTimes
	coreTotals := make([]linuxCoreTimes, 0, runtime.NumCPU())
	lines := strings.Split(string(raw), "\n")
	for _, line := range lines {
		if !strings.HasPrefix(line, "cpu") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 5 {
			continue
		}
		total, idle := parseProcStatCPU(fields[1:])
		if fields[0] == "cpu" {
			currentTotal = linuxCoreTimes{total: total, idle: idle}
			continue
		}
		index, err := strconv.Atoi(strings.TrimPrefix(fields[0], "cpu"))
		if err != nil || index < 0 {
			continue
		}
		for len(coreTotals) <= index {
			coreTotals = append(coreTotals, linuxCoreTimes{})
		}
		coreTotals[index] = linuxCoreTimes{total: total, idle: idle}
	}
	if ls.hasCPU {
		if usage, ok := cpuUsageFromDelta(ls.prevCPU, currentTotal); ok {
			out.Usage = usage
			out.HasUsage = true
		}
	}
	ls.prevCPU = currentTotal
	ls.hasCPU = true
	if len(coreTotals) > 0 {
		out.Cores = make([]float64, len(coreTotals))
		for i, cur := range coreTotals {
			out.Cores[i] = -1
			if len(ls.lastCores) == len(coreTotals) {
				if usage, ok := cpuUsageFromDelta(ls.lastCores[i], cur); ok {
					out.Cores[i] = usage
				}
			}
		}
		ls.lastCores = coreTotals
		applyLinuxCPUTopology(&out)
		if !out.HasUsage {
			var sum float64
			var count int
			for _, v := range out.Cores {
				if v >= 0 {
					sum += v
					count++
				}
			}
			if count > 0 {
				out.Usage = sum / float64(count)
				out.HasUsage = true
			}
		}
	}
	return out
}

// applyLinuxCPUTopology reads sysfs core/package identities so the UI can
// aggregate per-thread usage into physical cores and state whether SMT exists.
// Missing topology files leave the metrics explicitly unknown.
func applyLinuxCPUTopology(metrics *CPUMetrics) {
	if metrics == nil || len(metrics.Cores) == 0 {
		return
	}
	type coreKey struct {
		pkg  string
		core string
	}
	cores := make(map[coreKey]int)
	coreMap := make([]int, len(metrics.Cores))
	for logical := range metrics.Cores {
		topology := filepath.Join("/sys/devices/system/cpu", fmt.Sprintf("cpu%d", logical), "topology")
		pkg := strings.TrimSpace(readSmallFile(filepath.Join(topology, "physical_package_id")))
		core := strings.TrimSpace(readSmallFile(filepath.Join(topology, "core_id")))
		if pkg == "" || core == "" {
			return
		}
		key := coreKey{pkg: pkg, core: core}
		index, ok := cores[key]
		if !ok {
			index = len(cores)
			cores[key] = index
		}
		coreMap[logical] = index
	}
	if len(cores) == 0 {
		return
	}
	metrics.CoreMap = coreMap
	metrics.PhysicalCores = len(cores)
	metrics.SMT = len(cores) < len(metrics.Cores)
	metrics.TopologyKnown = true
}

func sampleMemoryLinux() MemoryMetrics {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return MemoryMetrics{}
	}
	values := make(map[string]float64)
	for _, line := range strings.Split(string(raw), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		key := strings.TrimSuffix(fields[0], ":")
		v, err := strconv.ParseFloat(fields[1], 64)
		if err == nil {
			values[key] = v // KiB
		}
	}
	total := values["MemTotal"]
	available, ok := values["MemAvailable"]
	if !ok {
		available = values["MemFree"] + values["Buffers"] + values["Cached"]
	}
	if total <= 0 {
		return MemoryMetrics{}
	}
	const toGB = 1.0 / (1024 * 1024)
	return MemoryMetrics{
		TotalGB:     total * toGB,
		AvailableGB: available * toGB,
		FreeGB:      available * toGB,
		UsedGB:      math.Max(total-available, 0) * toGB,
		Has:         true,
	}
}

func sampleLoadLinux() (float64, float64, float64, bool) {
	raw, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, 0, 0, false
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 3 {
		return 0, 0, 0, false
	}
	a, e1 := strconv.ParseFloat(fields[0], 64)
	b, e2 := strconv.ParseFloat(fields[1], 64)
	c, e3 := strconv.ParseFloat(fields[2], 64)
	if e1 != nil || e2 != nil || e3 != nil {
		return 0, 0, 0, false
	}
	return a, b, c, true
}

func (ls *linuxSamplerState) sampleGPU(now time.Time) ([]GPU, []FanMetric) {
	gpus := ls.queryNvidiaLinux(now)
	fans := collectHwmonFans()
	entries, err := os.ReadDir("/sys/class/drm")
	if err != nil {
		return gpus, fans
	}
	for _, entry := range entries {
		name := entry.Name()
		if !drmCardRe.MatchString(name) {
			continue
		}
		deviceDir := filepath.Join("/sys/class/drm", name, "device")
		vendor := strings.TrimSpace(readSmallFile(filepath.Join(deviceDir, "vendor")))
		// nvidia-smi already reports NVIDIA devices with full metrics.
		if strings.EqualFold(vendor, "0x10de") && len(gpus) > 0 {
			continue
		}
		gpu := GPU{Name: gpuNameLinux(deviceDir, vendor, name)}
		if v, ok := readIntFile(filepath.Join(deviceDir, "gpu_busy_percent")); ok {
			gpu.Usage = clampPercent(float64(v))
			gpu.HasUsage = true
		}
		if used, ok := readIntFile(filepath.Join(deviceDir, "mem_info_vram_used")); ok {
			gpu.VRAMUsed = float64(used) / (1024 * 1024 * 1024)
			gpu.HasVRAM = true
		}
		if total, ok := readIntFile(filepath.Join(deviceDir, "mem_info_vram_total")); ok && total > 0 {
			gpu.VRAMTotal = float64(total) / (1024 * 1024 * 1024)
			gpu.HasVRAM = true
		}
		if temp, rpm, ok := readHwmonFor(deviceDir); ok {
			if temp > 0 {
				gpu.TempC = temp
				gpu.HasTemp = true
			}
			if rpm > 0 {
				gpu.FanRPM = rpm
				gpu.HasFan = true
			}
		}
		gpus = append(gpus, gpu)
	}
	return gpus, fans
}

func gpuNameLinux(deviceDir, vendor, card string) string {
	uevent := readSmallFile(filepath.Join(deviceDir, "uevent"))
	driver := ""
	slot := ""
	for _, line := range strings.Split(uevent, "\n") {
		if strings.HasPrefix(line, "DRIVER=") {
			driver = strings.TrimPrefix(line, "DRIVER=")
		}
		if strings.HasPrefix(line, "PCI_SLOT_NAME=") {
			slot = strings.TrimPrefix(line, "PCI_SLOT_NAME=")
		}
	}
	vendorName := "GPU"
	switch strings.ToLower(vendor) {
	case "0x10de":
		vendorName = "NVIDIA"
	case "0x1002":
		vendorName = "AMD"
	case "0x8086":
		vendorName = "Intel"
	}
	parts := []string{vendorName}
	if driver != "" {
		parts = append(parts, driver)
	}
	if slot != "" {
		parts = append(parts, slot)
	} else {
		parts = append(parts, card)
	}
	return strings.Join(parts, " ")
}

func readHwmonFor(deviceDir string) (tempC float64, fanRPM int, ok bool) {
	hwmons, err := filepath.Glob(filepath.Join(deviceDir, "hwmon", "hwmon*"))
	if err != nil {
		return 0, 0, false
	}
	for _, dir := range hwmons {
		if v, ok := readIntFile(filepath.Join(dir, "temp1_input")); ok && v > 0 {
			tempC = float64(v) / 1000
			ok = true
		}
		if v, ok := readIntFile(filepath.Join(dir, "fan1_input")); ok && v > 0 {
			fanRPM = v
			ok = true
		}
		if ok {
			break
		}
	}
	return tempC, fanRPM, ok
}

func collectHwmonFans() []FanMetric {
	hwmons, _ := filepath.Glob("/sys/class/hwmon/hwmon*")
	var out []FanMetric
	for _, dir := range hwmons {
		name := strings.TrimSpace(readSmallFile(filepath.Join(dir, "name")))
		if name == "" {
			name = filepath.Base(dir)
		}
		fans, _ := filepath.Glob(filepath.Join(dir, "fan*_input"))
		sort.Strings(fans)
		for _, fanPath := range fans {
			if v, ok := readIntFile(fanPath); ok && v > 0 {
				label := name
				if base := filepath.Base(fanPath); base != "fan1_input" {
					label += " " + strings.TrimSuffix(base, "_input")
				}
				out = append(out, FanMetric{Name: label, RPM: v})
			}
		}
	}
	return out
}

func (ls *linuxSamplerState) queryNvidiaLinux(now time.Time) []GPU {
	if !ls.nvidiaAt.IsZero() && now.Sub(ls.nvidiaAt) < nvidiaProbeInterval {
		return append([]GPU(nil), ls.nvidiaGPUs...)
	}
	ls.nvidiaAt = now
	if !ls.nvidiaChecked {
		ls.nvidiaChecked = true
		if path, err := exec.LookPath("nvidia-smi"); err == nil {
			ls.nvidiaPath = path
		}
	}
	path := ls.nvidiaPath
	if path == "" {
		ls.nvidiaGPUs = nil
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, path,
		"--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,fan.speed",
		"--format=csv,noheader,nounits")
	out, err := cmd.Output()
	if err != nil {
		ls.nvidiaGPUs = nil
		return nil
	}
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	gpus := make([]GPU, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Split(line, ",")
		if len(fields) < 6 {
			continue
		}
		g := GPU{Name: strings.TrimSpace(fields[0])}
		if v, ok := parseCSVFloat(fields[1]); ok {
			g.Usage = clampPercent(v)
			g.HasUsage = true
		}
		if v, ok := parseCSVFloat(fields[2]); ok {
			g.VRAMUsed = v / 1024
		}
		if v, ok := parseCSVFloat(fields[3]); ok && v > 0 {
			g.VRAMTotal = v / 1024
			g.HasVRAM = true
		}
		if v, ok := parseCSVFloat(fields[4]); ok && v > 0 {
			g.TempC = v
			g.HasTemp = true
		}
		if v, ok := parseCSVFloat(fields[5]); ok && v > 0 {
			g.FanRPM = int(v)
			g.HasFan = true
		}
		gpus = append(gpus, g)
	}
	ls.nvidiaGPUs = append(ls.nvidiaGPUs[:0], gpus...)
	return append([]GPU(nil), ls.nvidiaGPUs...)
}

func readSmallFile(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(data)
}

func readIntFile(path string) (int, bool) {
	raw := strings.TrimSpace(readSmallFile(path))
	if raw == "" {
		return 0, false
	}
	v, err := strconv.Atoi(raw)
	if err != nil {
		return 0, false
	}
	return v, true
}

func (ls *linuxSamplerState) sampleProcesses(elapsed float64) ([]ProcessInfo, string) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, fmt.Sprintf("read /proc: %v", err)
	}
	pageSize := float64(os.Getpagesize())
	numCPU := float64(runtime.NumCPU())
	if numCPU < 1 {
		numCPU = 1
	}
	const clkTck = 100.0
	out := make([]ProcessInfo, 0, len(entries))
	seen := make(map[int]bool, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		pid, err := strconv.Atoi(entry.Name())
		if err != nil || pid <= 0 {
			continue
		}
		raw, err := os.ReadFile(filepath.Join("/proc", entry.Name(), "stat"))
		if err != nil {
			continue
		}
		stat := string(raw)
		open := strings.IndexByte(stat, '(')
		closeIdx := strings.LastIndexByte(stat, ')')
		if open < 0 || closeIdx <= open || closeIdx+2 >= len(stat) {
			continue
		}
		fields := strings.Fields(stat[closeIdx+2:])
		if len(fields) < 22 {
			continue
		}
		ppid, _ := strconv.Atoi(fields[1])
		utime, _ := strconv.ParseUint(fields[11], 10, 64)
		stime, _ := strconv.ParseUint(fields[12], 10, 64)
		threads, _ := strconv.Atoi(fields[17])
		rssPages, _ := strconv.Atoi(fields[21])
		info := ProcessInfo{
			PID:     pid,
			PPID:    ppid,
			Name:    stat[open+1 : closeIdx],
			State:   fields[0],
			Threads: threads,
		}
		if rssPages > 0 {
			info.RSSMB = float64(rssPages) * pageSize / (1024 * 1024)
			info.HasRSS = true
		}
		ticks := utime + stime
		if prev, ok := ls.prevProc[pid]; ok && elapsed > 0 && ticks >= prev.ticks {
			delta := float64(ticks-prev.ticks) / clkTck
			info.CPU = delta / elapsed * 100 / numCPU
			if info.CPU < 0 {
				info.CPU = 0
			}
			info.HasCPU = true
		}
		ls.prevProc[pid] = linuxProcCPU{ticks: ticks}
		seen[pid] = true
		out = append(out, info)
	}
	for pid := range ls.prevProc {
		if !seen[pid] {
			delete(ls.prevProc, pid)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].CPU != out[j].CPU {
			return out[i].CPU > out[j].CPU
		}
		if out[i].RSSMB != out[j].RSSMB {
			return out[i].RSSMB > out[j].RSSMB
		}
		return out[i].PID < out[j].PID
	})
	return out, ""
}

// KillProcess terminates a Linux process (SIGKILL, matching the Performance
// page's confirmation wording).
func KillProcess(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid process id %d", pid)
	}
	if pid == os.Getpid() {
		return fmt.Errorf("cannot end the current Zeta Terminal process")
	}
	if err := syscall.Kill(pid, syscall.SIGKILL); err != nil {
		return fmt.Errorf("kill process %d: %w", pid, err)
	}
	return nil
}
