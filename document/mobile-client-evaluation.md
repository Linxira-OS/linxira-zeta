# 手机客户端评估：DSH Go 与 Zeta 的竞争面

> 状态：调查记录，不是实施计划。手机端是否做、何时做、用哪种客户端形态，均待决策。
> 调查日期：2026-11-29。
> 调查范围：仓库、用户指南、Release 元数据与架构文档；未安装 APK 做真机复现。

## 1. 对象校准

用户给出的 `lxsfful/dsh-go` 是 fork/镜像（约 181 stars，最后推送 2026-11-03）。
真实上游是 `ccch1mneyyy/dsh-Go`（约 34k stars，2026-11-29 仍在更新）。两者内容同源，
但 fork 快照缺少上游后续的 iOS/鸿蒙进展。本文以上游为准。

上游最新 Release（v1.4.1，2026-11-27）：

| 资产 | 大小 | 说明 |
|---|---:|---|
| `dsh-go-1.4.1-arm64.apk` | 233,442,996 B（约 233 MB） | Android 8+，侧载，不是 Google Play 构建 |
| `dsh-go-1.4.1-ios-unsigned.ipa` | 129,673,089 B | 未签名开发产物；官方口径仍是 iOS 开发/真机测试 |
| `dsh-go-1.4.1-from-1.4.0-arm64.dshdelta` | 25,482,520 B | 增量更新包 |
| `update.json` | 9,547 B | 更新清单 |

arm64 APK 的下载量约 3.3 万次。这个数字说明需求存在，但也包含社区尝鲜和重复下载，
不能直接等同活跃用户。

## 2. 它到底是什么

DSH Go 是 **DeepSeek Harness（DSH）的第三方手机客户端**，不是 DSH 本身，也不是模型。
模型请求仍发给用户配置的 provider。

```text
Flutter UI + Kotlin/Swift/ArkTS 原生层
        │
        ▼
纯 Dart DshClient（DSH Web API）
        │
        ├─ 本地 127.0.0.1:3080
        │    └─ PRoot Ubuntu 24.04 + Node 24 + DSH
        │       （内置 rootfs、native proot、DSH 补丁、dsh-go-bridge）
        │
        ├─ SSH 端口转发 → 电脑/服务器上的 dsh web
        │
        └─ DSH Remote：Noise IK + WebRTC/中继 → 远程 DSH Host
```

关键事实：

- `packages/dsh_client` 是纯 Dart 客户端，本机与远程共用同一套会话、事件流、审批、
  模型、工作区、插件 API。
- `packages/dsh_remote` 实现账号、SSH 主机、Noise IK 加密、WebRTC P2P/TURN/Relay
  回落；远程连接最终仍是一个普通 `DshClient`。
- 本地引擎由 `runtime/build-runtime.sh` 构建：Ubuntu Base 24.04、Node 24、DSH
  0.2.1-rc 系列、PRoot 及 Termux 原生库、DSH 补丁、`dsh-go-bridge` 插件。
- Android 原生层有 runtime 生命周期、前台服务、无障碍手机操控、通知、悬浮条、
  语音、文件/媒体、分享、主题、桌宠、平板布局。
- iOS 已有 Swift/WidgetKit 工程和 NodeMobile/iSH 方案；不是公开可安装的正式产品。
- 鸿蒙有 ArkTS 宿主和独立 Node 运行时，处于推进中。

## 3. 真正的优势

### 3.1 手机本地跑完整 agent 运行时

这是最难复制的部分，不是聊天 UI：

- 安装包内置 Linux rootfs 和 Node，用户不需要 root、Termux 或电脑。
- 安装后约 1 GB；本地 shell、文件、工作区、插件都在手机上。
- 没有电脑也能工作；只有模型请求需要网络。
- 运行时构建有哈希锁定、DSH 版本补丁、rootfs 原子升级、保留 `/root`。

它把“手机”从远程显示器变成了 **agent 主机**。这是 DSH Go 和普通远程客户端最大的区别。

### 3.2 一套客户端，三种 Host

