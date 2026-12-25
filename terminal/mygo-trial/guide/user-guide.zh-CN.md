# Zeta Terminal 用户指南
面向日常使用的简短说明。完整文档：<https://linxira-os.github.io/zh/docs/>。

## 支持的平台
- **Windows 10/11 x64**：需要 WebView2，以及 Nushell 或 PowerShell 7+（`pwsh.exe`）。不支持 Windows PowerShell 5.1 和 `cmd.exe`。
- **Linux x64**：需要 GTK 4 和 WebKitGTK 6.0。推荐 Nushell，也支持 Bash、Zsh 和 Fish。
- **全家桶安装包**会在 Terminal 宿主旁携带匹配版本的 `zetacode` CLI 与 `zetaide`，并优先使用它们。**纯 Terminal 包**不携带两者，使用 PATH 或系统包提供的匹配命令（Arch/LinxiraOS 可选择系统包）。MyGo 试用版与 npm `zetacode` CLI 共用 `~/.zeta/agent` 数据目录，provider 与会话保持一致；`-agent-dir` 可隔离试用环境，`-cli`（或 `ZETACODE_PATH`）可指定它启动的 CLI。

## 首次启动
启动 Zeta Terminal。新配置首次打开会显示中英文欢迎指南，并带有语言下拉菜单：选择后立即切换整个界面并记住选择；之后可随时按 `F1` 重新打开。起始工作区会打开终端、顶部标签栏与右侧 Widget 栏；左侧栏默认关闭，需要时再打开。窗口使用 Zeta Terminal 自己的顶部栏、标签页、工作区菜单以及最小化/最大化/关闭按钮，不显示原生菜单栏。空工作区会显示起始面：顶部的**项目**横幅给出工作区名（未命名时用 Git 根目录名），是 Git 工作树时再显示分支与工作树计数；横幅提示里带完整路径。

## 工作区、标签页、窗格和窗口
- 点击顶部栏的工作区名称可以打开、保存、切换或新建工作区；右键工作区名称会弹出 Open、Save、New、Rename、Delete 菜单。多个工作区会保存在 Terminal 配置中。
- **布局**由 `window:layout` 控制：**平铺**（默认）把终端标签页放在顶部标签栏，打开左侧栏时只列出工作区与会话；**侧栏**隐藏顶部标签栏，把终端标签页移入左侧栏；**工作室**在更宽的左侧栏旁增加带标题的终端舞台。在侧栏或工作室中关闭左侧栏会回到平铺。**浮动**与**停靠栏**为预留模式，目前按平铺显示。
- 顶部标签页是页面级 Tab。在标签栏新建、关闭、重命名、拖动排序标签页；把标签页拖出窗口边缘（或选择 **Move tab to new window**）可拆成独立窗口。在侧栏与工作室中，左侧栏行就是同一批标签页，并负责关闭与 `+`。
- 页面内的每个贴图/窗格拥有自己的小标签栏，可放置终端、文件树、浏览器、系统信息、资源管理器等区块。可以拆分窗格、拖动分隔线调整大小或放大当前窗格；窗格标签也可以拖出成为独立窗口。
- 右侧 Widget 栏提供常用入口：**终端**、**文件**、**网页**、**系统信息**、**资源管理器**、**Git**，底部是**设置**。`Ctrl+N` / `Cmd+N` 按 `app:defaultnewblock` 新建区块。
- 左侧栏的**会话**区域在已注册的 `zetacode serve`（仅回环地址）可用时内嵌只读 Resume 列表；它不会恢复或删除会话。会话列表不再使用已退役的右侧 Agents 停靠栏。
- 通过托盘菜单的 **New Window** 可以打开连接到同一 Terminal 后端的另一个窗口；每个窗口保持各自的活动工作区和标签页。
- 顶栏控件按平台排布：macOS 的窗口按钮在左侧，Windows/Linux 在右侧。操作组可打开文件、上下/左右拆分、终端搜索、命令面板、设置与通知设置。`+` 跟随最后一个标签页，打开添加面板（终端、文件、浏览器、笔记、笔记本、看板、画布、数据库、系统信息、资源管理器、Git、帮助与提示）。悬停大标签页或窗格标签可打开资源面板。

## 托盘与后台行为

