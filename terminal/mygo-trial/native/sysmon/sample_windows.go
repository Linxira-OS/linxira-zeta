//go:build windows

// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modKernel32 = windows.NewLazySystemDLL("kernel32.dll")
	modPSAPI    = windows.NewLazySystemDLL("psapi.dll")
	modNTDLL    = windows.NewLazySystemDLL("ntdll.dll")
	modPDH      = windows.NewLazySystemDLL("pdh.dll")

	procGetSystemTimes           = modKernel32.NewProc("GetSystemTimes")
	procGlobalMemoryStatusEx     = modKernel32.NewProc("GlobalMemoryStatusEx")
	procGetProcessMemoryInfo     = modPSAPI.NewProc("GetProcessMemoryInfo")
	procNtQuerySystemInformation = modNTDLL.NewProc("NtQuerySystemInformation")

	procPdhOpenQuery              = modPDH.NewProc("PdhOpenQueryW")
	procPdhAddEnglishCounter      = modPDH.NewProc("PdhAddEnglishCounterW")
	procPdhCollectQueryData       = modPDH.NewProc("PdhCollectQueryData")
	procPdhGetFormattedCounterArr = modPDH.NewProc("PdhGetFormattedCounterArrayW")
	procPdhCloseQuery             = modPDH.NewProc("PdhCloseQuery")
)

type windowsSamplerState struct {
	lastIdle  uint64
	lastKern  uint64
	lastUser  uint64
	hasCPU    bool
	lastCores []winCoreTimes
	coreBuf   []byte

	cpuQuery      uintptr
	cpuCtr        uintptr
	cpuQueryTried bool
	cpuQueryOpen  bool

	cpuPhysical int
	cpuLogical  int

	prevProc map[int]winProcCPU

	gpuQuery      uintptr
	gpuEngineCtr  uintptr
	gpuMemCtr     uintptr
	gpuLimitCtr   uintptr
	gpuQueryTried bool
	gpuQueryOpen  bool
	gpuInfoAt     time.Time
	gpuInfo       []winGPUInfo
	fans          []FanMetric
	thermalTemps  []float64
	nvidiaChecked bool
	nvidiaPath    string
	nvidiaAt      time.Time
	nvidiaGPUs    []GPU
}

const nvidiaProbeInterval = 5 * time.Second

type winProcCPU struct {
	nanos int64
	at    time.Time
}

type winCoreTimes struct {
	idle   int64
	kernel int64
	user   int64
}

type systemProcessorPerformanceInformation struct {
	IdleTime       int64
	KernelTime     int64
	UserTime       int64
	DpcTime        int64
	InterruptTime  int64
	InterruptCount uint32
}

type memoryStatusEx struct {
	Length               uint32
	MemoryLoad           uint32
	TotalPhys            uint64
	AvailPhys            uint64
	TotalPageFile        uint64
	AvailPageFile        uint64
	TotalVirtual         uint64
	AvailVirtual         uint64
	AvailExtendedVirtual uint64
}

type processMemoryCounters struct {
	CB                         uint32
	PageFaultCount             uint32
	PeakWorkingSetSize         uintptr
	WorkingSetSize             uintptr
	QuotaPeakPagedPoolUsage    uintptr
	QuotaPagedPoolUsage        uintptr
	QuotaPeakNonPagedPoolUsage uintptr
	QuotaNonPagedPoolUsage     uintptr
	PagefileUsage              uintptr
	PeakPagefileUsage          uintptr
}

type pdhFmtCounterValue struct {
	CStatus     uint32
	_           uint32
	DoubleValue float64
}

type pdhFmtCounterValueItem struct {
	Name     *uint16
	FmtValue pdhFmtCounterValue
}

type winGPUInfo struct {
	Name       string
	AdapterRAM uint64
}

func newSamplerState() samplerState {
	return samplerState{platform: &windowsSamplerState{prevProc: make(map[int]winProcCPU)}}
}

