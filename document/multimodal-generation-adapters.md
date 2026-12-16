# 多模态生成适配与模型发现

本文记录图片、语音、音乐与视频生成的模型发现路径，以及当前仍需硬编码模型名称/种类的文件，供平台模型迭代或接入本地服务（如 ComfyUI）时定位。

## 原则

- **传输实现不写死模型名**：`packages/ai/src/{images,speech,transcription,video}` 按 `model.api` 分派，请求体里的模型使用 `model.requestModelId ?? model.id`。新增模型优先通过 `models.yml`、catalog 行或模型发现进入 `Model<Api>`，不改传输代码。
- **API 协议决定派发，catalog 决定种类**：`kind-apis`（provider KDL）把 `image/tts/stt/video/embedding/rerank` 映射到 runner API；`/v1/models` 等协议发现只负责列举模型和可用元数据。
- **输出种类与输入模态分开**：`kind: "video"` 是视频生成 runner（输出视频，`input` 通常是 text/image）；接受视频输入的聊天 LLM 仍是 `kind: chat`，只在 `input` 中包含 `video`。终端/TSP 不播放视频生成结果；输出是 `.mp4`/`.webm` 文件，交给系统播放器或浏览器打开。
- **模型列表优先来自平台**：有 `/v1/models`、Gemini `models`、OpenRouter `/api/v1/models` 等列表时由 provider model manager 动态获取。平台列表不包含媒体模型（或缺少种类字段）时，才在 catalog seed / 规则中写默认值。

## 模型发现路径

| 层 | 位置 | 作用 |
|---|---|---|
| 协议发现 | `packages/coding-agent/src/config/model-discovery.ts` | 自定义 provider 的 `openai-models-list` / `ollama` / `llama.cpp` / `lm-studio` / `litellm` / `openrouter` 发现；`extractOpenAIModelsListOutputTask` 把行声明的唯一输出模态（`image`/`speech`/`transcription`/`embedding`/`video`）映射到 runner API；`video` 需要 provider 的 `kind-apis.video` 才会路由 |
| Provider manager | `packages/catalog/src/provider-models/*.ts` | 内置 provider 的运行时发现，例如 `openaiModelManagerOptions`、`xaiModelManagerOptions`、`googleModelManagerOptions`、`openrouterModelManagerOptions`、MiniMax 的 `minimaxModelManagerOptions` |
| 种类映射 | `packages/catalog/src/compat/rules/providers/<id>.kdl` 的 `kind-apis` | 把 catalog 种类映射到 runner API |
| 静态参考/种子 | `packages/catalog/src/compat/rules/providers/<id>.kdl` 的 `seed` 与 `models` 规则 | 平台不列出媒体模型时的默认行；`seed` 只在 manager 合并或 `gen:models` 生成时进入静态目录 |
| 生成快照 | `packages/catalog/src/models.json`（由 `bun run gen:models` 生成）、`packages/catalog/src/compat/rules.json`（由 `bun run gen:compat` 生成） | 前者是离线 bundled 快照，后者是 KDL 规则编译产物；`gen:compat` 不会刷新 `models.json` |

### 平台列表能力核查（2026-12）

| 平台 | 列表接口 | 是否列出媒体模型 | 当前处理 |
|---|---|---|---|
| OpenAI | `GET /v1/models` | 聊天为主；图片/语音行随账号可见但无统一模态字段 | Chat 由 `/v1/models` + bundled 参考发现；图片经 `generate_image`（`openai-responses` hosted tool / `openai-images`），TTS（`gpt-4o-mini-tts`/`tts-1`/`tts-1-hd`）与转录模型在 KDL seed + `models.json`；没有视频生成行 |
| Google Gemini | `GET /v1beta/models` | 列出 Gemini 模型；图片模型与聊天共享 `generateContent`，无独立种类字段 | `googleModelManagerOptions` 动态获取；已捆绑参考保留 `image` kind；新图片 SKU 需参考/规则或 `models.yml` `kind: image` |
| xAI / xAI OAuth | `GET /v1/models` | 返回 chat、image、voice、STT 行（由 xAI 注释记录）；列表本身不完整标注 runner | 聊天由 manager 过滤；`grok-imagine-image`、`grok-tts` 在 KDL/taxonomy/behavior 规则中标记 |
| OpenRouter | `GET /api/v1/models` | 带 `architecture.modality` / `output_modalities`，可识别 `image`/`speech`/`transcription`；视频/音频仍可能歧义 | 通用映射处理 image/speech/transcription；视频模型（Veo/Hailuo/Wan）和转录 slug 由 `openrouter.kdl` seed 列出 |
| MiniMax | `GET /v1/models` | **只列出聊天模型**（OpenAI 兼容列表）；TTS 与 H3 video 不在其中 | `minimaxModelManagerOptions` 动态发现聊天模型，并把 `minimax.kdl` 的 TTS/video seed 合并到静态集合 |
| DeepInfra | `GET /v1/openai/models` | 有 tags，但当前管理器只保留 chat；TTS 行由 seed 提供 | TTS 种子在 `deepinfra.kdl` |
| Z.AI | 聊天模型列表 | ASR 模型不在聊天列表规范中 | `glm-asr-2512` seed 在 `zai.kdl` |
| Xiaomi MiMo | 聊天模型列表 | ASR 模型不在其中 | `mimo-v2.5-asr` seed 在 `xiaomi.kdl` |
| 腾讯云 ASR / 火山引擎 ASR | 各自控制面 API，不是 OpenAI `/v1/models` | 否 | `tencent-asr` / `volcengine-asr` runner；模型 ID 是引擎/resource 名，通过 `models.yml` 显式配置 |

