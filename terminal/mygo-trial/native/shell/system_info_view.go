// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/sysmon"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

type sysInfoPrefs struct {
	ShowSeconds               bool `json:"showSeconds"`
	ShowUnavailableGpuSensors bool `json:"showUnavailableGpuSensors,omitempty"`
}

type sysInfoState struct {
	showSeconds            *ui.Signal[bool]
	showUnavailableSensors *ui.Signal[bool]
	calendarOpen           *ui.Signal[bool]
	clockTick              *ui.Signal[int]
	coreView               *ui.Signal[int]
}

var sysInfoStates sync.Map // *App -> *sysInfoState

func sysInfoPrefsPath(storageDir string) string {
	storageDir = strings.TrimSpace(storageDir)
	if storageDir == "" {
		return ""
	}
	return filepath.Join(storageDir, "state", "sysinfo.json")
}

func readSysInfoPrefs(path string) sysInfoPrefs {
	if path == "" {
		return sysInfoPrefs{}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return sysInfoPrefs{}
	}
	var prefs sysInfoPrefs
	if json.Unmarshal(data, &prefs) != nil {
		return sysInfoPrefs{}
	}
	return prefs
}

func writeSysInfoPrefs(path string, prefs sysInfoPrefs) error {
	if path == "" {
		return nil
	}
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func newSysInfoState(storageDir string) *sysInfoState {
	prefs := readSysInfoPrefs(sysInfoPrefsPath(storageDir))
	return &sysInfoState{
		showSeconds:            ui.NewSignal(prefs.ShowSeconds),
		showUnavailableSensors: ui.NewSignal(prefs.ShowUnavailableGpuSensors),
		calendarOpen:           ui.NewSignal(true),
		clockTick:              ui.NewSignal(0),
		coreView:               ui.NewSignal(0),
	}
}

func (a *App) sysInfoState() *sysInfoState {
	if value, ok := sysInfoStates.Load(a); ok {
		return value.(*sysInfoState)
	}
	state := newSysInfoState(a.StorageDir)
	actual, _ := sysInfoStates.LoadOrStore(a, state)
	return actual.(*sysInfoState)
}

func (a *App) saveSysInfoPrefs(st *sysInfoState) {
	prefs := sysInfoPrefs{}
	if st != nil {
		prefs.ShowSeconds = st.showSeconds.Peek()
		prefs.ShowUnavailableGpuSensors = st.showUnavailableSensors.Peek()
	}
	_ = writeSysInfoPrefs(sysInfoPrefsPath(a.StorageDir), prefs)
}

func (a *App) saveSysInfoShowSeconds(v bool) {
	st := a.sysInfoState()
	if st == nil {
		return
	}
	st.showSeconds.Set(v)
	a.saveSysInfoPrefs(st)
}

func (a *App) toggleSysInfoShowSeconds(st *sysInfoState) {
	v := !st.showSeconds.Peek()
	st.showSeconds.Set(v)
	a.saveSysInfoPrefs(st)
}

func (a *App) toggleSysInfoShowUnavailableSensors(st *sysInfoState) {
	if st == nil {
		return
	}
	st.showUnavailableSensors.Set(!st.showUnavailableSensors.Peek())
	a.saveSysInfoPrefs(st)
}

func (a *App) startSysInfoClock(st *sysInfoState) {
	c := currentUI()
	if c == nil {
		return
	}
	var cancel func()
	var tick func()
	tick = func() {
		cancel = c.After(time.Second, func() {
			st.clockTick.Set(st.clockTick.Peek() + 1)
			tick()
		})
	}
	tick()
	ui.OnCleanup(func() {
		if cancel != nil {
			cancel()
		}
	})
}

func sysInfoCardStyle() s.Attr {
	return s.Of(
		s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Gap(theme.SpaceSM), s.Align(s.Stretch), s.MinWidth(s.Px(0)),
	)
}

func (a *App) renderSystemInfoBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.SysinfoTitle)
	}
	a.ensurePerformanceSampler()
	st := a.sysInfoState()
	a.startSysInfoClock(st)

	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.SysinfoPageSubtitle))
		scroll := ui.ScrollView().Style(
			s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)), s.MinWidth(s.Px(0)),
		)
		scroll.Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.MaxWidth(s.Px(1100)),
				s.Padding(theme.SpaceLG, theme.SpaceXL), s.Gap(theme.SpaceMD),
				s.Align(s.Stretch), s.MinWidth(s.Px(0)),
			).Children(func() {
				a.renderSystemInfoStatus()
				a.renderSystemInfoMetrics()
				a.renderSystemInfoCalendar(st)
				a.renderSystemInfoHistory()
				a.renderSystemInfoCores()
				a.renderSystemInfoHost()
				a.renderSystemInfoGPUDetails()
			})
		})
		// Menu on the scroll surface covers every metric/graph/text child
		// that does not bring its own (the calendar card does).
		scroll.ContextMenu(func(m *ui.Menu) {
			widgets.StyleMenu(m)
			m.Item(a.t(i18n.SysinfoRefresh)).Icon(widgets.MenuIconFor(widgets.Icons.Reload)).OnClick(a.samplePerformanceNow)
			m.Item(a.t(i18n.SysinfoShowUnavailableSensors)).Icon(widgets.MenuIconFor(widgets.Icons.Eye)).Checked(st.showUnavailableSensors.Peek()).OnClick(func() {
				a.toggleSysInfoShowUnavailableSensors(st)
			})
			m.Separator()
			m.Item(a.t(i18n.SysinfoCopyValues)).Icon(widgets.MenuIconFor(widgets.Icons.Copy)).OnClick(func() {
				a.copyText(a.systemInfoCopyText())
			})
		})
	})
}

