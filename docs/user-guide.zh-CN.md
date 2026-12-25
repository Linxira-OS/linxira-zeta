# Zeta 用户手册

Zeta 是一个本地编码 Agent，提供 Web 界面、IM 渠道接入与桌面托盘。本手册
涵盖安装、启动、配置与日常使用。

## 安装

Zeta 以 npm 包和桌面应用两种形式发布。

**npm（Bun / Node）：**

```bash
npm install -g @linxiraos/zeta
# 或
bun add -g @linxiraos/zeta
```

安装后用 `zetacode --version` 验证。`zetacode` 二进制是 CLI、Web 服务器与桌面壳的
统一入口。

**桌面版：** 安装对应平台的桌面构建。桌面应用运行同一个 `zetacode` 运行时，
并额外提供系统托盘图标（关闭窗口时最小化到托盘）。

## 启动服务

运行 `zetacode serve` 启动 Stats Dashboard 与 Web Gateway：

```bash
zetacode serve
```

三个默认端口定义在 `packages/utils/src/ports.ts`，刻意避开 OMP 的
`30141/30142/3847` 与常见开发端口，因此 OMP 和 Zeta 可以在同一台机器上同时
运行。需要时用 `--web-port`、`--gateway-port`、`--stats-port`（或对应的
`ZETA_*_PORT` 环境变量）覆盖。

- Web Gateway：`127.0.0.1:43143` —— HTTP API，以及终端客户端连接用的按会话
  RPC WebSocket。
- Stats Dashboard：`127.0.0.1:43147` —— 用量、费用、请求与工具面板，右上角
  有 EN ⇄ 中文 切换。
- HTTP 前门：`127.0.0.1:43141` —— 提供 Web Gateway、Stats Dashboard 和
  范围受控的 Team/Rooms/IM 兜底页面。Work Studio 浏览器渲染器已归档
  （ADR-0100），不再随包发布、构建或由 `zetacode serve` 加载；不存在
  `dist/web-app` 查找。`zetacode serve` 是 headless 后端，不再有独立的
  `zetacode web` 产品命令。

终端是主要入口。裸启动是完全本地 TUI；后端模式必须显式选择，并挂接到它所属
的工作区与分支：

```bash
zetacode                  # 纯本地 TUI（不会碰正在运行的后端）
zetacode --attach         # 挂接本目录最新的后端会话
zetacode attach --list    # 跨仓库列出：id、cwd @ 分支、时间、名称
zetacode attach <id>      # 纯终端客户端
zetacode --attach-session <id>   # 在该会话上跑完整 TUI
zetacode --backend-url http://127.0.0.1:43143   # 钉死某一个后端
```

`--attach`/`--backend` 不会回退到本地会话：后端不可达时客户端直接报错退出。
同时存在多个后端时，必须给 `--backend-url` 或 `--attach-session`；客户端拒绝
静默任选一个。

在交互输入框开头输入 `/`、`、` 或 `／` 都会打开命令菜单。可以选择一项，也可以直接输入 `、settings` 等已注册命令。不选命令直接提交单独的 `、` 或 `／` 时，仍按普通文本处理；正文里的顿号不受影响。

## 模型配置

模型凭据与定义都存放在 `~/.zeta/agent/models.yml`（与 CLI 读取的是同一
个文件——在 Web UI 里改动会立即同时作用于 CLI 与 serve）。打开侧栏中的
**模型**：

1. **定义在 `models.yml` 中的提供商**显示完整编辑器：名称、Base URL、
   API Key（环境变量名、`!shell-命令` 或直接填字面量 key）、headers、
   `compat`。每个提供商下可以添加模型并配置详情——**思考强度**（模式 +
   支持的档位 + 默认档位）、输入类型、成本、上下文/最大 token 等。
2. **其他提供商**以受管卡片显示：OAuth 订阅登录（ChatGPT/Anthropic 等）
   或简单的 API Key 卡片。其凭据存放在 auth 存储（`agent.db`），与
   `models.yml` 分开。