| 路径 | 适用场景 | 代价 |
|---|---|---|
| 本机 PRoot | 没有电脑、临时使用、离线文件操作 | 体积大、发热、后台被杀、PRoot 兼容性 |
| SSH | 已有电脑/服务器，网络可达 | 对方要装 DSH、开 SSH、跑 `dsh web` |
| DSH Remote | 不在同一网络、不想配端口转发 | 依赖其 Server/Relay；功能缩水 |

会话、工作区、插件属于 Host；切换 Host 就是切换上下文。这个抽象让同一个人可以在
手机、电脑、服务器之间迁移，不需要把会话复制来复制去。

### 3.3 Android 系统级 agent 操作

DSH Go 把 Android 能力接进了工具调用：

- 无障碍读屏、点按、输入；
- 悬浮条显示当前步骤，可暂停/停止/插话；
- 通知栏确认、停止、完成返回；
- 敏感 App 名单（支付、银行、券商默认不碰）；
- 三档确认：每次询问、本任务免确认、始终免确认；
- 屏幕文字/截图可发给模型，敏感字段先打码；
- Shizuku/ADB 辅助恢复无障碍，Android 14 的不打扰模式。

这不是网页版能补的能力，也是它最像“手机 agent”而非“手机聊天”的地方。

### 3.4 Host 感知的原生客户端

- 会话列表、实时事件流、审批、提问、模型切换、工作区、文件、终端都走 Host API。
- 插件有原生卡/表单/面板；Host 侧 `dsh-go-bridge` 提供 contributions/invoke/stream。
- 原生界面不可用时回退到官方 DSH Web，而不是自己重写所有插件 UI。
- 本机和远程共享同一套 Dart 客户端，减少两套行为分叉。

### 3.5 运行时可靠性

这部分很少被宣传，但决定口碑：

- rootfs 原子 staging/activate，升级保留用户 `/root`；
- 连续启动失败自动进入安全模式；
- last-known-good 启动配置；
- 启动失败卡片、日志、诊断包；
- PRoot 直接启动失败自动回退；
- OEM 后台保活引导（vivo/小米/华为/荣耀/OPPO）。

### 3.6 产品完成度与分发

- 中文优先，完整英文，首次引导、错误恢复、设置搜索。
- 分享卡、对话回放、加密链接、`.dshgo` 文件、继续聊。
- 主题、桌面图标、开屏、壁纸、桌宠、平板/横屏布局。
- 开源 AGPL-3.0，APK 侧载，不依赖 Google Play；SDK/示例 MIT，品牌资产单独限制。
- 34k stars、论坛、QQ 群、官网下载页形成社区分发。

这些不是核心壁垒，但显著降低获客和支持成本。

## 4. 它的边界与弱点

1. **公开平台实际上只有 Android。** iOS 未公开签名包，鸿蒙未完成；没有 Play/App Store 正式分发。
2. **本机运行时很重。** 233 MB APK、约 1 GB 安装空间；低端机、存储紧张设备不友好。
3. **后台存活依赖 OEM。** 前台服务、电池优化白名单、最近任务锁定都只能缓解，不能保证。
4. **PRoot 有兼容性和性能成本。** 不是所有 Android 版本/机型都能直接启动，需要兼容回退。
5. **远程模式功能缩水。** DSH Remote 只支持图片；App 内不能开网页版；插件只能开关；
   不支持 DS Bot 和对话日志导出。SSH 模式要求对方装 DSH。
6. **强绑定 DSH API 和 bridge 版本。** DSH 上游协议、插件桥、runtime 补丁要同步升级；
   客户端和 Host 版本错配会产生难排查的问题。
7. **手机操控是高风险管理面。** 无障碍权限、屏幕内容上行、确认绕过都具有真实风险；
   默认保护不能消除风险。
8. **仍以聊天为主。** 有终端页，但不是终端优先；没有 TSP 这种开放呈现协议，
   也没有 Zeta 的 Team/Rooms 多 agent 控制面。