func (a *App) renderSystemInfoStatus() {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		st := a.sysInfoState()
		showSeconds := st.showSeconds.Get()
		snap, ready := a.performanceOverview()
		if !ready {
			ui.Text(a.t(i18n.SysinfoWaiting)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			return
		}
		if snap.TS > 0 {
			ui.Text(a.tf(i18n.SysinfoUpdatedFormat, formatLocalTime(time.UnixMilli(snap.TS), showSeconds))).
				Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
	})
}

func systemInfoPrimaryGPU(snap sysmon.Snapshot) *sysmon.GPU {
	for i := range snap.GPUs {
		if strings.TrimSpace(snap.GPUs[i].Name) != "" {
			return &snap.GPUs[i]
		}
	}
	if len(snap.GPUs) > 0 {
		return &snap.GPUs[0]
	}
	return nil
}

func systemInfoPrimaryFan(snap sysmon.Snapshot) (rpm int, name string, ok bool) {
	for _, fan := range snap.Fans {
		if fan.RPM > 0 {
			return fan.RPM, strings.TrimSpace(fan.Name), true
		}
	}
	return 0, "", false
}

func (a *App) renderSystemInfoMetrics() {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		st := a.sysInfoState()
		showUnavailable := st.showUnavailableSensors.Get()
		snap, _ := a.performanceOverview()
		unavailable := a.t(i18n.SysinfoUnavailable)

		cpuValue, cpuDetail := unavailable, ""
		if snap.CPU.HasUsage {
			cpuValue = fmt.Sprintf("%.0f%%", snap.CPU.Usage)
		}
		cores := runtime.NumCPU()
		if len(snap.CPU.Cores) > 0 {
			cores = len(snap.CPU.Cores)
		}
		if cores > 0 {
			if snap.CPU.TopologyKnown && snap.CPU.PhysicalCores > 0 {
				cpuDetail = a.tf(i18n.SysinfoCoresFormat, snap.CPU.PhysicalCores)
				if snap.CPU.SMT {
					cpuDetail = a.tf(i18n.SysinfoThreadsFormat, snap.CPU.PhysicalCores, cores)
				}
			} else {
				cpuDetail = a.tf(i18n.SysinfoCoresFormat, cores)
			}
		}

		memValue, memDetail := unavailable, ""
		if snap.Memory.Has && snap.Memory.TotalGB > 0 {
			memValue = fmt.Sprintf("%.0f%%", snap.Memory.UsedGB/snap.Memory.TotalGB*100)
			memDetail = fmt.Sprintf("%.1f / %.1f GB", snap.Memory.UsedGB, snap.Memory.TotalGB)
		}

		gpuName, gpuValue, gpuDetail := unavailable, unavailable, unavailable
		primary := systemInfoPrimaryGPU(snap)
		if primary != nil {
			gpuName = strings.TrimSpace(primary.Name)
			if gpuName == "" {
				gpuName = unavailable
			}
			gpuDetail = gpuName
			if primary.HasUsage {
				gpuValue = fmt.Sprintf("%.0f%%", primary.Usage)
			}
		}

		vramValue, vramDetail := unavailable, unavailable
		if primary != nil && primary.HasVRAM && primary.VRAMTotal > 0 {
			vramValue = fmt.Sprintf("%.1f / %.1f GB", primary.VRAMUsed, primary.VRAMTotal)
			vramDetail = fmt.Sprintf("%.0f%% %s", primary.VRAMUsed/primary.VRAMTotal*100, gpuName)
		} else if primary != nil {
			vramDetail = gpuName
		}

		fanValue, fanDetail := unavailable, unavailable
		hasFan := false
		if primary != nil && primary.HasFan && primary.FanRPM > 0 {
			fanValue = a.tf(i18n.SysinfoFanRPMFormat, primary.FanRPM)
			fanDetail = gpuName
			hasFan = true
		} else if rpm, name, ok := systemInfoPrimaryFan(snap); ok {
			fanValue = a.tf(i18n.SysinfoFanRPMFormat, rpm)
			fanDetail = name
			if strings.TrimSpace(fanDetail) == "" {
				fanDetail = a.t(i18n.SysinfoFan)
			}
			hasFan = true
		}

		tempValue, tempDetail := unavailable, unavailable
		hasTemp := false
		if primary != nil && primary.HasTemp {
			tempValue = fmt.Sprintf("%.0f°C", primary.TempC)
			tempDetail = gpuName
			hasTemp = true
		}

		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Stretch),
			s.Gap(theme.SpaceMD), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				a.performanceMetricCard(a.t(i18n.SysinfoCPU), cpuValue, cpuDetail)
			})
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				a.performanceMetricCard(a.t(i18n.SysinfoMemory), memValue, memDetail)
			})
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				a.performanceMetricCard(a.t(i18n.SysinfoGPU), gpuValue, gpuDetail)
			})
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Stretch),
			s.Gap(theme.SpaceMD), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
				a.performanceMetricCard(a.t(i18n.SysinfoVRAM), vramValue, vramDetail)
			})
			if hasFan || showUnavailable {
				ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
					a.performanceMetricCard(a.t(i18n.SysinfoFan), fanValue, fanDetail)
				})
			}
			if hasTemp || showUnavailable {
				ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0))).Children(func() {
					a.performanceMetricCard(a.t(i18n.SysinfoTemperature), tempValue, tempDetail)
				})
			}
		})
	})
}