3. 选择模型并设为默认。

如需从自定义端点导入模型，使用**导入**操作并填写提供商的 base URL。也
可以直接编辑 `~/.zeta/agent/models.yml`。

## 连接 IM 渠道

启用 IM 渠道后（在 设置 → IM 运行时 新建/编辑实例，或直接编辑 `web.yml`），
Zeta 会通过 Telegram、飞书、微信、Discord 或 QQ 回复你的消息，并把 agent 的
回答转发回手机。Discord/QQ 的凭据在实例编辑器里填写并校验；旧「IM 渠道」
设置入口已收敛到该页。

**Telegram：**

1. 用 @BotFather 创建机器人并复制 **token**。
2. 在 设置 → IM 运行时 的实例编辑器中启用 Telegram 并粘贴 token。
3. 保存；渠道连接成功后机器人即可使用。

**飞书：**

1. 在飞书开放平台创建企业自建应用。
2. 在 设置 → IM 运行时 的实例编辑器中启用飞书，填写 **App ID** 与 **App Secret**。
3. 保存；渠道连接成功。

**微信：**

1. 在 设置 → IM 运行时 的实例编辑器中启用微信。
2. 点击二维码，用微信扫码登录。
3. 应用运行期间渠道保持连接。登录过期时，在设置中使用**重新连接**获取
   新二维码。

渠道上线后，直接给机器人发消息即可。agent 会在同一会话内回复。也可以
用命令驱动协调者（中文输入法的全角标点会自动归一化）：

- `!hello` — 验证机器人连接；`!help` — 完整参考；`!status` — 渠道 / 路由 /
  工作区 / 语言 / 模型一览。
- `!lang <zh|en>` — 设置本聊天的回复语言。
- `!session list` / `new <名称>` / `use <selector>` / `rename` / `delete` —
  管理额外的默认空间会话（按实例/聊天/线程/发送者独立上下文；relay 会话不可删除）。
- `!model` / `!model <p>-<m>` — 按编号列出 / 切换模型。
- `!workspace list` / `open <路径> [别名]` / `create <路径> [别名]` /
  `close <别名>` — 管理已注册工作区（多仓库委派）。`*<别名>` 让当前聊天
  直达某个工作区，`*relay`（或 `!workspace relay`）切回中转协调者。
- `!workspace bind <别名>` — 持久化"当前聊天 → 工作区"绑定（直达模式）；
  `!workspace unbind` 解除。`!workspace use <别名>` 是仅本次生效的直达切换。
- `!work workspace:<别名> <任务>` — 在指定工作区直接执行任务；`!work <任务>`
  — 在当前绑定工作区或 relay 执行。
- `!plan <任务>` — 让协调者为任务制定计划；计划会以图片（或文本降级）
  发到手机，然后回复 **1** 执行、**2** 压缩后执行、**3** 在新会话中执行、
  **4** 取消。同一计划也可在 Web 界面中审批。