func (st *samplerState) sample(now time.Time, elapsed float64) Snapshot {
	ws, _ := st.platform.(*windowsSamplerState)
	if ws == nil {
		ws = &windowsSamplerState{prevProc: make(map[int]winProcCPU)}
		st.platform = ws
	}
	var snap Snapshot
	snap.CPU = ws.sampleCPU()
	snap.Memory = sampleMemoryWindows()
	gpus, gpuErr := ws.sampleWindowsGPU(now)
	snap.GPUs = gpus
	snap.GPUErr = gpuErr
	snap.Fans = ws.fans
	procs, procErr := ws.sampleProcesses(now, elapsed)
	snap.Processes = procs
	snap.ProcErr = procErr
	return snap
}

func filetimeValue(ft windows.Filetime) uint64 {
	return uint64(ft.LowDateTime) | uint64(ft.HighDateTime)<<32
}

func (ws *windowsSamplerState) sampleCPU() CPUMetrics {
	var out CPUMetrics
	var idle, kernel, user windows.Filetime
	r1, _, _ := procGetSystemTimes.Call(
		uintptr(unsafe.Pointer(&idle)),
		uintptr(unsafe.Pointer(&kernel)),
		uintptr(unsafe.Pointer(&user)),
	)
	if r1 != 0 {
		idleV, kernelV, userV := filetimeValue(idle), filetimeValue(kernel), filetimeValue(user)
		if ws.hasCPU {
			dIdle := float64(idleV - ws.lastIdle)
			dKernel := float64(kernelV - ws.lastKern)
			dUser := float64(userV - ws.lastUser)
			total := dKernel + dUser
			if total > 0 {
				busy := total - dIdle
				if busy < 0 {
					busy = 0
				}
				usage := busy / total * 100
				if usage < 0 {
					usage = 0
				}
				if usage > 100 {
					usage = 100
				}
				out.Usage = usage
				out.HasUsage = true
			}
		}
		ws.lastIdle, ws.lastKern, ws.lastUser = idleV, kernelV, userV
		ws.hasCPU = true
	}
	out.Cores = ws.sampleCores()
	if len(out.Cores) == 0 {
		out.Cores = ws.samplePdhCPU()
	}
	ws.applyCPUTopology(&out)
	if !out.HasUsage && len(out.Cores) > 0 {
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
	return out
}

func (ws *windowsSamplerState) sampleCores() []float64 {
	num := runtime.NumCPU()
	if num <= 0 {
		return nil
	}
	need := num * int(unsafe.Sizeof(systemProcessorPerformanceInformation{}))
	if len(ws.coreBuf) < need {
		ws.coreBuf = make([]byte, need+64)
	}
	var retLen uint32
	status, _, _ := procNtQuerySystemInformation.Call(
		8, // SystemProcessorPerformanceInformation
		uintptr(unsafe.Pointer(&ws.coreBuf[0])),
		uintptr(len(ws.coreBuf)),
		uintptr(unsafe.Pointer(&retLen)),
	)
	if status != 0 || retLen == 0 {
		return nil
	}
	count := int(retLen) / int(unsafe.Sizeof(systemProcessorPerformanceInformation{}))
	if count > num {
		count = num
	}
	cores := make([]float64, count)
	current := make([]winCoreTimes, count)
	for i := 0; i < count; i++ {
		info := (*systemProcessorPerformanceInformation)(unsafe.Add(
			unsafe.Pointer(&ws.coreBuf[0]), uintptr(i)*unsafe.Sizeof(systemProcessorPerformanceInformation{}),
		))
		current[i] = winCoreTimes{idle: info.IdleTime, kernel: info.KernelTime, user: info.UserTime}
		cores[i] = -1
		if len(ws.lastCores) == count {
			dIdle := float64(current[i].idle - ws.lastCores[i].idle)
			dKernel := float64(current[i].kernel - ws.lastCores[i].kernel)
			dUser := float64(current[i].user - ws.lastCores[i].user)
			total := dKernel + dUser
			if total > 0 {
				usage := (total - dIdle) / total * 100
				if usage < 0 {
					usage = 0
				}
				if usage > 100 {
					usage = 100
				}
				cores[i] = usage
			}
		}
	}
	ws.lastCores = current
	return cores
}

// ensurePdhCPUQuery opens a Processor(*) PDH query. NtQuerySystemInformation
// class 8 is absent on some Windows builds; PDH exposes one instance per
// logical processor and therefore remains the per-thread fallback.
func (ws *windowsSamplerState) ensurePdhCPUQuery() bool {
	if ws.cpuQueryTried {
		return ws.cpuQueryOpen
	}
	ws.cpuQueryTried = true
	var query uintptr
	r1, _, _ := procPdhOpenQuery.Call(0, 0, uintptr(unsafe.Pointer(&query)))
	if r1 != 0 || query == 0 {
		return false
	}
	path, _ := windows.UTF16PtrFromString(`\Processor(*)\% Processor Time`)
	r1, _, _ = procPdhAddEnglishCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&ws.cpuCtr)))
	if r1 != 0 || ws.cpuCtr == 0 {
		procPdhCloseQuery.Call(query)
		return false
	}
	ws.cpuQuery = query
	ws.cpuQueryOpen = true
	return true
}

