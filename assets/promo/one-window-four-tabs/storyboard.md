# Zeta Terminal 宣传片 · 一窗四标签

![原创分镜总览](stills/storyboard-overview.png)
## 核心叙事

**外部消息有来源，agent 交接有去向；TUI、TSP、Standard、Vibe 与 Team 各自展示真实语义。**

手机群聊中的构建告警进入 Zeta IM 入口。主线明确跨两个相关项目工作区。Tab 1 的 ZETA 在 Project A 保留原始来源，以 IRC 向 Tab 4 Standard 主代理所在的 Project B 提问。Standard 主代理分派两个子任务、阅读 worker 最终报告，再由主代理**自己**用 peer IRC 答复 Project A 的 ZETA。Tab 2 展示 Vibe director 的工作调度与最终报告；Tab 3 展示 Team 一级 worker 向同级发 IRC 提问。最后回到同一手机群聊，展示用户追问和 bot 结论。Vibe 与 Team 是同一片中的并列功能插镜，明确标示为各自的演示工作上下文，不伪装成刚才 Standard session 的子任务或实时后续。

纸飞机只代表 Tab 1 → Tab 4 这条内部 peer IRC 请求。它不表示手机 IM。Standard/Vibe worker 以 parent 阅读最终报告的方式交付，不画成 worker 向 parent 发 IRC。Team 段的一级 worker IRC 只在 Tab 3 展示。

## 产品语义与假设

- 暂按 80 秒、16:9、1920×1080、24 fps 做第一版 storyboard 和 animatic。这些是预演基准，尚非最终交付规格。
- 固定四个标签。Tab 1 ZETA、Tab 2 Zeta Code · Vibe、Tab 3 Zeta Code · Team、Tab 4 Zeta Code · Standard。
- 相关项目 A/B 分别用合成 Linux 路径 `/home/zeta/workspaces/project-a` 和 `/home/zeta/workspaces/project-b`。Tab 1/2 属于 A，Tab 3/4 属于 B。它们是画面 fake data，不对应宿主机目录。
- 每个 TUI/TSP 工作区镜头都在底部状态行或 composer 附近显示当前 Linux 路径和分支。参考用户截图的路径位置和层级，路径本身用 Zeta 视觉语言重画。只借鉴深色面板、细边框、紧凑状态信息和消息层级，不出现参考产品名称、标志或原生皮肤。
- TUI 是终端字符网格，有光标、流式文字和终端风格工具卡。TSP 是 guest 发 UI 树、由 Zeta Terminal host 原生布局绘制并接收输入的 surface，不是浏览器 UI，也不等于给终端截图套卡片。
- Tab 4 的 TUI 与 TSP 用 match-cut 表示同一 session 与同一事件流。不要暗示它们是两个实时副本。
- 手机 UI 全部原创，不出现第三方平台名称、logo、平台皮肤或支持承诺。若画外部 IM 入站，明确属于可选 zetacode serve 托管 session，不暗示 standalone zeta 监听 IM。
- 固定的假 fixture 离线驱动所有界面、鼠标和时间。Standard 主故事链保持 SRC-017 可追溯；Vibe、Team 用独立 showcase/room ID，避免伪造跨 session 连续性。不连接任何真实 session、agent、runtime、provider、model、channel、IRC、shell 或外部 API。

## 参考片拆解和首段技术决定

本地参考片约 99.7 秒，1280×720、30 fps。它用光标点击和界面状态变化建立操作因果，常在紧凑的 UI 操作段之间切入短暂的创作成果画面，再回到界面。可读性主要靠界面占屏、清晰的文字层级和短暂停顿。我们沿用这种“操作触发变化、成果回应操作”的节奏，改成近距离的 3D 终端摄影和有实体折痕的纸飞机，避免复刻它的产品界面或品牌。

两张补充截图确认了路径信息在底部工作区状态行或 composer 附近，而不是占据顶部标题。首段因此将 Project A 路径放在底部状态行，纸飞机落地并激活 Tab 4 时切换成 Project B 路径；收件面板显示同一条 `IRC-REQ-017`。截图仅作结构参考，所有品牌、标志和第三方 UI 元件均重新绘制。