func (a *App) renderSystemInfoHistory() {
	ui.Column().Style(sysInfoCardStyle()).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			widgets.SectionLabel(a.t(i18n.SysinfoHistoryCPU)).Style(s.Grow(1))
			ui.Text(func() string {
				_ = a.perfRev.Get()
				snap, ready := a.performanceOverview()
				if !ready || !snap.CPU.HasUsage {
					return a.t(i18n.SysinfoUnavailable)
				}
				return fmt.Sprintf("%.0f%%", snap.CPU.Usage)
			}).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
		})
		a.renderHistoryGraph(true)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
		).Children(func() {
			widgets.SectionLabel(a.t(i18n.SysinfoHistoryMemory)).Style(s.Grow(1))
			ui.Text(func() string {
				_ = a.perfRev.Get()
				snap, ready := a.performanceOverview()
				if !ready || !snap.Memory.Has || snap.Memory.TotalGB <= 0 {
					return a.t(i18n.SysinfoUnavailable)
				}
				return fmt.Sprintf("%.1f / %.1f GB", snap.Memory.UsedGB, snap.Memory.TotalGB)
			}).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
		})
		a.renderHistoryGraph(false)
	})
}

func (a *App) renderHistoryGraph(cpu bool) {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		_, ready := a.performanceOverview()
		points := a.performanceHistory().Points()
		values := make([]float64, 0, len(points))
		for _, point := range points {
			if cpu {
				if point.HasCPU {
					values = append(values, point.CPUUsage)
				}
				continue
			}
			if point.HasMemory && point.MemoryTotalGB > 0 {
				values = append(values, point.MemoryUsedGB/point.MemoryTotalGB*100)
			}
		}
		if len(values) == 0 {
			msg := a.t(i18n.SysinfoHistoryWaiting)
			if ready {
				msg = a.t(i18n.SysinfoHistoryUnavailable)
			}
			ui.Text(msg).Style(
				s.FontSize(theme.FontXS), muted, s.Wrap(true), s.Padding(theme.SpaceSM, 0),
			)
			return
		}
		label := a.t(i18n.SysinfoHistoryMemory)
		color := s.Palette.Success
		if cpu {
			label = a.t(i18n.SysinfoHistoryCPU)
			color = s.Palette.Accent
		}
		ui.Box().Style(
			s.Width(s.Fill), s.Height(s.Px(96)), s.MinWidth(s.Px(0)),
			s.Radius(theme.RadiusMD), s.Background(theme.InsetBg),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Tooltip(label).Draw(func(p *ui.Painter, r ui.Rect) {
			drawHistoryGraph(p, r, values, 100, color)
		})
	})
}

