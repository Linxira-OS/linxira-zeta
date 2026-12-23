# Zeta Terminal 宣传片

项目素材放在 `assets/promo/`，代码、参考片抽帧和临时渲染放在 Git 忽略的 `temp/promo/`。当前方向是 [一窗四标签 v2](one-window-four-tabs/direction-v2.md)。

## 当前决策

- 建议 90 秒、16:9、1920×1080、30 fps，分 9 个场景，突出 4 项能力。纯 TUI、TSP、内置 IM，以及 Standard / Vibe / Team 协作。
- 采用 Remotion + React + CSS 的 Web 2.5D 路线。先做 540p、12 fps animatic，再决定最终画面细节。当前不使用 Blender 或 Sculta。
- `shotlist-v2.json` 是新版场景时间线草案。双语文案、fake fixture、TUI 与 TSP 状态由离线数据驱动。
- 之前生成的 7 秒 Blender 纸飞机片不符合新的场景和风格判断，标记为废弃试验。它不是成片或风格样片。英文渲染已停止，完整片尚未制作。
- 所有外部 IM 与内部 agent IRC 都有各自的数据语义。Standard/Vibe 子代理交付报告，Team 一级 worker 才展示 IRC 协同。

| 路径 | 用途 |
| --- | --- |
| `one-window-four-tabs/direction-v2.md` | 新叙事、9 场景、技术路线与验收重点 |
| `one-window-four-tabs/shotlist-v2.json` | 90 秒场景时间线、双语文案与产品语义约束 |
| `one-window-four-tabs/fake-data-timeline-v2.csv` | 消息来源、agent 事件及其工作区路径速查 |
| `one-window-four-tabs/storyboard.md` | 旧版细分稿，供恢复原始需求时参考，不作为当前方向 |
| `one-window-four-tabs/shotlist.json` | 旧版 80 秒镜头数据，不再作为新片执行输入 |
| `one-window-four-tabs/stills/` | 旧版分镜草图和被废弃的 Blender 试片关键帧 |
| `one-window-four-tabs/final/` | 旧版 7 秒中文试片，保留作历史检查，不是成片 |
| `temp/promo/one-window-four-tabs/src/` | 旧 Blender 试验代码，暂不作为新路线基础 |
| `temp/promo/one-window-four-tabs/captures/` | 旧 Blender 试验帧 |
| `temp/promo/reference-deepseek-harness/` | 本地参考片的临时抽帧总览 |
| `temp/promo/tools/` | 本地工具副本，不跟踪入 Git |