当前先做约 7 秒的 3D hero 试片。Windows Blender 5.3.1 后台渲染负责显示器、灯光、摄像机、文字和连续折纸动画。Sculta 0.4.7 负责参数化显示器支架几何并导入 GLB。画面完全由本地 fake fixture 驱动。Blender MCP、Computer Use、ComfyUI 和 Godot 暂不参与，后台脚本可重复渲染且不占用鼠标窗口。该 7 秒片段是 80 秒故事板中的可视化验证，不代表整片已经完成。

## 完整分镜

| 时间 | 画面、事件与点击 | 镜头、可读性、灯光和转场 |
| --- | --- | --- |
| 00–05 | 暗色桌面上终端轮廓浮现，一条细线点亮 Tab 轨道。Zeta 标记首次显现。 | 斜上方近景，yaw −14°，推近 0.30 m；低频音乐缓起；反射只在空白边缘。 |
| 05–11 | 四个标签跨 Project A/B 两个工作区。通用光标点击 Tab 1 ZETA，底部显示 A 的 Linux 路径。 | yaw −14°→−5° 转向接近正视，前移 0.15 m；tab 字样和底部路径保持焦内；一次短 click。 |
| 11–20 | 左边原创手机显示群聊成员发告警、@Zeta，稍后 Zeta bot 回复。 | 手机正面特写，停留使长句可读；电脑在右后方虚焦。成员左侧冷灰蓝，bot 左侧绿色角色头，手机主人右侧暖色角色头。声效轻微。 |
| 20–27 | Project A 的 Tab 1 收到同一告警，来源 ID 可见。TUI 出现简短只读核查意图、逐字流动与停止光标。 | 焦点从手机拉到屏幕，底部显示 `/home/zeta/workspaces/project-a` 和分支信息。近推但不模糊文字。少量键入声，鼠标停顿后点击发送。 |
| 27–34 | `IRC-REQ-017` 从 Project A 的 Tab 1 发往 Project B 的 Tab 4。请求卡先折出机翼，再沿弧线飞行；抵达时 Tab 4 激活，卡片展开，底部 IRC 收件面板出现同一消息。 | 镜头跟随纸飞机，Tabs 2/3 虚焦但保留终端轮廓作空间参照。送达声、Tab 4 高亮、底部路径切换为 `/home/zeta/workspaces/project-b` 同步发生。 |
| 34–43 | Project B 的 Tab 4 Standard main 打开请求，启动两项不同检查；两个 worker 完成后各出现最终报告，main 点击查看并汇总。 | 近正视 TUI 画面，适度推近。底部持续显示 Project B 路径。呈现命令、参数、spinner/进度/完成及报告卡。worker 只交付 report，不向 main 发 IRC。 |
| 43–50 | Tab 4 main 用 IRC 将答案回复 Tab 1。这个反向 peer 卡是新事件，不能复用问题 ID。 | 机位沿 tab 轨道平滑短移。只让答复卡扁平滑动，避免重复折纸主视觉。 |
| 50–57 | 点击 Tab 2，进入 Project A 的独立 Vibe 演示上下文；director 分派和原告警主题一致的检查，显示 worker 状态并读取最终报告。它不是前一段 Standard task 的 child。 | 轻微倾斜后缓慢绕行；底部路径和工具状态保持锐利。不显示 IRC，也不演出 director 直接用编辑工具。 |
| 57–65 | 点击 Tab 3，进入 Project B 的独立 Team 演示房间。Team Hub 有 Team main 和两个一级 worker。Verify 对边界规则有疑问，向同级 Runner 发 IRC 问题、收到回答并在 Team room 留结论。 | 近正视，底部路径明确显示 Project B。焦点依序 roster → 有 From/To 的 IRC 卡 → room update。worker↔worker IRC 仅在本段展示。 |
| 65–71 | 回 Tab 4 的同一事件序列，match-cut 换成 TSP 原生 UI。光标点开消息卡，composer 展示清楚 focus，路径仍是 Project B。 | 从轻斜角转近正面后停稳。屏幕文字锐利无镜头光斑；底部路径显示在 composer 附近；label “同一会话 · 不同呈现”；不是网页截图。 |
| 71–76 | 手机主人追问哪一步失败；bot 在同一群聊给出结论及来源。手机与电脑先并景后对焦手机。 | 只突出一张 provenance 2D 卡片；不画逻辑拓扑图。手机消息双方角色名、气泡方向和色彩仍一致。 |
| 76–80 | 四 Tab 模糊作背景，Zeta 标记和一句可换译片尾文案。 | 正对屏幕、缓慢定帧、淡出；音乐轻收尾。 |