完整命令参考与路由模型见
[`docs/remote-workspaces.md`](/docs/remote-workspaces.md)。远程 SSH 主机（`zetacode remote add/list/attach`）通过受控 loopback SSH 隧道连接远端的 `zetacode serve`；被附着的会话和执行都由远端主机拥有，详见 [远程 SSH 主机](/docs/remote-workspaces.md#remote-ssh-hosts)。

完整命令参考与路由模型见 `docs/remote-workspaces.md`。

## 桌面托盘

桌面构建提供系统托盘图标。关闭窗口后 Zeta 继续在托盘中运行（设置 →
Web / 消息渠道 → “关闭窗口时最小化到托盘”）；通过托盘菜单重新打开窗口
或退出。

## 桌面入口：`zeta-d` 与 `zetacode`

桌面安装只向 PATH 注册一个命令：`zeta-d`。

- `zeta-d` — 运行捆绑的 CLI/TUI（与 `zetacode` 体验一致）。
- `zeta-d -d` — 在当前目录打开桌面 GUI；也可传路径（`zeta-d -d
~/projects/foo`）指定工作区。

裸 `zetacode` 永远属于 npm/源码安装，桌面捆绑包绝不注册该名称，两者共存零冲突。
npm 安装也可以用 `zetacode --desktop [cwd]` 打开桌面 GUI；未找到桌面安装时会列出
探测路径并以错误退出。桌面应用自带更新器；在捆绑二进制上运行 `zetacode update`
会被刻意拒绝。

## CLI 侧边栏与回合遥测

交互式 TUI 提供：

- **侧边栏**（`/sidebar`，或设置 `tui.sidebar`，默认开启）：36 列右侧栏，自带面板底色，
  显示上下文仪表、待办进度、分离子代理、MCP 服务器健康状态、未读侧边问题（点击条目打开
  `/btw queue`），以及缓存的 Git 面板——当前分支、
  ahead/behind、已暂存/未暂存/未跟踪计数和最近五次提交。待办面板与 dock HUD 是同一棵树：
  每个阶段保留自己的子项，已完成的阶段仍然可见，折叠是真正的开关。标题栏始终可折叠/展开
  整个计划；侧栏作为一个整体滚动（鼠标滚轮，或指针位于侧栏上时按 PgUp/PgDn），内容超出屏幕
  时显示滚动条；悬停在被截断的待办行上会展开完整文本。关闭侧栏会一并隐藏其中的待办面板，
  并让常驻的待办 HUD 回到 dock。点击某条近期提交会打开
  `/git` 并定位到该 commit。拖动侧栏内缘的分隔线可在
  24 到 60 列之间调整宽度（宽度仅在本次会话内保留；主区域始终保留至少 64 列）。
  右上角的 `×` 隐藏侧栏，左上角与右上角的面板图标可重新打开；这种隐藏只作用于当前会话，
  不修改设置。不在仓库中（或关闭
  Git 集成）时 Git 面板自动隐藏；侧边栏需要至少 100 列终端宽度，
  更窄时自动隐藏；上翻的历史记录中不含侧边栏文本。
- **输入框信息行**：输入框下方显示本回合耗时、会话 token 数、提示缓存命中率，以及开启时的实时生成 tok/s。
- **会话动作**：点击工具卡片标题可展开/折叠；完成的助手回复只有一行页脚——左侧 **Copy** 图标、中间本回合 token/费用/耗时、行尾 **Fork** 图标；在会话记录中选中文本后右键即可复制，并显示短暂“已复制”提示。
- **回合遥测**（`statusLine.turnTelemetry`，默认开启）：每回合结束后编辑器上方
  出现一行暗色遥测信息——吞吐（token/s）、首 token 延迟、耗时、token 数与费用。
  将 `turn_stats` 加入状态栏片段可持久显示同样数据。

## 更新

检查新版本：

```bash
zetacode update --check
```

应用更新：

```bash
zetacode update
```

桌面应用也可以在 Web UI 中更新（设置 → 检查更新）。更新保留
`~/.zeta/` 下的配置；会话与设置不受影响。

### 更新装到不完整包时

npm 发布物是拆分包：`dist/cli.js` 与 `dist/cli-standalone.js` 会从
`dist/chunks/<name>-<hash>.js` 引用共享代码。bun/npm 全局安装或更新被中断
（或 Windows 上无法替换被占用的文件）时，入口可能已经落地而某个 chunk 缺失。
下一次启动会报 `Cannot find module './<name>-<hash>.js'`（Bun 的消息省略
`chunks/` 目录），此前只能再更新一次来修复。

`zetacode update` 现在会先读取包管理器安装的 manifest，并在运行新 launcher
之前检查每个拆分包 chunk 引用。失败时会报告引用方与缺失路径，尽力把包回滚到
正在运行的版本，并且绝不执行不完整的包。独立二进制安装没有拆分 chunk，更新
路径保持不变。若尽力回滚也失败，用 `zetacode update --force` 或失败信息打印的
安装命令重新安装。