func drawHistoryGraph(p *ui.Painter, r ui.Rect, values []float64, maxV float64, color s.Color) {
	if p == nil || r.W <= 0 || r.H <= 0 || len(values) == 0 {
		return
	}
	if maxV <= 0 {
		maxV = 100
	}
	const pad float32 = 5
	plot := ui.Rect{
		X: r.X + pad,
		Y: r.Y + pad,
		W: max(r.W-2*pad, 0),
		H: max(r.H-2*pad, 0),
	}
	if plot.W <= 0 || plot.H <= 0 {
		return
	}
	for i := 1; i <= 3; i++ {
		y := plot.Y + plot.H*float32(i)/4
		p.Line(plot.X, y, plot.X+plot.W, y, 1, s.Palette.Border)
	}
	ratio := func(v float64) float32 {
		if v < 0 {
			v = 0
		}
		if v > maxV {
			v = maxV
		}
		return float32(v / maxV)
	}
	if len(values) == 1 {
		x := plot.X + plot.W
		y := plot.Y + plot.H - ratio(values[0])*plot.H
		p.Fill(ui.Rect{X: x - 2, Y: y - 2, W: 4, H: 4}, color, 2)
		return
	}
	step := plot.W / float32(len(values)-1)
	points := make([][2]float32, len(values))
	for i, v := range values {
		points[i] = [2]float32{
			plot.X + float32(i)*step,
			plot.Y + plot.H - ratio(v)*plot.H,
		}
	}
	p.StrokePolyline(points, 2, color)
}

func (a *App) renderSystemInfoCores() {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		st := a.sysInfoState()
		view := st.coreView.Get()
		snap, _ := a.performanceOverview()
		ui.Column().Style(sysInfoCardStyle()).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
			).Children(func() {
				widgets.SectionLabel(a.t(i18n.SysinfoCores)).Style(s.Grow(1))
				if snap.CPU.TopologyKnown {
					ui.Segmented(st.coreView, a.t(i18n.SysinfoViewCores), a.t(i18n.SysinfoViewThreads)).
						Label(a.t(i18n.SysinfoCores)).
						Style(s.Width(s.Px(150)))
				}
				load := fmt.Sprintf("%s: %s", a.t(i18n.SysinfoLoad), a.t(i18n.SysinfoUnavailable))
				if snap.CPU.HasLoad {
					load = fmt.Sprintf("%s: %.2f %.2f %.2f", a.t(i18n.SysinfoLoad), snap.CPU.Load1, snap.CPU.Load5, snap.CPU.Load15)
				}
				ui.Text(load).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			})
			if len(snap.CPU.Cores) == 0 {
				ui.Text(a.t(i18n.SysinfoUnavailable)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
				return
			}
			type entry struct {
				label string
				value float64
			}
			entries := make([]entry, 0, len(snap.CPU.Cores))
			if view == 0 && snap.CPU.TopologyKnown && len(snap.CPU.CoreMap) == len(snap.CPU.Cores) {
				sums := make(map[int]float64)
				counts := make(map[int]int)
				for idx, value := range snap.CPU.Cores {
					core := snap.CPU.CoreMap[idx]
					if core < 0 || value < 0 {
						continue
					}
					sums[core] += value
					counts[core]++
				}
				coreIDs := make([]int, 0, len(sums))
				for core := range sums {
					coreIDs = append(coreIDs, core)
				}
				sort.Ints(coreIDs)
				for _, core := range coreIDs {
					entries = append(entries, entry{
						label: a.tf(i18n.SysinfoCoreFormat, core),
						value: sums[core] / float64(counts[core]),
					})
				}
			} else {
				for idx, value := range snap.CPU.Cores {
					label := a.tf(i18n.SysinfoCoreFormat, idx)
					if view == 1 {
						label = a.tf(i18n.SysinfoThreadFormat, idx)
					}
					entries = append(entries, entry{label: label, value: value})
				}
			}
			for start := 0; start < len(entries); start += 4 {
				end := min(start+4, len(entries))
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
				).Children(func() {
					for idx := start; idx < end; idx++ {
						item := entries[idx]
						ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
							ui.Text(item.label).Style(
								s.FontSize(theme.FontXS), muted, s.SingleLine(true),
							)
							coreValue := a.t(i18n.SysinfoUnavailable)
							ratio := float32(0)
							if item.value >= 0 {
								coreValue = fmt.Sprintf("%.0f%%", item.value)
								ratio = float32(min(max(item.value, 0), 100) / 100)
							}
							ui.Text(coreValue).Style(
								s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
							)
							ui.Box().Style(
								s.Width(s.Fill), s.Height(s.Px(4)), s.Radius(theme.RadiusPill),
								s.Background(s.Palette.Border),
							).Draw(func(p *ui.Painter, r ui.Rect) {
								if ratio <= 0 || r.W <= 0 {
									return
								}
								p.Fill(ui.Rect{X: r.X, Y: r.Y, W: r.W * ratio, H: r.H}, s.Palette.Accent, 2)
							})
						})
					}
				})
			}
		})
	})
}

