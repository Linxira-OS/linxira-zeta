// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys for the per-terminal resource hover panel and hard-limit editor. They
// are additive: the panel and its status text are localized with the rest of
// the native shell, and an empty resource mode is described as unreported
// rather than as unlimited.
const (
	ResourcePanelTitleFormat       Key = "resource18.panelTitleFormat"
	ResourceScopeTab               Key = "resource18.scopeTab"
	ResourceScopePaneTab           Key = "resource18.scopePaneTab"
	ResourceInactiveTab            Key = "resource18.inactiveTab"
	ResourceNoTerminal             Key = "resource18.noTerminal"
	ResourceConnecting             Key = "resource18.connecting"
	ResourceSomeConnecting         Key = "resource18.someConnecting"
	ResourceWaitingSample          Key = "resource18.waitingSample"
	ResourceUnavailable            Key = "resource18.unavailable"
	ResourcePartialData            Key = "resource18.partialData"
	ResourceNoShellPID             Key = "resource18.noShellPID"
	ResourceNoTree                 Key = "resource18.noTree"
	ResourceProcessCountFormat     Key = "resource18.processCountFormat"
	ResourceTopProcesses           Key = "resource18.topProcesses"
	ResourceCPU                    Key = "resource18.cpu"
	ResourceMemory                 Key = "resource18.memory"
	ResourceProcess                Key = "resource18.process"
	ResourceCurrentFormat          Key = "resource18.currentFormat"
	ResourceModeFormat             Key = "resource18.modeFormat"
	ResourceModeSystemd            Key = "resource18.mode.systemd"
	ResourceModeWindows            Key = "resource18.mode.windows"
	ResourceModeUnsupported        Key = "resource18.mode.unsupported"
	ResourceModeNone               Key = "resource18.mode.none"
	ResourceUnlimited              Key = "resource18.unlimited"
	ResourceCPULimitFormat         Key = "resource18.cpuLimitFormat"
	ResourceMemoryLimitFormat      Key = "resource18.memoryLimitFormat"
	ResourceLimits                 Key = "resource18.limits"
	ResourceLimitTargetFormat      Key = "resource18.limitTargetFormat"
	ResourceNoLimitTarget          Key = "resource18.noLimitTarget"
	ResourceCPUcores               Key = "resource18.cpuCores"
	ResourceMemoryMB               Key = "resource18.memoryMB"
	ResourceUnlimitedHint          Key = "resource18.unlimitedHint"
	ResourceApply                  Key = "resource18.apply"
	ResourceApplying               Key = "resource18.applying"
	ResourceApplyDisabledStatus    Key = "resource18.applyDisabledStatus"
	ResourceApplyUnsupported       Key = "resource18.applyUnsupported"
	ResourceAppliedFormat          Key = "resource18.appliedFormat"
	ResourceApplyAccepted          Key = "resource18.applyAccepted"
	ResourceApplyErrorFormat       Key = "resource18.applyErrorFormat"
	ResourceInvalidCPU             Key = "resource18.invalidCPU"
	ResourceInvalidMemory          Key = "resource18.invalidMemory"
	ResourceRestartRequired        Key = "resource18.restartRequired"
	ResourceRestartRequiredNotice  Key = "resource18.restartRequiredNotice"
	ResourceUnsupportedErrorFormat Key = "resource18.unsupportedErrorFormat"
	ResourceUnsupportedReason      Key = "resource18.unsupportedReason"
	ResourceCurrentUnknown         Key = "resource18.currentUnknown"
	ResourceNotEnforced            Key = "resource18.notEnforced"
	ResourceCPUUnavailable         Key = "resource18.cpuUnavailable"
	ResourceControllerErrorFormat  Key = "resource18.controllerErrorFormat"
)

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
		ResourcePanelTitleFormat:       "Resource usage — %s",
		ResourceScopeTab:               "Terminal process trees in this tab",
		ResourceScopePaneTab:           "Terminal process tree in this pane tab",
		ResourceInactiveTab:            "Switch to this tab to inspect its terminal process trees.",
		ResourceNoTerminal:             "No local terminal in this tab.",
		ResourceConnecting:             "Connecting to the terminal controller…",
		ResourceSomeConnecting:         "Some terminal controllers are still connecting.",
		ResourceWaitingSample:          "Waiting for a system sample…",
		ResourceUnavailable:            "Resource data unavailable",
		ResourcePartialData:            "Some processes report no CPU or memory reading; totals cover reported values only.",
		ResourceNoShellPID:             "No shell process is reported yet (the terminal may still be starting or remote).",
		ResourceNoTree:                 "No live process tree was found for this terminal.",
		ResourceProcessCountFormat:     "%d processes",
		ResourceTopProcesses:           "Top processes",
		ResourceCPU:                    "CPU",
		ResourceMemory:                 "Memory",
		ResourceProcess:                "Process",
		ResourceCurrentFormat:          "Current: %s",
		ResourceModeFormat:             "Mode: %s",
		ResourceModeSystemd:            "systemd user scope",
		ResourceModeWindows:            "Windows Job Object",
		ResourceModeUnsupported:        "Unsupported",
		ResourceModeNone:               "No resource scope reported",
		ResourceUnlimited:              "Unlimited",
		ResourceCPULimitFormat:         "%s CPU",
		ResourceMemoryLimitFormat:      "%s MB",
		ResourceLimits:                 "Limits",
		ResourceLimitTargetFormat:      "Applies to: %s",
		ResourceNoLimitTarget:          "No terminal block is available for limits.",
		ResourceCPUcores:               "CPU cores",
		ResourceMemoryMB:               "Memory (MB)",
		ResourceUnlimitedHint:          "0 = unlimited",
		ResourceApply:                  "Apply",
		ResourceApplying:               "Applying…",
		ResourceApplyDisabledStatus:    "Controller status is not available yet.",
		ResourceApplyUnsupported:       "Hard limits are unsupported here.",
		ResourceAppliedFormat:          "Applied: %s",
		ResourceApplyAccepted:          "Limit request accepted; waiting for the controller status.",
		ResourceApplyErrorFormat:       "Could not apply limits: %s",
		ResourceInvalidCPU:             "Enter a non-negative number of CPU cores.",
		ResourceInvalidMemory:          "Enter a non-negative whole number of memory MB.",
		ResourceRestartRequired:        "Restart required",
		ResourceRestartRequiredNotice:  "Restart this terminal to apply the new limits.",
		ResourceUnsupportedErrorFormat: "Hard limits are not supported: %s",
		ResourceUnsupportedReason:      "This platform or connection cannot enforce hard CPU/memory limits.",
		ResourceCurrentUnknown:         "No enforced limits reported",
		ResourceNotEnforced:            "Not enforced",
		ResourceCPUUnavailable:         "Unavailable",
		ResourceControllerErrorFormat:  "Controller: %s",
	})
	register(LocaleChinese, map[Key]string{
		ResourcePanelTitleFormat:       "资源使用 — %s",
		ResourceScopeTab:               "此标签页中的终端进程树",
		ResourceScopePaneTab:           "此窗格标签中的终端进程树",
		ResourceInactiveTab:            "切换到此标签页后即可查看其终端进程树。",
		ResourceNoTerminal:             "此标签页中没有本地终端。",
		ResourceConnecting:             "正在连接终端控制器…",
		ResourceSomeConnecting:         "部分终端控制器仍在连接。",
		ResourceWaitingSample:          "正在等待系统采样…",
		ResourceUnavailable:            "资源数据不可用",
		ResourcePartialData:            "部分进程未报告 CPU 或内存读数，总计仅包含已报告的值。",
		ResourceNoShellPID:             "尚未报告 shell 进程（终端可能仍在启动或为远程连接）。",
		ResourceNoTree:                 "未找到此终端的活动进程树。",
		ResourceProcessCountFormat:     "%d 个进程",
		ResourceTopProcesses:           "进程排行",
		ResourceCPU:                    "CPU",
		ResourceMemory:                 "内存",
		ResourceProcess:                "进程",
		ResourceCurrentFormat:          "当前：%s",
		ResourceModeFormat:             "模式：%s",
		ResourceModeSystemd:            "systemd 用户作用域",
		ResourceModeWindows:            "Windows 作业对象",
		ResourceModeUnsupported:        "不支持",
		ResourceModeNone:               "未报告资源作用域",
		ResourceUnlimited:              "无限制",
		ResourceCPULimitFormat:         "%s 核 CPU",
		ResourceMemoryLimitFormat:      "%s MB",
		ResourceLimits:                 "限制",
		ResourceLimitTargetFormat:      "应用于：%s",
		ResourceNoLimitTarget:          "没有可用于限制的终端块。",
		ResourceCPUcores:               "CPU 核数",
		ResourceMemoryMB:               "内存 (MB)",
		ResourceUnlimitedHint:          "0 = 无限制",
		ResourceApply:                  "应用",
		ResourceApplying:               "正在应用…",
		ResourceApplyDisabledStatus:    "控制器状态尚不可用。",
		ResourceApplyUnsupported:       "此处不支持硬性限制。",
		ResourceAppliedFormat:          "已应用：%s",
		ResourceApplyAccepted:          "限制请求已接受，正在等待控制器状态。",
		ResourceApplyErrorFormat:       "无法应用限制：%s",
		ResourceInvalidCPU:             "请输入非负的 CPU 核数。",
		ResourceInvalidMemory:          "请输入非负的整数内存 MB。",
		ResourceRestartRequired:        "需要重启",
		ResourceRestartRequiredNotice:  "重启此终端后新限制才会生效。",
		ResourceUnsupportedErrorFormat: "不支持硬性限制：%s",
		ResourceUnsupportedReason:      "当前平台或连接无法强制执行硬性 CPU/内存限制。",
		ResourceCurrentUnknown:         "未报告已强制执行限制",
		ResourceNotEnforced:            "未强制执行",
		ResourceCPUUnavailable:         "不可用",
		ResourceControllerErrorFormat:  "控制器：%s",
	})
}