func (ws *windowsSamplerState) samplePdhCPU() []float64 {
	if !ws.ensurePdhCPUQuery() {
		return nil
	}
	r1, _, _ := procPdhCollectQueryData.Call(ws.cpuQuery)
	if r1 != 0 {
		return nil
	}
	values := readPdhArray(ws.cpuCtr)
	if len(values) == 0 {
		return nil
	}
	maxIndex := -1
	indexed := make(map[int]float64, len(values))
	for _, value := range values {
		index, err := strconv.Atoi(strings.TrimSpace(value.name))
		if err != nil || index < 0 {
			continue
		}
		indexed[index] = value.value
		if index > maxIndex {
			maxIndex = index
		}
	}
	if maxIndex < 0 {
		return nil
	}
	cores := make([]float64, maxIndex+1)
	for i := range cores {
		cores[i] = -1
	}
	for index, value := range indexed {
		cores[index] = clampPercent(value)
	}
	return cores
}

// applyCPUTopology labels a no-SMT machine as one physical core per logical
// processor. Windows exposes exact per-core grouping through native processor
// topology APIs; when the WMI probe reports SMT we keep CoreMap empty rather
// than guessing thread-to-core pairs, and the UI offers a per-thread view.
func (ws *windowsSamplerState) applyCPUTopology(metrics *CPUMetrics) {
	if metrics == nil {
		return
	}
	logical := ws.cpuLogical
	if logical <= 0 {
		logical = len(metrics.Cores)
	}
	if logical <= 0 {
		logical = runtime.NumCPU()
	}
	physical := ws.cpuPhysical
	if physical <= 0 {
		physical = logical
	}
	if physical <= 0 || logical <= 0 {
		return
	}
	metrics.PhysicalCores = physical
	metrics.SMT = logical > physical
	metrics.TopologyKnown = true
	metrics.CoreMap = nil
	if logical == physical {
		coreMap := make([]int, logical)
		for i := range coreMap {
			coreMap[i] = i
		}
		metrics.CoreMap = coreMap
	}
}

func sampleMemoryWindows() MemoryMetrics {
	var out MemoryMetrics
	var ms memoryStatusEx
	ms.Length = uint32(unsafe.Sizeof(ms))
	r1, _, _ := procGlobalMemoryStatusEx.Call(uintptr(unsafe.Pointer(&ms)))
	if r1 == 0 || ms.TotalPhys == 0 {
		return out
	}
	const gib = 1024 * 1024 * 1024
	out.TotalGB = float64(ms.TotalPhys) / gib
	out.AvailableGB = float64(ms.AvailPhys) / gib
	out.FreeGB = out.AvailableGB
	out.UsedGB = out.TotalGB - out.AvailableGB
	if out.UsedGB < 0 {
		out.UsedGB = 0
	}
	out.Has = true
	return out
}