type hostSystemInfo struct {
	Hostname      string
	HostnameOK    bool
	OS            string
	Arch          string
	LogicalCPUs   int
	ProcessMemory uint64
	Goroutines    int
}

func readHostSystemInfo() hostSystemInfo {
	info := hostSystemInfo{
		OS:          runtime.GOOS,
		Arch:        runtime.GOARCH,
		LogicalCPUs: runtime.NumCPU(),
		Goroutines:  runtime.NumGoroutine(),
	}
	if host, err := os.Hostname(); err == nil && strings.TrimSpace(host) != "" {
		info.Hostname = strings.TrimSpace(host)
		info.HostnameOK = true
	}
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	info.ProcessMemory = ms.Sys
	return info
}

func formatMemoryBytes(bytes uint64) string {
	const (
		mb = 1024 * 1024
		gb = 1024 * mb
	)
	if bytes >= gb {
		return fmt.Sprintf("%.2f GB", float64(bytes)/gb)
	}
	return fmt.Sprintf("%.1f MB", float64(bytes)/mb)
}

func (a *App) renderSystemInfoHost() {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		info := readHostSystemInfo()
		unavailable := a.t(i18n.SysinfoUnavailable)
		hostname := unavailable
		if info.HostnameOK {
			hostname = info.Hostname
		}
		ui.Column().Style(sysInfoCardStyle()).Children(func() {
			widgets.SectionLabel(a.t(i18n.SysinfoHostInfo))
			performanceInfoRow(a.t(i18n.SysinfoHostname), hostname)
			performanceInfoRow(a.t(i18n.SysinfoOS), info.OS)
			performanceInfoRow(a.t(i18n.SysinfoArch), info.Arch)
			performanceInfoRow(a.t(i18n.SysinfoLogicalCPUs), strconv.Itoa(info.LogicalCPUs))
			performanceInfoRow(a.t(i18n.SysinfoGoProcessMemory), formatMemoryBytes(info.ProcessMemory))
			performanceInfoRow(a.t(i18n.SysinfoGoroutines), strconv.Itoa(info.Goroutines))
		})
	})
}