## 多模态生成硬编码位置清单

以下是模型名/模型清单/种类规则实际出现的位置；传输客户端本身不包含模型名。

| 位置 | 内容 | 适配方式 |
|---|---|---|
| `packages/catalog/src/compat/rules/providers/openai.kdl` | `gpt-transcribe`、`whisper-1`、`gpt-4o-transcribe*`、`gpt-4o-mini-tts`/`tts-1`/`tts-1-hd`（默认 voice `alloy`、speech-formats）、embedding、decisions、Daybreak 等 seed；`kind-apis`（image→`openai-responses`，stt→`openai-transcriptions`，tts→`openai-speech`） | 平台新增模型后加/改 seed 行，跑 `gen:compat` + `gen:models --provider openai`，或等 `gen:models`；不要改 `packages/ai` |
| `packages/catalog/src/compat/rules/providers/openai-codex.kdl` | `gpt-image-2` hosted image 行 | 同上 |
| `packages/catalog/src/compat/rules/providers/google.kdl` | `gemini-decision-1` seed、`gemini-3.1-flash-lite-image` kind 规则、`kind-apis.image` | 新图片 SKU 在 `models` 规则中加 `kind "image"`，或靠 `models.json` 参考 |
| `packages/catalog/src/compat/rules/providers/xai.kdl` / `xai-oauth.kdl` | `grok-tts` seed、`grok-imagine-image` kind、`kind-apis`（image/tts） | 更新 KDL；xAI `/v1/models` 的媒体行需避免落入聊天挑选器 |
| `packages/catalog/src/compat/rules/providers/openrouter.kdl` | 图片/转录/视频 seed 与 `models ... kind`（`google/veo-3.1`、`minimax/hailuo-3`、`alibaba/wan-2.7` 等） | 直接在 seed/kind 行增改 |
| `packages/catalog/src/compat/rules/providers/deepinfra.kdl` | TTS `openai-speech` seed 行 | 同上 |
| `packages/catalog/src/compat/rules/providers/zai.kdl` | `glm-asr-2512` STT seed | 同上 |
| `packages/catalog/src/compat/rules/providers/xiaomi.kdl` | `mimo-v2.5-asr` STT seed | 同上 |
| `packages/catalog/src/compat/rules/providers/minimax.kdl` | `speech-2.8-hd`/`turbo`、`MiniMax-H3`/`Highspeed` seed；`kind-apis`（tts/video） | 平台媒体模型迭代时更新这里；MiniMax `/v1/models` 只给聊天行，媒体名只能靠这里或用户 `models.yml` |
| `packages/catalog/src/compat/rules/classes/openai.kdl`、`classes/xai.kdl` | `image-model` 默认同 provider 图片模型（如 `gpt-image-2`、`grok-imagine-image`） | 更新默认可用的图片模型 |
| `packages/catalog/src/compat/rules/runtime/behavior.kdl` | 媒体排布：`openai-responses` 排除前缀、`models ...` 生成图操作/列表、xAI 媒体前缀排除、`xai-oauth` 等 | 更新前缀/白名单；这里属于模型路由策略，不是传输实现 |
| `packages/catalog/src/compat/rules/taxonomy/*.kdl` | 图片家族、alias、厂商命名（如 `gpt-image-*`） | 新命名族时加 taxonomy |
| `packages/coding-agent/src/config/model-discovery.ts` | 通用的输出模态 → runner API 映射；`video` 依赖 `kind-apis.video`；`extractOpenAIModelsListOutputTask` | 新协议/新模态在此扩展，避免写模型 ID |
| `packages/coding-agent/src/config/models-config-schema-bundle.ts` | `api`、`kind`、`discovery.type` 的 YAML schema | 新增 runner API / discovery 协议时更新 |
| `packages/catalog/src/types.ts` | `RUNNER_APIS`、`RUNNER_API_KINDS`、`SPEECH_FORMATS`、`IMAGE_GENERATION_APIS` | 新增 runner API 时登记 |
| `packages/coding-agent/src/tools/image-providers.ts`、`settings-zh.ts` / `settings-schema.ts` | 图片 provider 顺序和 UI 文案（文案中提到的 `gpt-image-2` 仅作示例） | 文案可写家族名；provider 顺序与设置选项 |
| `packages/coding-agent/src/tools/tts.ts` / `prompts/tools/tts.md` | TTS 后端分派、xAI/MiniMax 默认 voice、工具说明 | 新后端接入；模型名仍来自 `Model` |
| `packages/coding-agent/src/tts/models.ts`、`packages/coding-agent/src/stt/models.ts` | 本地 Phonon / Parakeet / Fluid 等内置本地模型 | 本地模型表；和云端模型分开 |
| `packages/ai/src/providers/openai-responses-wire.ts` | OpenAI hosted image tool 的 TypeScript 联合类型（`gpt-image-*` 示例值） | 上游协议类型；实际请求使用模型选择与 provider 返回模型 |
| `packages/ai/src/speech/minimax-speech.ts` | **仅默认 voice** `English_expressive_narrator`；模型 ID 来自 `model.id` | voice 不是模型名 |
| `packages/ai/src/speech/xai-tts.ts` | 默认 voice `eve` / sample rate 等；模型 ID 来自 `model.id` | 同上 |
| `packages/ai/src/speech/*`、`transcription/*`、`video/*`、`images/*` | 无模型名常量；按 `model.api` 分派 | 新模型无需改这里（除非新 API 协议） |