9. **AGPL 与品牌限制。** 代码可 fork，但名称、标识、吉祥物不在开源授权内；商业分发需处理合规。

## 5. Zeta 的切入点

### 5.1 不建议正面复制本地运行时

DSH Go 已经用完整 rootfs 工具链、Android 适配和 34k stars 占住“手机本地跑 Linux agent”。
Zeta 从零追这个方向，投入大、周期长，且短期很难在体积、兼容性和生态上超过它。

除非目标是“手机完全离线/无电脑可用”，否则第一版不应内置 Linux runtime。

### 5.2 推荐形态：轻量远程客户端，TSP 优先

Zeta 手机端应定位为：

> **手机上的 Zeta 终端/agent 控制台：通过 TSP 渲染真实会话，而不是复刻一个聊天 App。**

竞争点：

| 维度 | DSH Go | Zeta 手机端 |
|---|---|---|
| 定位 | 手机本地 agent + 遥控电脑 | 遥控 Linux/Zeta Host，终端优先 |
| 本地引擎 | 强（PRoot Ubuntu） | 第一版不做；后续可选 |
| 远程 | SSH + 自有 DSH Remote | SSH / LAN / 自有中继 / Tailscale，不锁厂商 |
| 呈现 | Chat-first + WebView 兜底 | **TSP + 真终端/TUI**，不是网页套壳 |
| 多 agent | DS Bot，偏单机机器人 | **Team/Rooms、审批、任务、成员** |
| 跨端 | 手机 ↔ 电脑 DSH | 桌面 TUI ↔ 手机 ↔ Web，同一会话 |
| 体积 | 233 MB + 约 1 GB runtime | 轻量客户端，几十 MB 量级 |
| 协议 | 绑定 DSH Web API/bridge | Zeta Host + 开放 TSP，可自托管 |
| 平台 | Android 为主 | Android/iOS/桌面统一协议 |

### 5.3 具体差异化

1. **真终端，不是聊天框。** 手机/平板上能开真 TUI、分屏、键盘、长会话、命令历史。
2. **TSP 结构化呈现。** 工具调用、审批、计划、diff、Team 状态由 TSP 渲染成原生组件，
   不依赖 WebView，也不绑定 DSH 的聊天数据模型。
3. **Team/Rooms 控制面。** 手机查看多个 agent、房间、任务、审批、成员；DSH Go 没有同层能力。
4. **自托管与网络自由。** 不强制厂商 Relay；支持 LAN、SSH、Tailscale、自己的反向代理。
5. **跨端连续性。** 桌面终端里的 session，手机接着看、接着批、接着发，不是另开手机会话。
6. **轻量和低端机友好。** 不装 1 GB Linux；老手机、平板、折叠屏都能用。
7. **Linux 发行版协同。** Linxira 发行版 + `zetacode serve` + 手机远程，形成“桌面主机 + 手机控制台”闭环。

### 5.4 TSP 手机化的技术含义

手机端优先 TSP 渲染，意味着：

- 不把官方 Web UI 或 DSH 聊天页塞进 WebView；
- 手机是 TSP host/client，接收结构化 frame，渲染原生终端/卡片；
- 需要补手机输入层（软键盘、快捷键条、触控选择、滚动/跳转）；
- 需要 Host 配对、认证、传输（LAN/SSH/自托管 relay）和断线恢复；
- TSP 现有 host/renderer 在终端侧，手机端要决定复用哪一层、是否新写轻 renderer。

这些是后续设计问题，不在本调查中定案。

## 6. 最小可行范围（若做）

第一版只做远程，不做手机本地 runtime：

1. 扫码/配对连接 `zetacode serve`，Host 指纹 + TLS。
2. 会话列表、实时流、发送/插话/中断/排队、审批/提问。
3. TSP 终端视图 + 手机键盘条 + 断线重连/恢复。
4. 推送通知：等待审批、任务完成、Team 消息。
5. Team/Rooms 只读 + 审批，不做完整 Hub composer。
6. 分享/回放只读链接。

暂不做：手机本地 Linux、无障碍自动点按、桌宠、主题商店、插件市场。

