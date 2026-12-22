// SPDX-License-Identifier: Apache-2.0

package i18n

import "time"

// System Info 1.6 page and Resource Manager page additions. Existing keys in
// i18n.go stay untouched; these cover the split pages, locale-aware calendar
// labels, process table columns, and elevation confirmation copy.
const (
	SysinfoTitle                 Key = "sysinfo16.title"
	SysinfoPageSubtitle          Key = "sysinfo16.subtitle"
	SysinfoHostInfo              Key = "sysinfo16.hostInfo"
	SysinfoLoad                  Key = "sysinfo16.load"
	SysinfoHistoryCPU            Key = "sysinfo16.history.cpu"
	SysinfoHistoryMemory         Key = "sysinfo16.history.memory"
	SysinfoHistoryWaiting        Key = "sysinfo16.history.waiting"
	SysinfoHistoryUnavailable    Key = "sysinfo16.history.unavailable"
	SysinfoDateTime              Key = "sysinfo16.dateTime"
	SysinfoShowSeconds           Key = "sysinfo16.showSeconds"
	SysinfoCalendarExpand        Key = "sysinfo16.calendar.expand"
	SysinfoCalendarCollapse      Key = "sysinfo16.calendar.collapse"
	SysinfoRefresh               Key = "sysinfo16.refresh"
	SysinfoCopyValues            Key = "sysinfo16.copyValues"
	SysinfoCopyDateTime          Key = "sysinfo16.copyDateTime"
	SysinfoMonthJan              Key = "sysinfo16.month.jan"
	SysinfoMonthFeb              Key = "sysinfo16.month.feb"
	SysinfoMonthMar              Key = "sysinfo16.month.mar"
	SysinfoMonthApr              Key = "sysinfo16.month.apr"
	SysinfoMonthMay              Key = "sysinfo16.month.may"
	SysinfoMonthJun              Key = "sysinfo16.month.jun"
	SysinfoMonthJul              Key = "sysinfo16.month.jul"
	SysinfoMonthAug              Key = "sysinfo16.month.aug"
	SysinfoMonthSep              Key = "sysinfo16.month.sep"
	SysinfoMonthOct              Key = "sysinfo16.month.oct"
	SysinfoMonthNov              Key = "sysinfo16.month.nov"
	SysinfoMonthDec              Key = "sysinfo16.month.dec"
	SysinfoWeekdaySun            Key = "sysinfo16.weekday.sun"
	SysinfoWeekdayMon            Key = "sysinfo16.weekday.mon"
	SysinfoWeekdayTue            Key = "sysinfo16.weekday.tue"
	SysinfoWeekdayWed            Key = "sysinfo16.weekday.wed"
	SysinfoWeekdayThu            Key = "sysinfo16.weekday.thu"
	SysinfoWeekdayFri            Key = "sysinfo16.weekday.fri"
	SysinfoWeekdaySat            Key = "sysinfo16.weekday.sat"
	SysinfoWeekdayShortSun       Key = "sysinfo16.weekdayShort.sun"
	SysinfoWeekdayShortMon       Key = "sysinfo16.weekdayShort.mon"
	SysinfoWeekdayShortTue       Key = "sysinfo16.weekdayShort.tue"
	SysinfoWeekdayShortWed       Key = "sysinfo16.weekdayShort.wed"
	SysinfoWeekdayShortThu       Key = "sysinfo16.weekdayShort.thu"
	SysinfoWeekdayShortFri       Key = "sysinfo16.weekdayShort.fri"
	SysinfoWeekdayShortSat       Key = "sysinfo16.weekdayShort.sat"
	ResourceManagerTitle         Key = "resourceManager16.title"
	ResourceManagerSubtitle      Key = "resourceManager16.subtitle"
	ProcessPPID                  Key = "process16.ppid"
	ProcessCPUPercent            Key = "process16.cpuPercent"
	ProcessMemoryRSS             Key = "process16.memoryRSS"
	ProcessWaiting               Key = "process16.waiting"
	ProcessPaused                Key = "process16.paused"
	ProcessPauseHint             Key = "process16.pauseHint"
	ProcessSummaryFilteredFormat Key = "process16.summaryFilteredFormat"
	ProcessCopyPID               Key = "process16.copyPID"
	ProcessCopyName              Key = "process16.copyName"
	ProcessCopyRow               Key = "process16.copyRow"
	ProcessCopyTable             Key = "process16.copyTable"
	ProcessProtected             Key = "process16.protected"
	ProcessStateRunning          Key = "process16.state.running"
	ProcessStateSleeping         Key = "process16.state.sleeping"
	ProcessStateDiskSleep        Key = "process16.state.diskSleep"
	ProcessStateZombie           Key = "process16.state.zombie"
	ProcessStateStopped          Key = "process16.state.stopped"
	ProcessStateTracing          Key = "process16.state.tracing"
	ProcessStateIdle             Key = "process16.state.idle"
	ProcessStateDead             Key = "process16.state.dead"
	ProcessStateWakekill         Key = "process16.state.wakekill"
	ProcessStateParked           Key = "process16.state.parked"
	ProcessStateWaking           Key = "process16.state.waking"
	ProcessEndWorking            Key = "process16.endWorking"
	ProcessElevationTitle        Key = "process16.elevation.title"
	ProcessElevationFormat       Key = "process16.elevation.format"
	ProcessElevationCommandLabel Key = "process16.elevation.commandLabel"
	ProcessElevationNote         Key = "process16.elevation.note"
	ProcessElevationConfirm      Key = "process16.elevation.confirm"
	ProcessElevationWorking      Key = "process16.elevation.working"
	ProcessElevationFailed       Key = "process16.elevation.failed"
	ProcessElevationUnsupported  Key = "process16.elevation.unsupported"
	ProcessElevationNoCommand    Key = "process16.elevation.noCommand"
	SysinfoGPUUsage              Key = "sysinfo16.gpuUsage"
	SysinfoGoProcessMemory       Key = "sysinfo16.goProcessMemory"
)