### 两种用户配置方式

1. **改 catalog seed / kind**（内置 provider）：改 `packages/catalog/src/compat/rules/providers/<id>.kdl`，跑 `bun run gen:compat`；若 provider 有 runtime manager，确认 `MODEL_MANAGER_FACTORIES` 会合并 seed（MiniMax 已在 `minimaxModelManagerOptions` 合并）。
2. **用户自定义模型**：`models.yml` 里直接指定 `id`、`api`、`kind`，无需改代码：

```yaml
providers:
  my-minimax-media:
    baseUrl: https://api.minimax.io
    apiKey: MINIMAX_API_KEY
    models:
      - id: speech-2.8-hd
        api: minimax-speech
        kind: tts
      - id: MiniMax-H3
        api: minimax-video
        kind: video
```

## 本地服务与 ComfyUI

- 当前内置本地发现只覆盖 `ollama`、`llama.cpp`、`lm-studio`、`apple-foundation-models` 和 OpenAI-compatible 的 `openai-models-list` / `litellm` / `proxy`。**ComfyUI 没有专用适配器**：它的原生 API 是工作流图接口（`/object_info`、`/prompt`、`/history`、`/view`），不是 OpenAI `/v1/models` 或 `/images/generations`，不能靠现有 generic discovery 直接列出/调用模型。
- 接入 ComfyUI 时需要新增（或通过兼容网关转换）：
  1. `discovery.type` 扩展（`packages/coding-agent/src/config/models-config-schema-bundle.ts` + `model-discovery.ts`）或自定义 `ModelManagerOptions` 工厂（`packages/catalog/src/provider-models/`）；
  2. runner API（`packages/catalog/src/types.ts` 的 `RUNNER_APIS`/`RUNNER_API_KINDS`；图片/视频工具或 Pages `media.*` 的分派）；
  3. 配置/文档与测试。当前记录为**未接入**，不应在代码中假称支持。
- 如果 ComfyUI 前置了 OpenAI-compatible 网关（暴露 `/v1/models`、`/v1/images/generations` 等），可以先用 `models.yml` 的 `api: openai-images` + `discovery.type: openai-models-list` 接入；kind 用 `models` 覆盖或行输出模态自动识别。

## MiniMax 音乐

- MiniMax 音乐生成 API（`POST /v1/music_generation`）官方文档注明：**自 2026-08-20 起付费接口不再面向新用户**，历史付费用户可用；免费接口停止；开源权重在 Hugging Face / ModelScope（MiniMax-Music3）。
- 当前 catalog 没有 `music` 模型种类/runner，也没有音乐工具；如需接入，先补 ADR 与 `ModelKind`/`RUNNER_APIS`/工具面的契约，不应借 `tts` kind 混用。本地/自托管音乐模型同样先走这一契约。

## 验证与维护

- 改动 catalog seed 后运行 `bun run gen:compat`；改 runtime manager 时补对应测试。
- 媒体传输测试不需要真实网络：注入 `fetch` 断言 URL、授权、请求体和错误映射。
- 任何平台出现新的媒体列表接口或新模态时，优先更新本文件的平台表与硬编码清单；传输实现只按 `model.api` 分派。