func (a *App) renderSystemInfoCalendar(st *sysInfoState) {
	locale := a.currentLocale()
	card := ui.Column().Style(
		s.Width(s.Fill), s.Radius(theme.RadiusLG), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Align(s.Stretch), s.Overflow(s.Clip), s.MinWidth(s.Px(0)),
	)
	card.Children(func() {
		header := ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Padding(theme.SpaceMD, theme.SpaceLG),
			s.Cursor(s.CursorPointer), s.Hover(s.Background(s.Palette.SurfaceHover)),
			s.MinWidth(s.Px(0)),
		).Role(ui.RoleButton).Label(a.t(i18n.SysinfoDateTime)).OnClick(func() {
			st.calendarOpen.Set(!st.calendarOpen.Peek())
		})
		header.Children(func() {
			ui.Text(func() string {
				if st.calendarOpen.Get() {
					return "▾"
				}
				return "▸"
			}).Style(s.FontSize(theme.FontSM), muted)
			ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
				ui.Text(a.t(i18n.SysinfoDateTime)).Style(
					s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
				)
				ui.Text(func() string {
					_ = st.clockTick.Get()
					return formatLocalDate(sysInfoNow(), locale)
				}).Style(s.FontSize(theme.FontXS), muted, s.SingleLine(true))
			})
			ui.Text(func() string {
				_ = st.clockTick.Get()
				return formatLocalTime(sysInfoNow(), st.showSeconds.Get())
			}).Style(s.FontSize(theme.FontLG), s.FontWeight(s.Semibold), s.SingleLine(true))
		})
		ui.Show(st.calendarOpen, func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Padding(0, theme.SpaceLG, theme.SpaceLG, theme.SpaceLG),
				s.Gap(theme.SpaceSM), s.Align(s.Stretch), s.MinWidth(s.Px(0)),
			).Children(func() {
				ui.DynamicOn(func() string {
					_ = st.clockTick.Get()
					return sysInfoNow().Format("2006-01-02")
				}, func(dayKey string) {
					now := sysInfoNow()
					renderMonthCalendar(now, locale)
				})
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceSM), s.Padding(theme.SpaceTiny, 0),
				).Children(func() {
					ui.Checkbox(st.showSeconds, a.t(i18n.SysinfoShowSeconds)).OnChange(func() {
						a.saveSysInfoShowSeconds(st.showSeconds.Peek())
					})
				})
			})
		})
	})
	card.ContextMenu(func(m *ui.Menu) {
		widgets.StyleMenu(m)
		open := st.calendarOpen.Peek()
		label := a.t(i18n.SysinfoCalendarExpand)
		if open {
			label = a.t(i18n.SysinfoCalendarCollapse)
		}
		m.Item(label).OnClick(func() { st.calendarOpen.Set(!st.calendarOpen.Peek()) })
		m.Item(a.t(i18n.SysinfoShowSeconds)).Checked(st.showSeconds.Peek()).OnClick(func() {
			a.toggleSysInfoShowSeconds(st)
		})
		m.Separator()
		m.Item(a.t(i18n.SysinfoCopyDateTime)).OnClick(func() {
			a.copyText(a.sysInfoDateTimeText(st))
		})
	})
}

func sysInfoNow() time.Time {
	if c := currentUI(); c != nil {
		return ui.Untrack(func() time.Time { return c.Now() })
	}
	return time.Now()
}

func (a *App) sysInfoDateTimeText(st *sysInfoState) string {
	now := sysInfoNow()
	locale := a.currentLocale()
	return formatLocalDate(now, locale) + " " + formatLocalTime(now, st.showSeconds.Peek())
}

func calendarWeekStart(locale string) time.Weekday {
	if i18n.Resolve(locale) == i18n.LocaleChinese {
		return time.Monday
	}
	return time.Sunday
}

type monthCalendarCell struct {
	Day     int
	InMonth bool
	Today   bool
	Date    time.Time
}

// buildMonthCalendarCells builds the weeks shown for t's month. Each row has
// seven cells starting at weekStart; days outside the month are included to
// fill the grid and marked InMonth=false.
func buildMonthCalendarCells(t time.Time, weekStart time.Weekday) [][]monthCalendarCell {
	loc := t.Location()
	now := t.In(loc)
	year, month, _ := now.Date()
	first := time.Date(year, month, 1, 0, 0, 0, 0, loc)
	offset := (int(first.Weekday()) - int(weekStart) + 7) % 7
	nextMonth := time.Date(year, month+1, 1, 0, 0, 0, 0, loc)
	daysInMonth := nextMonth.AddDate(0, 0, -1).Day()
	total := offset + daysInMonth
	weeks := (total + 6) / 7
	start := first.AddDate(0, 0, -offset)
	rows := make([][]monthCalendarCell, 0, weeks)
	todayY, todayM, todayD := now.Date()
	for w := range weeks {
		row := make([]monthCalendarCell, 7)
		for d := range 7 {
			day := start.AddDate(0, 0, w*7+d)
			y, m, dd := day.Date()
			row[d] = monthCalendarCell{
				Day:     dd,
				InMonth: y == year && m == month,
				Today:   y == todayY && m == todayM && dd == todayD,
				Date:    day,
			}
		}
		rows = append(rows, row)
	}
	return rows
}