func (ws *windowsSamplerState) sampleWindowsGPU(now time.Time) ([]GPU, string) {
	ws.refreshSystemProbe(now)
	nvidia := ws.queryNvidia(now)
	usage, vramUsed, vramLimit, temp := ws.samplePdhGPU()
	gpus := make([]GPU, 0, max(1, len(nvidia), len(ws.gpuInfo)))
	if len(nvidia) > 0 {
		for _, g := range nvidia {
			if g.Name == "" {
				g.Name = "GPU"
			}
			gpus = append(gpus, g)
		}
	}
	if len(gpus) == 0 {
		for _, info := range ws.gpuInfo {
			if strings.TrimSpace(info.Name) == "" {
				continue
			}
			g := GPU{Name: strings.TrimSpace(info.Name)}
			if info.AdapterRAM > 0 {
				g.VRAMTotal = float64(info.AdapterRAM) / (1024 * 1024 * 1024)
				g.HasVRAM = true
			}
			gpus = append(gpus, g)
		}
	}
	if len(gpus) == 0 {
		gpus = append(gpus, GPU{Name: "GPU"})
	}
	if len(gpus) == 1 || len(gpus) > 0 {
		if usage >= 0 {
			gpus[0].Usage = clampPercent(usage)
			gpus[0].HasUsage = true
		}
		if vramUsed > 0 {
			gpus[0].VRAMUsed = vramUsed
			gpus[0].HasVRAM = true
			if vramLimit > 0 {
				gpus[0].VRAMTotal = vramLimit
			}
			if gpus[0].VRAMTotal > 0 && gpus[0].VRAMUsed > gpus[0].VRAMTotal {
				gpus[0].VRAMUsed = gpus[0].VRAMTotal
			}
		}
		if temp > 0 && !gpus[0].HasTemp {
			gpus[0].TempC = temp
			gpus[0].HasTemp = true
		}
	}
	if len(gpus) > 0 && len(gpus[0].Name) == 0 {
		gpus[0].Name = "GPU"
	}
	errText := ""
	if len(gpus) == 0 || (!gpus[0].HasUsage && !gpus[0].HasVRAM) {
		errText = ""
	}
	return gpus, errText
}