- Zeta Terminal 在系统托盘保留带自有图标的入口。左键显示或新建窗口；右键菜单提供 Open、New Window、Settings、Refresh backend、Restart backend、Stop backend、Start at login、Close to tray 和 Quit。Refresh 重新读取后端视图；Restart 重启宿主与内嵌 `wavesrv`；Stop 先关闭内嵌后端再退出宿主。
- **Close to tray** 默认开启：关闭窗口只会隐藏窗口，终端和块会继续运行。仍有终端会话运行时，关闭窗口会询问要 **Hide to tray** 还是 **Keep open**，不会静默隐藏。在设置或托盘菜单中关闭 Close to tray 后，关闭最后一个窗口会退出程序。
- **Start at login** 默认关闭。开启后，登录启动时若托盘可用会直接隐藏到托盘。
- 同一配置只允许一个 Zeta Terminal 主机运行；再次启动会聚焦或恢复已有窗口。

## 文件树、工作目录与 Shell

- 终端块通过 Zeta Terminal 选择的 Shell 运行本地 PTY，也可使用配置的 SSH 连接；终端小条会显示本地/SSH 状态（`Ctrl+G` / `Cmd+G` 切换连接）。Zeta Terminal 不会修改系统登录 Shell。
- Nushell、Bash、Zsh、Fish 和 PowerShell 7+ 通过 OSC 7 上报工作目录。文件 Widget 打开的目录树以当前标签页第一个终端的工作目录为根，并随终端 `cd` 或 Zeta Code 会话目录变化而跟随。点击文件可预览或在 IDE 中打开。
- Zeta Code 会话切换路径时会通知宿主终端块更新 `cmd:cwd` 元数据，文件树随之切换；运行中的父 Shell 进程不能被外部直接 chdir，因此新路径作用于文件树、新块以及持久化/重启后的 Shell。

## 系统信息与资源管理器

- **系统信息**显示真实的硬件/系统读数、有界的 CPU/内存历史曲线，以及可折叠日历和本地日期时间。设备无法提供 GPU 风扇/温度时，对应卡片默认隐藏；右键页面并选择 **显示不可用的 GPU 传感器** 可手动显示。CPU 卡片在系统提供拓扑时显示物理核心与逻辑线程/SMT 数量；CPU 核心卡片可在 **核心** 与 **线程** 视图间切换，用来查看按物理核心聚合或按逻辑线程统计的占用率。Windows 使用 PDH/WMI 拓扑，Linux 读取 sysfs 拓扑与 `/proc/stat`；无法取得精确 SMT 对应关系时显示线程视图，不会猜测线程与核心的配对。秒默认不显示，可在系统信息的时钟控件中开启；系统不提供的指标会显示为不可用，不会伪造数值。
- 主 GPU 选择第一块硬件适配器，虚拟显示适配器作为回退项保留。占用率来自系统 GPU 计数器（Windows 为 PDH，Linux 为 DRM/sysfs 或 `nvidia-smi`）；总显存在可用时使用 Windows 驱动注册表数值或厂商读数。GPU 风扇/温度需要厂商 SDK 或 `nvidia-smi`；没有可靠读数时显示 **不可用**，不会把 CPU 热区温度抄到 GPU 上。
- **资源管理器**是任务管理器页面：显示 PID、PPID、名称、CPU%、内存/RSS、线程和状态，支持列排序、名称/PID 筛选和完整滚动列表。按住 **Ctrl** 会冻结当前快照与排序结果，松开后恢复最新数据。**End** 终止进程前会确认，先尝试普通权限；权限不足时会明确申请提权（Windows UAC 或 Linux pkexec/sudo），不会保存凭据，也不会让整个应用常驻管理员权限。
- 每个贴图/页面区块右上角都有统一的关闭按钮；终端、预览、浏览器和 Git 界面使用相同的图标与提示。窗口级菜单快捷键使用 MyGo 的平台符号（Windows/Linux 为 Ctrl，macOS 为 Command），终端复制/粘贴显示对应平台的实际组合键。这些页面及周边界面的右键菜单使用 Terminal 主题和快捷键标签；空泛或无意义的菜单会被抑制。
- **标签页资源**：悬停大标签页或窗格标签，可查看该标签页内各终端进程树的 CPU、RSS、进程数与进程排行。面板锚定在该标签页上，并使用不透明的主题浮层表面。对本地 Linux/Windows 终端，同一面板可设置硬性的 **CPU 核数** 与 **内存 MB**（0 = 无限制）。限制按终端块持久化，只有后端确认后才会显示为已执行。Linux 使用用户 systemd scope，Windows 使用 Job Object；macOS、SSH 与 WSL 为只读，应用按钮禁用。对没有 scope 的 Linux 终端应用限制会显示 **需要重启** 和重启按钮，重启后按已保存的限制启动。

## 终端与编码智能体

在终端块中运行 `zetacode` 即可启动编码智能体。`agent:renderer` 设置决定渲染方式：