## 纸飞机规格

屏幕左上为 (0,0)，右下为 (1,1)，Z 是相对屏幕景深米数。分镜基准曲线 P0=(0.24,0.52,0.03)、P1=(0.31,0.20,0.15)、P2=(0.67,0.19,0.12)、P3=(0.78,0.47,0.035)。使用 cubic Bézier，飞行 2.75 秒、ease-in-out cubic，机头沿切线，roll 平滑限制在 ±12°、最高抬升约 0.16 m。Blender 试片将端点放在 Tab 4 内容区，避免压住顶部状态栏。

卡片局部帧：0.00 s 平展卡浮起；0.25 s 中线折到 35°；0.48 s 两翼展开到 68°；0.72 s 刚性纸飞机锁定起飞；2.50 s 到点减速；2.75 s 落下；2.88–3.42 s 两翼反折复原为同一张 IRC 卡；2.88 s Tab 4 同帧激活。用分片 mesh/crease 真正折纸，禁止单平面图像二维扭曲。卡片带 `IRC-REQ-017`、Project A → Project B 和来源 `SRC-017`。抵达后底部收件面板显示相同 ID 与请求正文。

收件时同一 mesh 从折纸形态连续展开，scale 1.18→1.45；随后底部 IRC 收件面板轻微展开，先显示 From/To 与事件 ID，再延迟显示正文。纸面标签和收件面板保持同一 `IRC-REQ-017`，不生成替代卡片。主代理答复用扁平卡滑行；IM 入站则是另一种原创手机来源卡，不能共享协议造型。

首个 7 秒 hero 的实现时间为：00.0–1.5 s 终端和 Project A 路径、鼠标点击；1.5–2.0 s 请求卡浮起；2.0–2.6 s 折成纸飞机；2.0–4.8 s 沿弧线飞行；4.8–5.0 s 到达并激活 Tab 4；5.0–5.5 s 同一张纸展开成请求卡；5.0–5.3 s 底部状态路径切换为 Project B；5.0–5.8 s 底部 IRC 收件条逐项显示 ID、来源与正文；5.8–7.0 s 保持可读构图。这个切片验证点击、折叠、跨工作区传递和收件 UI 的同步。

## 手机、电脑和 2D 卡片

手机左、电脑右。屏幕内容先正面构图再合成到设备模型，俯角不能挤压可读性。成员、bot、手机主人由方向、身份标签、不同颜色共同识别，颜色不能是唯一线索。

IM-CHAT-03 气泡边缘抽出带 SRC-017 的 2D 来源卡，短程进入 Tab 1。内部 IRC-REQ-017 是带 From/To 的独立消息卡并变纸飞机。答复平面滑回 Tab 1。时刻上只突出一张在途卡。不做“逻辑链路图”、拓扑、射线或多条线。手机群聊使用原创中性外观，不仿任何外部客户端。

## 数据、语言与工具呈现

shotlist.json 是完整时间线和 fixture 唯一权威，fake-data-timeline.csv 是便于动画师阅读的轻量表。数据包括绝对秒点、发送者/收件者、事件与 parent ID、状态和中英文字串。渲染由 frame index 驱动并固定 seed，同输入、语言和分辨率逐帧确定。所有 UI 文案、Tab 辅助文字、IRC 卡、手机气泡、鼠标提示、片头片尾都从 locale key 读取。切换 zh-CN/en 不改变时间、空间位置、ID、模式或运动。