func (ws *windowsSamplerState) refreshSystemProbe(now time.Time) {
	if !ws.gpuInfoAt.IsZero() && now.Sub(ws.gpuInfoAt) < 45*time.Second {
		return
	}
	ws.gpuInfoAt = now
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	script := `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $g=@(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { @{name=[string]$_.Name; adapterRAM=[uint64]($_.AdapterRAM)} }); $r=@(Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object { $p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; if ($p.DriverDesc) { @{name=[string]$p.DriverDesc; vram=[string]$p.'HardwareInformation.qwMemorySize'} } }); $c=@(Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | ForEach-Object { @{cores=[int]$_.NumberOfCores; logical=[int]$_.NumberOfLogicalProcessors} }); $f=@(Get-CimInstance Win32_Fan -ErrorAction SilentlyContinue | ForEach-Object { @{name=[string]$_.Name; desiredSpeed=[double]$_.DesiredSpeed} }); $t=@(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | ForEach-Object { @{instanceName=[string]$_.InstanceName; currentTemperature=[double]$_.CurrentTemperature} }); @{gpus=$g; gpuVram=$r; cpus=$c; fans=$f; temps=$t} | ConvertTo-Json -Depth 4 -Compress`
	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		if ws.gpuInfo == nil {
			ws.gpuInfo = nil
		}
		return
	}
	var probe struct {
		GPUs []struct {
			Name       string  `json:"name"`
			AdapterRAM float64 `json:"adapterRAM"`
		} `json:"gpus"`
		GPUVram []struct {
			Name string `json:"name"`
			VRAM string `json:"vram"`
		} `json:"gpuVram"`
		CPUs []struct {
			Cores   int `json:"cores"`
			Logical int `json:"logical"`
		} `json:"cpus"`
		Fans []struct {
			Name         string  `json:"name"`
			DesiredSpeed float64 `json:"desiredSpeed"`
		} `json:"fans"`
		Temps []struct {
			InstanceName       string  `json:"instanceName"`
			CurrentTemperature float64 `json:"currentTemperature"`
		} `json:"temps"`
	}
	if json.Unmarshal(out, &probe) != nil {
		return
	}
	ws.cpuPhysical = 0
	ws.cpuLogical = 0
	for _, cpu := range probe.CPUs {
		if cpu.Cores > 0 {
			ws.cpuPhysical += cpu.Cores
		}
		if cpu.Logical > 0 {
			ws.cpuLogical += cpu.Logical
		}
	}
	ws.gpuInfo = ws.gpuInfo[:0]
	for _, g := range probe.GPUs {
		name := strings.TrimSpace(g.Name)
		if name == "" {
			continue
		}
		ram := uint64(0)
		if g.AdapterRAM > 0 {
			ram = uint64(g.AdapterRAM)
		}
		ws.gpuInfo = append(ws.gpuInfo, winGPUInfo{Name: name, AdapterRAM: ram})
	}
	for _, entry := range probe.GPUVram {
		name := strings.TrimSpace(entry.Name)
		vram, err := strconv.ParseUint(strings.TrimSpace(entry.VRAM), 10, 64)
		if err != nil || vram == 0 {
			continue
		}
		for i := range ws.gpuInfo {
			if strings.EqualFold(strings.TrimSpace(ws.gpuInfo[i].Name), name) && vram > ws.gpuInfo[i].AdapterRAM {
				ws.gpuInfo[i].AdapterRAM = vram
			}
		}
	}
	sort.SliceStable(ws.gpuInfo, func(i, j int) bool {
		vi := isVirtualGPUName(ws.gpuInfo[i].Name)
		vj := isVirtualGPUName(ws.gpuInfo[j].Name)
		if vi != vj {
			return !vi
		}
		return false
	})
	ws.fans = ws.fans[:0]
	for _, fan := range probe.Fans {
		if fan.DesiredSpeed > 0 {
			ws.fans = append(ws.fans, FanMetric{Name: strings.TrimSpace(fan.Name), RPM: int(fan.DesiredSpeed)})
		}
	}
	ws.thermalTemps = ws.thermalTemps[:0]
	for _, t := range probe.Temps {
		c := normalizeWindowsTemp(t.CurrentTemperature)
		if c > 0 && c < 150 {
			ws.thermalTemps = append(ws.thermalTemps, c)
		}
	}
}

// isVirtualGPUName keeps virtual display adapters out of the primary GPU slot
// when a hardware adapter is present. They remain available as fallback rows.
func isVirtualGPUName(name string) bool {
	lower := strings.ToLower(strings.TrimSpace(name))
	for _, token := range []string{
		"virtual display", "gameviewer", "parsec", "sunshine", "microsoft basic",
		"remote display", "obs virtual", "meta virtual", "spacedesk",
	} {
		if strings.Contains(lower, token) {
			return true
		}
	}
	return false
}

func normalizeWindowsTemp(raw float64) float64 {
	if raw <= 0 {
		return 0
	}
	// MSAcpi_ThermalZoneTemperature reports tenths of Kelvin.
	c := raw/10 - 273.15
	if c > 0 && c < 150 {
		return c
	}
	if raw > 273 {
		if c := raw - 273.15; c > 0 && c < 150 {
			return c
		}
	}
	return 0
}

func (ws *windowsSamplerState) ensurePdhQuery() bool {
	if ws.gpuQueryTried {
		return ws.gpuQueryOpen
	}
	ws.gpuQueryTried = true
	var query uintptr
	r1, _, _ := procPdhOpenQuery.Call(0, 0, uintptr(unsafe.Pointer(&query)))
	if r1 != 0 || query == 0 {
		return false
	}
	ws.gpuQuery = query
	path, _ := windows.UTF16PtrFromString(`\GPU Engine(*)\Utilization Percentage`)
	r1, _, _ = procPdhAddEnglishCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&ws.gpuEngineCtr)))
	if r1 != 0 {
		ws.gpuEngineCtr = 0
	}
	path, _ = windows.UTF16PtrFromString(`\GPU Adapter Memory(*)\Dedicated Usage`)
	r1, _, _ = procPdhAddEnglishCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&ws.gpuMemCtr)))
	if r1 != 0 {
		ws.gpuMemCtr = 0
	}
	path, _ = windows.UTF16PtrFromString(`\GPU Adapter Memory(*)\Dedicated Limit`)
	r1, _, _ = procPdhAddEnglishCounter.Call(query, uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&ws.gpuLimitCtr)))
	if r1 != 0 {
		ws.gpuLimitCtr = 0
	}
	if ws.gpuEngineCtr == 0 && ws.gpuMemCtr == 0 {
		_ = procPdhCloseQuery.Find()
		procPdhCloseQuery.Call(query)
		ws.gpuQuery = 0
		return false
	}
	ws.gpuQueryOpen = true
	return true
}