// SysinfoMonthKey maps a month to its localized name key.
func SysinfoMonthKey(m time.Month) Key {
	switch m {
	case time.January:
		return SysinfoMonthJan
	case time.February:
		return SysinfoMonthFeb
	case time.March:
		return SysinfoMonthMar
	case time.April:
		return SysinfoMonthApr
	case time.May:
		return SysinfoMonthMay
	case time.June:
		return SysinfoMonthJun
	case time.July:
		return SysinfoMonthJul
	case time.August:
		return SysinfoMonthAug
	case time.September:
		return SysinfoMonthSep
	case time.October:
		return SysinfoMonthOct
	case time.November:
		return SysinfoMonthNov
	default:
		return SysinfoMonthDec
	}
}

// SysinfoWeekdayKey maps a weekday to its full localized name key.
func SysinfoWeekdayKey(d time.Weekday) Key {
	switch d {
	case time.Monday:
		return SysinfoWeekdayMon
	case time.Tuesday:
		return SysinfoWeekdayTue
	case time.Wednesday:
		return SysinfoWeekdayWed
	case time.Thursday:
		return SysinfoWeekdayThu
	case time.Friday:
		return SysinfoWeekdayFri
	case time.Saturday:
		return SysinfoWeekdaySat
	default:
		return SysinfoWeekdaySun
	}
}

// SysinfoWeekdayShortKey maps a weekday to its short calendar heading key.
func SysinfoWeekdayShortKey(d time.Weekday) Key {
	switch d {
	case time.Monday:
		return SysinfoWeekdayShortMon
	case time.Tuesday:
		return SysinfoWeekdayShortTue
	case time.Wednesday:
		return SysinfoWeekdayShortWed
	case time.Thursday:
		return SysinfoWeekdayShortThu
	case time.Friday:
		return SysinfoWeekdayShortFri
	case time.Saturday:
		return SysinfoWeekdayShortSat
	default:
		return SysinfoWeekdayShortSun
	}
}