func formatMonthTitle(year int, month time.Month, locale string) string {
	name := i18n.T(locale, i18n.SysinfoMonthKey(month))
	if i18n.Resolve(locale) == i18n.LocaleChinese {
		return fmt.Sprintf("%d年%s", year, name)
	}
	return fmt.Sprintf("%s %d", name, year)
}

func formatLocalDate(t time.Time, locale string) string {
	month := i18n.T(locale, i18n.SysinfoMonthKey(t.Month()))
	weekday := i18n.T(locale, i18n.SysinfoWeekdayKey(t.Weekday()))
	if i18n.Resolve(locale) == i18n.LocaleChinese {
		return fmt.Sprintf("%d年%s%d日 %s", t.Year(), month, t.Day(), weekday)
	}
	return fmt.Sprintf("%s, %s %d, %d", weekday, month, t.Day(), t.Year())
}

func formatLocalTime(t time.Time, showSeconds bool) string {
	if showSeconds {
		return t.Format("15:04:05")
	}
	return t.Format("15:04")
}

func renderMonthCalendar(now time.Time, locale string) {
	weekStart := calendarWeekStart(locale)
	ui.Column().Style(
		s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceXS),
	).Children(func() {
		ui.Text(formatMonthTitle(now.Year(), now.Month(), locale)).Style(
			s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.TextAlign(s.Center), s.SingleLine(true),
		)
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.MinWidth(s.Px(0)),
		).Children(func() {
			for i := range 7 {
				weekday := time.Weekday((int(weekStart) + i) % 7)
				ui.Text(i18n.T(locale, i18n.SysinfoWeekdayShortKey(weekday))).Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS), muted,
					s.TextAlign(s.Center), s.SingleLine(true),
				)
			}
		})
		for _, week := range buildMonthCalendarCells(now, weekStart) {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center), s.MinWidth(s.Px(0)),
			).Children(func() {
				for _, cell := range week {
					style := s.Of(
						s.Grow(1), s.MinWidth(s.Px(0)), s.Height(s.Px(28)),
						s.Radius(theme.RadiusSM), s.Direction(s.Horizontal),
						s.Align(s.Center), s.Justify(s.Center),
						s.FontSize(theme.FontXS), s.SingleLine(true),
					)
					if !cell.InMonth {
						style = s.Of(style, muted)
					}
					if cell.Today {
						style = s.Of(
							style, s.Background(s.Palette.Accent),
							s.TextColor(s.Palette.AccentText), s.FontWeight(s.Semibold),
						)
					} else {
						style = s.Of(style, s.Hover(s.Background(s.Palette.SurfaceHover)))
					}
					ui.Box().Style(style).Children(func() {
						ui.Text(strconv.Itoa(cell.Day))
					})
				}
			})
		}
	})
}

func (a *App) renderSystemInfoGPUDetails() {
	ui.Dynamic(func() {
		_ = a.perfRev.Get()
		_ = a.locale.Get()
		snap, _ := a.performanceOverview()
		unavailable := a.t(i18n.SysinfoUnavailable)
		if len(snap.GPUs) > 1 {
			ui.Column().Style(sysInfoCardStyle()).Children(func() {
				widgets.SectionLabel(a.t(i18n.SysinfoGPU))
				for _, gpu := range snap.GPUs {
					name := strings.TrimSpace(gpu.Name)
					if name == "" {
						name = unavailable
					}
					usage := unavailable
					if gpu.HasUsage {
						usage = fmt.Sprintf("%.0f%%", gpu.Usage)
					}
					performanceInfoRow(name, usage)
					if gpu.HasVRAM && gpu.VRAMTotal > 0 {
						performanceInfoRow(a.t(i18n.SysinfoVRAM), fmt.Sprintf("%.1f / %.1f GB", gpu.VRAMUsed, gpu.VRAMTotal))
					} else {
						performanceInfoRow(a.t(i18n.SysinfoVRAM), unavailable)
					}
					extra := make([]string, 0, 2)
					if gpu.HasTemp {
						extra = append(extra, fmt.Sprintf("%.0f°C", gpu.TempC))
					} else {
						extra = append(extra, unavailable)
					}
					if gpu.HasFan && gpu.FanRPM > 0 {
						extra = append(extra, a.tf(i18n.SysinfoFanRPMFormat, gpu.FanRPM))
					}
					performanceInfoRow(a.t(i18n.SysinfoTemperature), strings.Join(extra, " · "))
				}
			})
		}
		if len(snap.Fans) > 0 {
			ui.Column().Style(sysInfoCardStyle()).Children(func() {
				widgets.SectionLabel(a.t(i18n.SysinfoFan))
				for _, fan := range snap.Fans {
					name := strings.TrimSpace(fan.Name)
					if name == "" {
						name = a.t(i18n.SysinfoFan)
					}
					performanceInfoRow(name, a.tf(i18n.SysinfoFanRPMFormat, fan.RPM))
				}
			})
		}
	})
}