type pdhNamedValue struct {
	name  string
	value float64
}

func readPdhArray(counter uintptr) []pdhNamedValue {
	if counter == 0 {
		return nil
	}
	const pdhFmtDouble = 0x00000200
	const pdhMoreData = 0x800007D2
	var size uint32
	var count uint32
	r1, _, _ := procPdhGetFormattedCounterArr.Call(counter, pdhFmtDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), 0)
	if uint32(r1) != pdhMoreData || size == 0 || count == 0 {
		return nil
	}
	buf := make([]byte, size)
	r2, _, _ := procPdhGetFormattedCounterArr.Call(counter, pdhFmtDouble, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&count)), uintptr(unsafe.Pointer(&buf[0])))
	if r2 != 0 {
		return nil
	}
	itemSize := unsafe.Sizeof(pdhFmtCounterValueItem{})
	out := make([]pdhNamedValue, 0, count)
	for i := uint32(0); i < count; i++ {
		off := uintptr(i) * itemSize
		if off+itemSize > uintptr(len(buf)) {
			break
		}
		item := (*pdhFmtCounterValueItem)(unsafe.Pointer(&buf[off]))
		status := item.FmtValue.CStatus
		if status != 0 && status != 1 {
			continue
		}
		name := ""
		if item.Name != nil {
			name = windows.UTF16PtrToString(item.Name)
		}
		out = append(out, pdhNamedValue{name: name, value: item.FmtValue.DoubleValue})
	}
	return out
}

func (ws *windowsSamplerState) samplePdhGPU() (usage float64, vramUsed float64, vramLimit float64, temp float64) {
	usage = -1
	if !ws.ensurePdhQuery() {
		return
	}
	r1, _, _ := procPdhCollectQueryData.Call(ws.gpuQuery)
	if r1 != 0 {
		return
	}
	if ws.gpuEngineCtr != 0 {
		values := readPdhArray(ws.gpuEngineCtr)
		if len(values) > 0 {
			byEngine := make(map[string]float64)
			for _, v := range values {
				key := v.name
				if idx := strings.Index(key, "_luid_"); idx >= 0 {
					key = key[idx:]
				}
				if i := strings.LastIndex(key, "_engtype_"); i >= 0 {
					key = key[:i]
				}
				byEngine[key] += v.value
			}
			maxVal := 0.0
			for _, v := range byEngine {
				if v > maxVal {
					maxVal = v
				}
			}
			usage = clampPercent(maxVal)
		}
	}
	if ws.gpuMemCtr != 0 {
		for _, v := range readPdhArray(ws.gpuMemCtr) {
			if v.value > 0 {
				vramUsed += v.value / (1024 * 1024 * 1024)
			}
		}
	}
	if ws.gpuLimitCtr != 0 {
		for _, v := range readPdhArray(ws.gpuLimitCtr) {
			if v.value > 0 {
				vramLimit += v.value / (1024 * 1024 * 1024)
			}
		}
	}
	return
}

func (ws *windowsSamplerState) nvidiaSmiPath() string {
	if !ws.nvidiaChecked {
		ws.nvidiaChecked = true
		if path, err := exec.LookPath("nvidia-smi"); err == nil {
			ws.nvidiaPath = path
		}
	}
	return ws.nvidiaPath
}