| 时间 | 假事件 | 动画状态 |
| --- | --- | --- |
| 12.20 | MSG-001 群友告警，引用 SRC-017 | 输入气泡 |
| 13.45 | MSG-002 Zeta bot 简短确认，parent MSG-001 | 送达提示 |
| 20.60 | SRC-017 由可选 serve 拥有的 IM 入站送达 Tab 1 session | 同来源卡显示 |
| 22.40 | TRIAGE-01 ZETA 的 TUI 核查意图 | stream → caret pause |
| 27.60–34.00 | IRC-REQ-017 从 Project A (`/home/zeta/workspaces/project-a`) 的 Tab 1 ZETA main 发往 Project B (`/home/zeta/workspaces/project-b`) 的 Tab 4 Standard main，parent SRC-017 | 折纸、飞行、路径切换、解折和底部 IRC 收信 |
| 35.10–43.00 | STD-TASK-01/02 检查；STD-RPT-01/02 最终报告 | child 报告完成，main 阅读；没有 worker IRC |
| 44.00–49.40 | IRC-REPLY-017 Tab 4 Standard main → Tab 1 | 单独 peer answer |
| 51.20–55.00 | SHOWCASE-VIBE-01 → VIBE-RUN-02/03 与 VIBE-RPT-01/02 | 独立演示上下文；director 派发并读取 report；没有 worker IRC |
| 59.20–64.80 | IRC-TEAM-04/05 Team 一级 worker peer 问答；TEAM-ROOM-EVT-08 | 问答、随后记录房间 |
| 72.00 | MSG-003 手机主人追问，parent SRC-017 | 右侧 user 气泡 |
| 73.10 | MSG-004 bot 回答，引用 SRC-017 | 原会话完成闭环 |

fake fixture 要求 Standard 和 Vibe 子代理最终结果到 parent 的 event 是 report，不是 IRC；只有 Team 第一层 worker peer 对话有 IRC。逐事件检查时间、sender、recipient、room/conversation/session、父事件和 ID。错误 fixture 直接失败。

## 技术落点和交付步骤

- 3D 主路线已定为 Blender，使用独立后台命令渲染，不打开或控制用户桌面。Sculta 只负责支架等参数化实体模型，最终镜头、灯光、显示器和纸折动画都由 Blender 统一管理。Windows Store Blender 5.3.1 与 Sculta 0.4.7 已在 `temp/promo/tools/` 做工作副本。
- 不安装 Blender MCP，不启用 Computer Use，也不引入 ComfyUI。它们对确定性的产品界面动画没有必要，且 GUI/生成任务可能占用窗口或争用 GPU。Remotion 暂留作后期字幕/片头文字备选，不承担 3D 主渲染或 TSP renderer。
- TUI/TSP 屏幕必须使用 fake fixture 独立绘制。参考截图的底部路径和分支状态位置，中文与英文文案都由 shotlist locale key 替换；Linux 路径是固定假数据。
- TUI 与 TSP 各自从 fixture 绘制，不能共用一个假网页截图。视觉参考本仓库自有的 packages/coding-agent/src/ui/tools/irc.tsx、ui/styles/tools/irc.ts、ui/styles/panels/active-team-workspace.ts、terminal/frontend/app/view/term/tsp/renderer.css 与 renderer.tsx、packages/wire/src/tsp.ts；共享设计语言看 document/agents/surface/design-tokens.md。本地 TSP-sdk 了解它的 surface 与节点构造。只读实现，不 import 或启动实际运行时。
- 屏幕正面完成排版再贴进三维镜头；底部路径在最终透视中至少保留 18 px 等效字高，正文中文初始尝试 32–38 px、英文 28–34 px。反光只落空白，不遮字；浅景深不能糊屏幕。
- 7 秒 hero 已进入 Blender 动画验证。先核对折纸连续性、Tab 4 同步打开、Project A/B 底部路径切换和 IRC 收件面板，再渲染 zh-CN/en 两版；完整 80 秒片仍按后续 animatic 分阶段制作。
- 代码、参考片、音频、frames、captures 只放 gitignored 的 temp/promo。assets/promo 只放可追踪分镜资料、自制关键帧、最终压缩片。不要添加真实平台名称、产品 logo、外部 UI、真实运行输出或 token 证据。

## 实现代理 handoff 和验收

严格按本文和 shotlist.json，先做静态 keyframe → bilingual animatic → 再决定重型 3D。不得扩写产品范围或真实运行产品功能。验收要能查出：群聊 MSG-001 → SRC-017 → IRC-REQ-017 → Tab 4；纸飞机承载正确 From/To 且落点与 Tab 激活同步；Standard worker 只交最终报告而答复由 Standard main 发出；Vibe 无 IRC；Team 一级 worker IRC 只出现在 Team；TUI 与 TSP 是同一会话同一事件两种可辨呈现；手机来回使用原生 fake IM 设计；语言更换不影响任何时间和动画；整个回放不执行 runtime、shell、provider 或真实 API。