func (a *App) systemInfoCopyText() string {
	locale := a.currentLocale()
	snap, ready := a.performanceOverview()
	host := readHostSystemInfo()
	unavailable := i18n.T(locale, i18n.SysinfoUnavailable)
	line := func(label, value string) string { return label + ": " + value }
	lines := []string{i18n.T(locale, i18n.SysinfoTitle)}
	hostname := unavailable
	if host.HostnameOK {
		hostname = host.Hostname
	}
	lines = append(lines,
		line(i18n.T(locale, i18n.SysinfoHostname), hostname),
		line(i18n.T(locale, i18n.SysinfoOS), host.OS),
		line(i18n.T(locale, i18n.SysinfoArch), host.Arch),
		line(i18n.T(locale, i18n.SysinfoLogicalCPUs), strconv.Itoa(host.LogicalCPUs)),
	)

	cpu := unavailable
	if ready && snap.CPU.HasUsage {
		cpu = fmt.Sprintf("%.0f%%", snap.CPU.Usage)
	}
	cores := runtime.NumCPU()
	if len(snap.CPU.Cores) > 0 {
		cores = len(snap.CPU.Cores)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoCPU), fmt.Sprintf("%s (%s)", cpu, i18n.Tf(locale, i18n.SysinfoCoresFormat, cores))))
	load := unavailable
	if ready && snap.CPU.HasLoad {
		load = i18n.Tf(locale, i18n.SysinfoLoadFormat, snap.CPU.Load1, snap.CPU.Load5, snap.CPU.Load15)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoLoad), load))

	memory := unavailable
	if ready && snap.Memory.Has && snap.Memory.TotalGB > 0 {
		memory = fmt.Sprintf("%.1f / %.1f GB (%.0f%%)", snap.Memory.UsedGB, snap.Memory.TotalGB, snap.Memory.UsedGB/snap.Memory.TotalGB*100)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoMemory), memory))

	primary := systemInfoPrimaryGPU(snap)
	gpuName := unavailable
	if primary != nil && strings.TrimSpace(primary.Name) != "" {
		gpuName = strings.TrimSpace(primary.Name)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoGPU), gpuName))
	gpuUsage := unavailable
	if primary != nil && primary.HasUsage {
		gpuUsage = fmt.Sprintf("%.0f%%", primary.Usage)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoGPUUsage), gpuUsage))
	vram := unavailable
	if primary != nil && primary.HasVRAM && primary.VRAMTotal > 0 {
		vram = fmt.Sprintf("%.1f / %.1f GB", primary.VRAMUsed, primary.VRAMTotal)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoVRAM), vram))
	temp := unavailable
	if primary != nil && primary.HasTemp {
		temp = fmt.Sprintf("%.0f°C", primary.TempC)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoTemperature), temp))
	fan := unavailable
	if primary != nil && primary.HasFan && primary.FanRPM > 0 {
		fan = i18n.Tf(locale, i18n.SysinfoFanRPMFormat, primary.FanRPM)
	} else if rpm, _, ok := systemInfoPrimaryFan(snap); ok {
		fan = i18n.Tf(locale, i18n.SysinfoFanRPMFormat, rpm)
	}
	lines = append(lines, line(i18n.T(locale, i18n.SysinfoFan), fan))
	if ready && snap.TS > 0 {
		lines = append(lines, i18n.Tf(locale, i18n.SysinfoUpdatedFormat, time.UnixMilli(snap.TS).Format("2006-01-02 15:04:05")))
	} else if !ready {
		lines = append(lines, i18n.T(locale, i18n.SysinfoWaiting))
	}
	lines = append(lines,
		line(i18n.T(locale, i18n.SysinfoGoProcessMemory), formatMemoryBytes(host.ProcessMemory)),
		line(i18n.T(locale, i18n.SysinfoGoroutines), strconv.Itoa(host.Goroutines)),
	)
	return strings.Join(lines, "\n")
}