func (ws *windowsSamplerState) queryNvidia(now time.Time) []GPU {
	if !ws.nvidiaAt.IsZero() && now.Sub(ws.nvidiaAt) < nvidiaProbeInterval {
		return append([]GPU(nil), ws.nvidiaGPUs...)
	}
	ws.nvidiaAt = now
	path := ws.nvidiaSmiPath()
	if path == "" {
		ws.nvidiaGPUs = nil
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, path,
		"--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,fan.speed",
		"--format=csv,noheader,nounits")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if err != nil {
		ws.nvidiaGPUs = nil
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
		if g.HasVRAM {
			g.HasVRAM = true
		}
		gpus = append(gpus, g)
	}
	ws.nvidiaGPUs = append(ws.nvidiaGPUs[:0], gpus...)
	return append([]GPU(nil), ws.nvidiaGPUs...)
}

func (ws *windowsSamplerState) sampleProcesses(now time.Time, elapsed float64) ([]ProcessInfo, string) {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, fmt.Sprintf("process snapshot: %v", err)
	}
	defer windows.CloseHandle(snapshot)
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	if err := windows.Process32First(snapshot, &entry); err != nil {
		return nil, fmt.Sprintf("process snapshot: %v", err)
	}
	numCPU := float64(runtime.NumCPU())
	if numCPU < 1 {
		numCPU = 1
	}
	out := make([]ProcessInfo, 0, 160)
	seen := make(map[int]bool, 160)
	for {
		pid := int(entry.ProcessID)
		seen[pid] = true
		info := ProcessInfo{
			PID:     pid,
			PPID:    int(entry.ParentProcessID),
			Name:    windows.UTF16ToString(entry.ExeFile[:]),
			Threads: int(entry.Threads),
		}
		if pid > 0 {
			handle, openErr := windows.OpenProcess(
				windows.PROCESS_QUERY_LIMITED_INFORMATION|windows.PROCESS_VM_READ,
				false, uint32(pid),
			)
			if openErr == nil {
				var creation, exit, kernel, user windows.Filetime
				if err := windows.GetProcessTimes(handle, &creation, &exit, &kernel, &user); err == nil {
					nanos := kernel.Nanoseconds() + user.Nanoseconds()
					prev, ok := ws.prevProc[pid]
					if ok && elapsed > 0 {
						delta := float64(nanos-prev.nanos) / 1e9
						if delta >= 0 {
							info.CPU = delta / elapsed * 100 / numCPU
							if info.CPU < 0 {
								info.CPU = 0
							}
							info.HasCPU = true
						}
					}
					ws.prevProc[pid] = winProcCPU{nanos: nanos, at: now}
				}
				var pmc processMemoryCounters
				pmc.CB = uint32(unsafe.Sizeof(pmc))
				r1, _, _ := procGetProcessMemoryInfo.Call(
					uintptr(handle),
					uintptr(unsafe.Pointer(&pmc)),
					uintptr(pmc.CB),
				)
				if r1 != 0 && pmc.WorkingSetSize > 0 {
					info.RSSMB = float64(pmc.WorkingSetSize) / (1024 * 1024)
					info.HasRSS = true
				}
				windows.CloseHandle(handle)
			}
		}
		out = append(out, info)
		if err := windows.Process32Next(snapshot, &entry); err != nil {
			break
		}
	}
	for pid := range ws.prevProc {
		if !seen[pid] {
			delete(ws.prevProc, pid)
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

// KillProcess terminates a Windows process (equivalent to Task Manager's End
// task). The current Zeta Terminal process is protected from self-termination.
func KillProcess(pid int) error {
	if pid <= 0 {
		return fmt.Errorf("invalid process id %d", pid)
	}
	if pid == os.Getpid() {
		return fmt.Errorf("cannot end the current Zeta Terminal process")
	}
	handle, err := windows.OpenProcess(windows.PROCESS_TERMINATE, false, uint32(pid))
	if err != nil {
		return fmt.Errorf("open process %d: %w", pid, err)
	}
	defer windows.CloseHandle(handle)
	if err := windows.TerminateProcess(handle, 1); err != nil {
		return fmt.Errorf("terminate process %d: %w", pid, err)
	}
	return nil
}