- `tui`（默认）：普通终端界面。
- `tsp`：使用 Zeta Terminal 内的原生 TSP 界面。

启用 TSP 后请新建终端块再启动智能体。TSP 支持会话记录、工具卡片、选择器、对话框和输入框；无法响应或不支持 TSP 的客户程序会回退到终端输出。普通文本与 Markdown 文本可选择；选中后右键可复制到剪贴板（可点击的树/选择器行保留自己的操作，不会劫持点击）。Zeta Code 会把工作目录变化上报给终端，文件树会跟随当前工作区。

## 远程 SSH

远程 SSH 让远端 `zetacode serve` 拥有会话和执行，Zeta Terminal 只负责显示。从命令面板、窗口菜单或添加面板打开 **远程 SSH**：**添加主机** 通过随包 `zetacode remote add` 记录名称、地址、用户、端口、身份密钥路径与远程工作目录；**编辑** 更新已有条目；**删除** 会先确认再从 `ssh.json` 删除。密钥字段只填路径——Zeta Terminal 从不读取、复制或显示密钥文件内容，认证仍由 SSH 配置的密钥或 ssh-agent 完成。选择主机后会创建运行随包 `zetacode remote attach <host>` 的终端块，它启动受控的仅 loopback SSH 隧道并 attach 完整 TUI。会话、工具与模型调用都在远端；关闭本地视图不会停止远端会话。已配对的手机或其他浏览器可在 `/remote` 只读查看同一份清单（由 `zetacode serve` 提供）：名称、地址、用户、端口与远程目录，不包含密钥路径或凭据，手机本身不会建立 SSH 连接。SSH 端点不会额外要求 Zeta TOTP。

## 浏览器与预览块
网页块使用系统 WebView（Windows 为 WebView2，Linux 为 WebKitGTK），带原生浏览器栏和标签页；右侧栏的 **网页** 按钮按 `web:defaulturl` 打开（默认是 Zeta 仓库），新建标签页也使用该首页。地址栏搜索在中文界面默认使用必应、英文界面默认使用 Google；自定义 `web:defaultsearch` 模板优先。若希望浏览器从空白页开始，把 `web:defaulturl` 设为 `about:blank`。Windows 上智能体可通过 WebView2 CDP 自动化内嵌页面；Linux 的 WebKitGTK 没有 CDP，智能体浏览器自动化使用外部 Chromium/CDP 回退。

预览块可渲染本地 Markdown、文本、统一 diff、CSV/TSV 表格和常见图片；其他格式会在外部应用或可用的 `zetaide` 中打开。
## 笔记、笔记本、看板、画布与数据库
标签页后方的添加面板可打开内置本地文档：

- **笔记**：随区块保存的 Markdown 笔记（上限 256 KiB），状态行显示已保存/未保存/保存中/失败并支持重试。
- **笔记本**：随区块保存为版本化 JSON 的有序 Markdown/文本单元格；可添加、删除、移动与切换格式。它是笔记本编辑器，不是 Jupyter 内核，不执行代码。
- **看板**：以版本化 JSON 保存列与卡片；可增删列/卡片、编辑文本并在列间移动卡片。移动通过菜单完成。
- **画布**：随区块保存的有界原生便签/形状场景；可添加、删除、编辑文本，拖动或键盘微移，并可重置。
- **数据库**：只读 SQLite 浏览器。选择本地普通 `.db`/`.sqlite` 文件，浏览表/视图并一次执行一条 `SELECT`、只读 `PRAGMA` 或 `EXPLAIN`。它使用固定参数调用系统 `sqlite3`，5 秒超时、输出有界；未安装 `sqlite3` 时明确提示，不会假装读取文件。查询结果不持久化。

这些文档只属于对应区块：没有文档服务器、同步、共享或仓库写入。损坏的元数据会打开安全的空状态，并在用户编辑或重置前保留原值。屏幕投射不在本阶段。

## 设置与语言

通过右侧 Widget 栏底部的设置按钮（`Ctrl+,` / `Cmd+,`）或托盘菜单打开设置。原生设置对话框按 **Terminal** 和 **Zeta Code** 分组，使用人类可读的标签和说明，不显示原始设置键：

- **General**：开机启动、关闭到托盘、界面语言和窗口布局（`window:layout`：平铺、侧栏或工作室；浮动与停靠栏为预留模式）。
- **Appearance / Editor / Terminal**：原生主题、编辑器和终端行为（如回滚行数、内联图片）。
- **Agent**：智能体渲染器（`tui` 或 `tsp`）及相关 Zeta Code 选项。
- **模型**：编辑 `ZETA_CODING_AGENT_DIR` 或 `~/.zeta/agent` 下的 agent 文件：`models.yml` 按文本、`.env` 一行一个键；已存值只显示掩码，点 **替换** 才写入。未改动的行保持原字节；**保存文件** 按文件原子写入；`zetacode` 与 `serve` 读取同一组文件。
- **Settings**：高级用户在 Settings（`waveconfig`）块中直接编辑 `settings.json`；常用已知键会在普通分组中以带标签的控件呈现。