func init() {
	register := func(locale string, entries map[Key]string) {
		if catalog[locale] == nil {
			catalog[locale] = map[Key]string{}
		}
		for key, text := range entries {
			catalog[locale][key] = text
		}
	}
	register(LocaleEnglish, map[Key]string{
		SysinfoTitle:                 "System Info",
		SysinfoPageSubtitle:          "Live host, CPU, memory, GPU and clock metrics",
		SysinfoHostInfo:              "Host",
		SysinfoLoad:                  "Load average",
		SysinfoHistoryCPU:            "CPU history",
		SysinfoHistoryMemory:         "Memory history",
		SysinfoHistoryWaiting:        "Collecting history…",
		SysinfoHistoryUnavailable:    "History unavailable",
		SysinfoDateTime:              "Date & time",
		SysinfoShowSeconds:           "Show seconds",
		SysinfoCalendarExpand:        "Expand calendar",
		SysinfoCalendarCollapse:      "Collapse calendar",
		SysinfoRefresh:               "Refresh",
		SysinfoCopyValues:            "Copy values",
		SysinfoCopyDateTime:          "Copy date & time",
		SysinfoMonthJan:              "January",
		SysinfoMonthFeb:              "February",
		SysinfoMonthMar:              "March",
		SysinfoMonthApr:              "April",
		SysinfoMonthMay:              "May",
		SysinfoMonthJun:              "June",
		SysinfoMonthJul:              "July",
		SysinfoMonthAug:              "August",
		SysinfoMonthSep:              "September",
		SysinfoMonthOct:              "October",
		SysinfoMonthNov:              "November",
		SysinfoMonthDec:              "December",
		SysinfoWeekdaySun:            "Sunday",
		SysinfoWeekdayMon:            "Monday",
		SysinfoWeekdayTue:            "Tuesday",
		SysinfoWeekdayWed:            "Wednesday",
		SysinfoWeekdayThu:            "Thursday",
		SysinfoWeekdayFri:            "Friday",
		SysinfoWeekdaySat:            "Saturday",
		SysinfoWeekdayShortSun:       "Su",
		SysinfoWeekdayShortMon:       "Mo",
		SysinfoWeekdayShortTue:       "Tu",
		SysinfoWeekdayShortWed:       "We",
		SysinfoWeekdayShortThu:       "Th",
		SysinfoWeekdayShortFri:       "Fr",
		SysinfoWeekdayShortSat:       "Sa",
		ResourceManagerTitle:         "Resource Manager",
		ResourceManagerSubtitle:      "Local processes, sortable and filterable — hold Ctrl to pause",
		ProcessPPID:                  "PPID",
		ProcessCPUPercent:            "CPU %",
		ProcessMemoryRSS:             "Memory (RSS)",
		ProcessWaiting:               "Collecting processes…",
		ProcessPaused:                "Paused — release Ctrl to resume",
		ProcessPauseHint:             "Hold Ctrl to pause",
		ProcessSummaryFilteredFormat: "Showing %d of %d processes · CPU %s · Memory %s",
		ProcessCopyPID:               "Copy PID",
		ProcessCopyName:              "Copy name",
		ProcessCopyRow:               "Copy row",
		ProcessCopyTable:             "Copy process list",
		ProcessProtected:             "The current Zeta Terminal process cannot be ended.",
		ProcessStateRunning:          "Running",
		ProcessStateSleeping:         "Sleeping",
		ProcessStateDiskSleep:        "Disk sleep",
		ProcessStateZombie:           "Zombie",
		ProcessStateStopped:          "Stopped",
		ProcessStateTracing:          "Tracing stop",
		ProcessStateIdle:             "Idle",
		ProcessStateDead:             "Dead",
		ProcessStateWakekill:         "Wakekill",
		ProcessStateParked:           "Parked",
		ProcessStateWaking:           "Waking",
		ProcessEndWorking:            "Ending process…",
		ProcessElevationTitle:        "Administrator permission required",
		ProcessElevationFormat:       "Ending %s (PID %d) requires elevated permissions.",
		ProcessElevationCommandLabel: "Command",
		ProcessElevationNote:         "Only this command runs elevated. Zeta Terminal stays unprivileged and never stores credentials.",
		ProcessElevationConfirm:      "Request elevation",
		ProcessElevationWorking:      "Waiting for elevation…",
		ProcessElevationFailed:       "Could not request elevation: %s",
		ProcessElevationUnsupported:  "Elevation is not supported on this platform: %s",
		ProcessElevationNoCommand:    "No elevation command is prepared for this process.",
		SysinfoGPUUsage:              "GPU usage",
		SysinfoGoProcessMemory:       "Go process memory",
	})
	register(LocaleChinese, map[Key]string{
		SysinfoTitle:                 "系统信息",
		SysinfoPageSubtitle:          "实时主机、CPU、内存、GPU 与时钟指标",
		SysinfoHostInfo:              "主机",
		SysinfoLoad:                  "平均负载",
		SysinfoHistoryCPU:            "CPU 历史",
		SysinfoHistoryMemory:         "内存历史",
		SysinfoHistoryWaiting:        "正在采集历史数据…",
		SysinfoHistoryUnavailable:    "历史数据不可用",
		SysinfoDateTime:              "日期与时间",
		SysinfoShowSeconds:           "显示秒",
		SysinfoCalendarExpand:        "展开日历",
		SysinfoCalendarCollapse:      "折叠日历",
		SysinfoRefresh:               "刷新",
		SysinfoCopyValues:            "复制数值",
		SysinfoCopyDateTime:          "复制日期与时间",
		SysinfoMonthJan:              "1月",
		SysinfoMonthFeb:              "2月",
		SysinfoMonthMar:              "3月",
		SysinfoMonthApr:              "4月",
		SysinfoMonthMay:              "5月",
		SysinfoMonthJun:              "6月",
		SysinfoMonthJul:              "7月",
		SysinfoMonthAug:              "8月",
		SysinfoMonthSep:              "9月",
		SysinfoMonthOct:              "10月",
		SysinfoMonthNov:              "11月",
		SysinfoMonthDec:              "12月",
		SysinfoWeekdaySun:            "星期日",
		SysinfoWeekdayMon:            "星期一",
		SysinfoWeekdayTue:            "星期二",
		SysinfoWeekdayWed:            "星期三",
		SysinfoWeekdayThu:            "星期四",
		SysinfoWeekdayFri:            "星期五",
		SysinfoWeekdaySat:            "星期六",
		SysinfoWeekdayShortSun:       "日",
		SysinfoWeekdayShortMon:       "一",
		SysinfoWeekdayShortTue:       "二",
		SysinfoWeekdayShortWed:       "三",
		SysinfoWeekdayShortThu:       "四",
		SysinfoWeekdayShortFri:       "五",
		SysinfoWeekdayShortSat:       "六",
		ResourceManagerTitle:         "资源管理器",
		ResourceManagerSubtitle:      "本地进程，可排序与筛选 — 按住 Ctrl 暂停",
		ProcessPPID:                  "PPID",
		ProcessCPUPercent:            "CPU %",
		ProcessMemoryRSS:             "内存 (RSS)",
		ProcessWaiting:               "正在采集进程…",
		ProcessPaused:                "已暂停 — 松开 Ctrl 继续",
		ProcessPauseHint:             "按住 Ctrl 暂停",
		ProcessSummaryFilteredFormat: "显示 %d / %d 个进程 · CPU %s · 内存 %s",
		ProcessCopyPID:               "复制 PID",
		ProcessCopyName:              "复制名称",
		ProcessCopyRow:               "复制行",
		ProcessCopyTable:             "复制进程列表",
		ProcessProtected:             "当前 Zeta 终端进程无法结束。",
		ProcessStateRunning:          "运行中",
		ProcessStateSleeping:         "睡眠中",
		ProcessStateDiskSleep:        "磁盘等待",
		ProcessStateZombie:           "僵尸",
		ProcessStateStopped:          "已停止",
		ProcessStateTracing:          "跟踪停止",
		ProcessStateIdle:             "空闲",
		ProcessStateDead:             "已终止",
		ProcessStateWakekill:         "唤醒等待",
		ProcessStateParked:           "已挂起",
		ProcessStateWaking:           "唤醒中",
		ProcessEndWorking:            "正在结束进程…",
		ProcessElevationTitle:        "需要管理员权限",
		ProcessElevationFormat:       "结束 %s（PID %d）需要提升权限。",
		ProcessElevationCommandLabel: "命令",
		ProcessElevationNote:         "仅以提升权限运行此命令。Zeta 终端保持普通权限，且不会保存任何凭据。",
		ProcessElevationConfirm:      "请求提权",
		ProcessElevationWorking:      "正在等待提权…",
		ProcessElevationFailed:       "无法请求提权：%s",
		ProcessElevationUnsupported:  "当前平台不支持提权：%s",
		ProcessElevationNoCommand:    "尚未为此进程准备提权命令。",
		SysinfoGPUUsage:              "GPU 使用率",
		SysinfoGoProcessMemory:       "Go 进程内存",
	})
}
