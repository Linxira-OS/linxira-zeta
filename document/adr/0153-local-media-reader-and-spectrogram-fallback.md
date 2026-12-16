# 0153. Local media reader and audio spectrogram fallback

- **Status:** Accepted
- **Date:** 2026-12-16
- **Deciders:** Zeta owner (overnight implementation mandate)
- **Links:** [0151](0151-provider-scoped-multimodal-input.md), [0152](0152-client-video-execution-and-provider-video.md), [0149](0149-media-capabilities-and-discovery.md)

## Context

Native video/audio input is provider-scoped: Moonshot, OpenAI GPT-6.3, StepFun, and Gemini
chat rows accept video on their wire, but Anthropic, Bedrock, text-only rows, and local vision
models do not; audio similarly exists only on some rows. `read` already produced a six-frame
contact sheet for image-capable models, and OpenAI client-mode `video_read` needs local
metadata, bounded JPEG frame extraction, and 24 kHz mono WAV extraction.

Audio-only fallback was metadata plus a STT hint. Some vision-language models can interpret
spectrogram images: a few-shot study got 59% on ESC-10 environmental sounds (GPT-4o) and a
2026 benchmark found frontier VLMs can choose a spoken word among ten options 64–76% of the
time, but phonetic transcription benchmarks remain near chance and open-ended speech reading
is only ~6–11%. Spectrograms are useful visual summaries for sound events, rhythm, pitch, and
loudness, not a replacement for speech recognition.

## Decision

1. **Share one ffmpeg/ffprobe media utility.** `packages/ai/src/utils/local-media.ts` provides
   `probeLocalVideo`, `readLocalVideoFrames` (interval, fps, crop, size, JPEG data URLs with
   frame/count/size limits), `readLocalVideoAudio` (24 kHz mono PCM16 WAV data URL), and
   `renderAudioSpectrogramDataUrl` (`showspectrumpic`, log scale, legend). All commands spawn
   ffmpeg/ffprobe with argument vectors (no shell), write only inside per-call TempDirs, clean
   up on every exit path, honor abort signals, and return safe diagnostic messages.
2. **Use the shared reader for OpenAI client video_read.** Provider video calls map to the
   utility and enforce the OpenAI limits (16,384 frames/read, 50 MiB JPEG/audio data URL, 512
   MiB inline media request budget).
3. **Add spectrogram fallback to `read` for vision-capable models.**
   - Audio files on models without native audio but with `image` input (≤25 MiB) attach a
     spectrogram PNG plus text stating it is a derived visual approximation and cannot reliably
     transcribe speech; text-only models keep metadata and the STT hint.
   - Bare video reads on image-capable models without native video (or over the provider's
     native limits) attach the existing contact sheet plus an audio spectrogram when the video
     has an audio track. Timestamp/frame selectors remain single-frame reads.
   - The spectrogram is generated only with size/abort fallback; if ffmpeg fails the existing
     metadata/contact-sheet behavior is preserved.
4. **Keep STT primary for speech.** Dictation/ASR remains the path for transcripts and exact
   speech; the spectrogram prompt explicitly warns against using the image as a transcript.
5. **Keep local multi-request behavior additive.** Non-OpenAI vision models inspect timestamps
   through normal agent `read` calls; no new provider-specific protocol is required for them.
   OpenAI client mode owns its own protocol loop because the API requires fulfilling
   `video_metadata_call`/`video_read_call` items.

## Consequences

- `read` results for vision-only models may include a second image (spectrogram) for audio
  files and videos with audio; token cost rises accordingly and is bounded by the existing
  image resize/size limits.
- Audio/video decoding still requires system ffmpeg/ffprobe; missing binaries preserve the
  text metadata fallback.
- The spectrogram is not a faithful audio channel: it can mislead models on lyrics, quotes,
  or detailed speech. The explicit warning text and STT-first guidance mitigate this.
- All parsing remains in-process with ffmpeg; callers handling untrusted media still own
  sandbox/resource isolation, as noted in OpenAI's video helper guidance.

## Alternatives

- **Send raw WAV audio to vision-only models:** rejected; they cannot consume audio content.
- **Treat spectrogram output as a transcript:** rejected; research shows near-chance phonetic
  transcription and low open-ended speech accuracy; STT is strictly better for speech.
- **Duplicate ffmpeg logic in each provider/tool:** rejected; one shared utility keeps limits,
  temp cleanup, and diagnostics consistent.
- **Add provider-specific frame protocols for every provider:** rejected; only OpenAI defines
  the client `video_read` protocol, while other agents can use ordinary timestamp reads.

## Links

- [Local media utility](../../packages/ai/src/utils/local-media.ts)
- [OpenAI video loop](../../packages/ai/src/providers/openai-video.ts)
- [Read tool](../../packages/coding-agent/src/tools/read.ts)
- [Vision Language Models Are Few-Shot Audio Spectrogram Classifiers](https://arxiv.org/abs/2411.12058)
- [Seeing isn't Hearing: Benchmarking Vision Language Models at Interpreting Spectrograms](https://arxiv.org/abs/2511.13225)
- [SpectroBench: Can Vision-Language Models Read and Draw Voice?](https://arxiv.org/abs/2612.15377)
- [OpenAI client-side video example security note](https://github.com/openai/openai-python/tree/main/examples/responses/client_side_video_understanding)