`app:language` 接受 `en` 或 `zh-CN`，会应用到原生界面和托盘，并与已配置的智能体会话共享。`agent:renderer` 选择新智能体窗格使用 `tui` 还是 `tsp`。内置帮助指南和欢迎引导也可以在英文和简体中文之间切换。原生 MyGo 界面目前统一使用不透明主题表面；窗口亚克力/半透明暂时关闭。

## 键盘快捷键

| 操作 | Windows/Linux | macOS |
|---|---|---|
| 新建标签页 | `Ctrl+T` | `Cmd+T` |
| 新建块 | `Ctrl+N` | `Cmd+N` |
| 新建工作区 | `Ctrl+Shift+N` | `Cmd+Shift+N` |
| 向右/向下拆分 | `Ctrl+D` / `Ctrl+Shift+D` | `Cmd+D` / `Cmd+Shift+D` |
| 放大窗格 | `Ctrl+M` | `Cmd+M` |
| 关闭窗格 / 标签页 | `Ctrl+W` / `Ctrl+Shift+W` | `Cmd+W` / `Cmd+Shift+W` |
| 重命名标签页 | `F2` | `F2` |
| 下一个 / 上一个标签页 | `Ctrl+Tab` / `Ctrl+Shift+Tab` | `Cmd+Tab` / `Cmd+Shift+Tab` |
| 跳到第 1–9 个标签页 | `Ctrl+1`…`Ctrl+9` | `Cmd+1`…`Cmd+9` |
| 在窗格间移动焦点 | `Ctrl+Shift+方向键` 或 `Ctrl+Shift+H/J/K/L` | 同左 |
| 重新聚焦区块 | `Ctrl+I` | `Cmd+I` |
| 在前 / 后拆分 | `Ctrl+Shift+S` 后按方向键 | 同左 |
| 切换连接 | `Ctrl+G` | `Cmd+G` |
| 终端复制 / 粘贴 | `Ctrl+Shift+C` / `Ctrl+Shift+V` | `Cmd+C` / `Cmd+V` |
| 清空终端 | `Ctrl+K` | `Cmd+K` |
| 终端内换行 | `Shift+Enter` | `Shift+Enter` |
| 按住 Ctrl 暂停资源管理器 | `Ctrl` | `Ctrl` |
| 打开设置 | `Ctrl+,` | `Cmd+,` |
| 命令面板 | `Ctrl+Shift+P` | `Cmd+Shift+P` |
| 搜索终端输出 | `Ctrl+F` | `Cmd+F` |
| 用户指南 | `F1` | `F1` |

## 故障排查与已知限制

- **Windows Shell 提示**：请安装 Nushell 或 PowerShell 7+。Windows PowerShell 5.1 和 `cmd.exe` 会被明确拒绝。
- **Linux 窗口**：安装 GTK 4 和 WebKitGTK 6.0 运行库。Zeta Terminal 不内置 Chromium。
- **浏览器自动化**：Linux 请使用外部 Chromium/CDP；WebKitGTK 不提供自动化能力。
- **工作目录同步**：未集成 OSC 7 的 Shell 会回退到工作区/区块 cwd 元数据，不会猜测路径。
- **资源限制**：硬性 CPU/内存上限仅适用于本地 Linux（用户 systemd）和 Windows（Job Object）终端。macOS、SSH 与 WSL 只读，面板显示原因并禁用应用。启动时没有 scope 的 Linux 终端在保存限制后需要重启一次；面板提供重启操作。这些上限是运行限制，不是安全沙箱。
- **安装包更新**：当前 beta 打包线关闭了内置更新器；请通过包管理器或重新安装新构建来更新。
- **无头或远程会话**：请在已连接的终端或 IDE 中打开文件；远程预览暂不支持原生渲染。

## 帮助与反馈

按 `F1`（或工作区/帮助菜单）打开本指南；指南中的 **关于 Zeta 终端** 按钮可查看版本、构建和平台信息。Zeta Terminal 的问题请反馈给 Zeta 维护者：<https://github.com/Linxira-OS/linxira-zeta/issues>；不要将 Zeta 特有功能的问题提交给上游 Wave Terminal 项目。
