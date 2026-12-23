# Zeta Terminal 宣传片方向 v2

状态为新分镜基准，取代此前的纸飞机与 Blender 试片。这里只确定叙事和制作路线，不代表配音或最终发布参数已经决定。

## 建议基准

- 建议成片时长为 90 秒，16:9，1920×1080，30 fps。
- 全片分成 9 个场景，标题、界面、鼠标操作和转场共同讲故事，不依赖配音。
- 核心表达收束为 4 项能力。纯 TUI agent 工作流、Zeta Terminal 的 TSP 原生界面、内置 IM 入口、Standard / Vibe / Team 协作方式。
- 叙事从一条带来源标记的群聊告警开始，穿过两个项目工作区和 agent 协作，最后回到同一条群聊完成答复。
- Standard 与 Vibe 的子代理通过最终报告交付，主代理读取报告。只有 Team 模式一级 worker 展示 IRC 同级或向主代理的信息传递。
- Tab 1 是 Project A 的 ZETA。Tab 4 是 Project B 的 Standard zeta code。Tab 2 和 Tab 3 分别展示独立的 Vibe 与 Team 工作上下文。
- IM 入站由可选的 `zetacode serve` 持有的 session 展示。不得暗示 standalone ZETA 自己监听外部 IM。
- 不出现纸飞机、真实 IM 品牌、第三方平台名称、Logo 或平台支持承诺。

## 参考片观察

本地参考片时长约 99.7 秒，1280×720，30 fps。画面主要由产品界面展示、极简文字卡、界面内部的实际内容和少量透视或推移构成。它通过短标题切分主题，再让界面操作和结果接管画面。它没有依赖连续的实体设备三维运镜。

可借鉴的是“短标题建立功能主题，紧接着展示一次输入、过程和结果”的节奏，以及明亮标题卡与深色产品界面的交替。不可照搬其品牌、UI、文本、Logo 或素材。

## 九场景时间表

| 时间 | 场景 | 画面与信息 | 屏幕和运动 | 声音点 |
| --- | --- | --- | --- | --- |
| 00–05 | 开场与工作空间 | 四个 tab 以一条清晰的工作台界面出现，Project A 与 Project B 路径提示建立空间关系。标题提出“从消息到可追踪的协作”。 | 2D 界面由暗到亮，轻微推近，tab rail 依次点亮。 | 短促启动音、低频音乐起势 |
| 05–15 | IM 来源 | 原创群聊界面收到一条构建告警并 @Zeta。群友、bot、手机主人三种气泡层级清晰。告警带 `SRC-017` 来源标记，bot 先确认收到。 | 左侧手机式平面，右侧预留工作区。来源卡从气泡中抽出，带标签和摘要，不画拓扑线。 | 消息到达、轻提示 |
| 15–26 | 纯 TUI 工作 | Tab 1 的 ZETA 阅读来源，逐字输入检查意图，展示真实终端网格、光标、工具开始、参数、spinner、输出和完成状态。 | 正视终端内容，文本增量出现。底部显示 `/home/zeta/workspaces/project-a`。 | 键入、工具启动、完成提示 |
| 26–36 | TSP 呈现 | 同一 session 从 TUI 切到 TSP 视图。保留 session、任务、路径和事件 ID，界面变成 Zeta Terminal host 原生绘制的工作面板。 | 用界面内的切换或 match cut 改变呈现层。镜头可有小幅横移，透视倾斜不超过约 4°。 | 平滑切换音 |
| 36–48 | 跨工作区请求 | Tab 1 的 ZETA 将 `SRC-017` 的摘要连同问题通过 main-to-main IRC 发给 Tab 4 Standard main。来源 ID 和 From/To 始终可见。 | 以可读的二维消息卡从 Project A 卡片区滑到 Project B tab。它是明确的 IRC 信封卡，不是纸飞机、射线或逻辑拓扑。Tab 4 被点击激活。 | 鼠标点击、消息送达 |
| 48–59 | Standard 处理 | Tab 4 Standard main 把任务分给两个 worker。两份最终报告先后出现，主代理阅读并整理答复。画面明确表示 worker 交付的是 report。 | 小型工具状态卡展开为报告卡，主代理答复回到 Tab 1。底部显示 Project B 路径。 | 两次完成提示、答复确认音 |
| 59–69 | Vibe 模式 | Tab 2 作为独立 Vibe showcase，director 拆解一个小型界面修复任务、安排 worker、收取报告。 | 短促的任务卡整理和报告汇合。没有子代理 IRC 气泡。 | 两次轻提示 |
| 69–81 | Team 与 IRC | Tab 3 的 Team Hub 中，一名一级 worker 遇到跨项目疑问，经 IRC 向同级 worker 或主代理询问，收到澄清后继续。 | IRC 卡片在 Team 会话区域内部出现，标明发送者、收件者和关联任务。镜头轻微拉近，避免拓扑图表达。 | 问询发送、回复送达 |
| 81–90 | 闭环与品牌收尾 | 回到同一手机群聊。用户发出追问，bot 基于 `SRC-017` 与已完成的协作结论答复。最后 2–3 秒落 Zeta 品牌收尾。 | 来源卡折叠回对应消息摘要，画面从手机与工作台双栏收拢到品牌字卡。所有文案支持 locale 替换。 | 消息送达、音乐收束 |

## 制作路线

采用 Web 2.5D。Remotion 管理帧时间线、双语渲染和成片导出，React 组件绘制 TUI、TSP、手机和消息卡。CSS 透视、遮罩、层次阴影、局部模糊、裁切和缓动提供有限空间感。界面排版优先使用可测量的 HTML/CSS 或 Canvas，标题与少量图标可用矢量素材。画面精致度来自排版、材质、光影层级、运动曲线和剪辑，而不是 SVG 元素堆砌。

暂不使用 Blender、Sculta 或完整 WebGL 场景。只有在后续镜头证明需要复杂空间遮挡或真实物体交互时，才单独评估 Three.js。第一轮先做 540p、12 fps 的低成本 animatic，锁定故事和可读性后再渲 1080p、30 fps。

TUI 使用固定字符网格、可控光标和逐事件文本流。TSP 展示为 Zeta Terminal host 绘制的 UI surface，不出现浏览器边框，也不把终端截图贴进网页壳。两种呈现共享同一个 fake event ID 和状态时间线。

所有文字从 locale 数据读取，运动、事件和布局不因中英文改变。路径使用合成 Linux 路径 `/home/zeta/workspaces/project-a` 与 `/home/zeta/workspaces/project-b`。fake fixture 离线驱动每个镜头，不运行 shell、agent、provider、IM 或 IRC 服务。

## 设计和验收重点

- 每场只传递一个主要信息。静态标题卡控制在 1–2 秒，界面过程留足阅读时间。
- 每个消息和报告都能从 sender、recipient、source ID、parent ID 中看出来源与去向。
- 终端正文、路径栏、tab 名和消息卡在最终 1080p 帧中清晰可读。透视、光效和景深不能遮字。
- 纯 TUI 与 TSP 必须有不同的布局语言，但状态 ID 和任务阶段一致。
- Standard / Vibe 不出现 worker-to-parent IRC。Team 一级 worker 的 IRC 不能被误读成普通子代理汇报。
- 手机气泡能区分群友、bot、当前用户。全片不出现第三方 IM 品牌或 UI 皮肤。
- 中文与英文版共用事件、节奏、路径与镜头，仅替换文案和必要的排版换行。
- animatic 通过后再渲染最终片。旧 Blender 纸飞机试片不作为质量或风格验收样片。