## 7. 安全边界

手机端不能简单继承桌面的 YOLO 默认：

- 设备配对使用短期 token + Host 公钥指纹；
- 凭据不进 WebView，不进日志；
- 破坏性操作、凭据读取、Team 管理操作需要 step-up；
- 推送只带最小信息，不把完整命令/文件内容放通知；
- 远程断线时默认拒绝危险操作，不把“无响应”当批准；
- 手机丢失可吊销设备，不影响 Host 其他会话。

## 8. Electron 去留（待决）

这里的 Electron 指 `desktop/`（`zeta-desktop`，Electron 45 + Work Studio）。
它不是手机 TSP 客户端的依赖，手机端不需要 Electron。

现状：

- ADR-0100 已将 `desktop/` 和 `web-app/` 移出发布面；源码归档，不再构建/发布。
- 但 `scripts/release-v2.ts` 仍会 bump `desktop/package.json` 和
  `desktop/package-lock.json`，并尝试更新 `packaging/package-linkage.json` 的
  `zeta-desktop` 行。这是纯维护成本，不产生产品价值。
- `desktop/` 下本地可能有 `node_modules/`、`dist/`，不应提交；删除时用
  `bun scripts/safe-remove-tree.ts`，不要直接 `rm -rf`。
- `main/` 里的 `zetawork-gui` 是另一个已退役 Rust GUI，不是 Electron；
  CI 中仍有它的 release-feature 检查。两者不要混为一谈。

建议的“关法”：

1. **产品面已关，不重新打开。** 不构建、不发布、不把 Electron 作为手机端宿主。
2. **停止版本耦合。** 移除 release 脚本对 `desktop/` 的 bump 和 package-linkage 行；
   保留源码即可，不再让每个版本为归档代码改 manifest。
3. **加归档标记。** 在 `desktop/README.md` 顶部写明 retired/archived、无构建无发布、
   仅作历史与迁移参考，指向 ADR-0100。
4. **清理本地生成物。** `desktop/node_modules`、`desktop/dist` 等只在本机删除，
   不进提交；用安全删除脚本。
5. **暂不删除源码。** 保留许可证、历史实现和可能的迁移参考；彻底删除是另一次
   明确决策，不应和“停止发布”混在一起。
6. **不要顺手删 `main/zetawork-gui`。** 它是独立退役面，清理需要单独评估 CI 和包布局。

结论：**Electron 可以“关产品面、关版本 bump、加归档标记”，但不必现在删源码。**
手机端用 TSP，Electron 不是前置依赖；先停止为它付出发布成本即可。

## 9. 待决问题

- 手机端是否作为产品立项？如果立项，是否只做远程 TSP 客户端？
- TSP 手机 renderer 复用终端 host，还是新写轻客户端？
- 第一版平台：Android 先，还是 Android/iOS 同时？
- 远程传输：SSH、LAN、自托管 relay，还是先做单一安全路径？
- Electron 是只停止 bump，还是移动到 `retired/`？后者需要单独的重构与引用清理。
- 手机端是否提供本地 runtime？如果提供，是否走 Zeta 自己的运行时而非 PRoot Ubuntu？

## 10. 证据入口

- `ccch1mneyyy/dsh-Go`：`README.md`、`docs/architecture.md`、`docs/guide/zh/03-engine-hosts.md`、
  `docs/guide/zh/04-phone-control.md`、`docs/guide/zh/07-sharing.md`、`docs/guide/zh/08-plugins.md`。
- `packages/dsh_client/README.md`、`packages/dsh_remote/README.md`、`packages/dsh_remote/VERIFICATION.md`。
- `runtime/build-runtime.sh`、`app/android/.../runtime/RuntimeController.kt`、`RuntimeInstaller.kt`。
- Release `v1.4.1` 资产大小与下载量。
- Zeta 侧：`document/adr/0100-terminal-product-line-work-studio-retirement.md`、
  `scripts/release-v2.ts`、`desktop/package.json`、`.github/workflows/ci.yml`。
