# YEDP Edit

<img width="1920" height="1040" alt="image" src="https://github.com/user-attachments/assets/fd11e26e-2139-43f2-8be3-edbb61d8f082" />

> A fast, frictionless desktop video editor built with Electron, React, TypeScript, WebGL2, WebAudio, and FFmpeg — with local AI production tools integrated directly into the timeline workflow.

---

## Key Features

### Timeline & Non-Linear Editing
- **Exact Integer Time (`Ticks`)**: Frame-accurate timeline math (`705,600,000` ticks/sec) with zero 1-frame gaps or NTSC drift.
- **Multi-Track Editing**: Linked Video/Audio tracks, Multi-Clip (Video + Audio) Synchronized Group Move, Track Renaming, Deep Audio/Frame Zoom (`200 peaks/s` viewport-culled waveforms), Select, Blade (`S` / `Ctrl+K`), Trim, Ripple Delete, Slip (`Y`), Rolling Edit (`Alt+Drag`), Snapping, Markers, and Alternate Clip Takes (`[v1 ▾]`).
- **Project Organization, Replace Footage & Archiving**: Nested project folders with two-tier color labels, Bin sorting, `Reveal in Project Panel`, Replace Footage with impact analysis & AI recalculation, unified `AI_Media/` portable relative project storage, and `File -> Archive Project...` bundling source media, `AI_Media/`, and cache.
- **Source Monitor Sub-Clips**: Set `I`/`O` points in Source Monitor and Insert/Overwrite directly to the timeline.
- **Speed & Keyframes**: Smooth speed ramps with easing presets, reverse playback, freeze frames (`Shift+F`), and property keyframe animation.
- **Rich Text & Titles**: System font support, outline, drop shadow, glow, pill backgrounds, and inline on-canvas editing.

### WebGL2 Compositor & Color Grading
- **Real-Time GPU Pipeline**: 2D Transform, Crop, Opacity, Blend Modes (`Normal`, `Screen`, `Multiply`, `Overlay`), Adjustment Layers, and Film Finisher (Grain, Halation, Deflicker).
- **Multi-Mask Stack & Color Key**: Rectangle, Ellipse, Polygon, Lasso, and Magic Color Key with animated mask keyframes.
- **OKLab Color Grading, `.cube` LUTs & Scopes**: Exposure, Contrast, Saturation, Temperature/Tint, Split-Toning, `.cube` 3D LUT import & `33×33×33` `.cube` LUT export with full GPU/Snapshot/Export parity, plus RGB Parade / Luma / Histogram scopes.
- **Integrated Shot Matcher**: Reference/Target Split-Wipe comparison and Web Worker perceptual color solver with single-Undo Batch Match.

### Audio Engine & Voice Processing
- **Real-Time WebAudio DSP**: Gain, Fades, Warmth, De-Esser, Room Air, and a dedicated Canvas2D Stereo VU Meter.
- **AI Voice Cleanup & Auto-Ducking**: Neural speech denoise (`arnndn` + RNNoise `bd.rnnn`) and 1-click dialogue auto-ducking.
- **Offline AI Stem Splitter**: Separate vocals and background music using `UVR-MDX-NET-Voc_FT.onnx`.

### Local AI Production Tools (100% Offline)
- **AI Subject Auto-Mask**: Robust Video Matting (`rvm_mobilenetv3_fp32.onnx`) for automatic foreground isolation.
- **AI Object / Watermark Inpainting**: Cropped-ROI `LaMa` (`lama_fp32.onnx`) ONNX inference.
- **AI Frame Interpolation**: `RIFE` (`rife-ncnn-vulkan`) 2x/4x optical-flow smoothing.
- **AI Clip Upscaling**: `Real-ESRGAN` (`realesrgan-ncnn-vulkan`) non-destructive variant swapping.
- **Offline AI Captions & Silence Stripper**: `whisper.cpp` (`ggml-base.en-q5_1.bin`) transcription to editable Subtitle clips and `.SRT` export.
- **Smart Auto-Reframe & Scene Cut Detection**: Automatic `9:16` / `1:1` / `4:5` reframing and FFmpeg `scdet` scene cut splitting.
- **Deterministic Export & Batch Queue**: NVENC hardware encoding with `libx264` fallback, pixel-identical WebGL2 compositor pipe, and multi-preset batch export queue.

---

## Tech Stack & Architecture

- **Desktop Shell**: Electron 40, Node.js, Custom `media://` HTTP 206 byte-range streaming
- **Frontend**: React 19, TypeScript, Vite, Zustand, WebGL2, WebAudio, Canvas2D
- **AI & Media Sidecars**: `onnxruntime-node`, FFmpeg / FFprobe, `rife-ncnn-vulkan`, `realesrgan-ncnn-vulkan`, `whisper.cpp`
- **Segmented System Design**: Isolated modules under `src/systems/*` with strict barrel exports, pure `core` state/command reducers, and `ProcessWatchdog` sidecar lifecycle management.

---

## Getting Started (Development)

### Prerequisites
- **Node.js** 20+ and **npm**
- **Windows 10/11 (x64)**
- **FFmpeg & FFprobe** (`ffmpeg.exe`, `ffprobe.exe` in `bin/` or system `PATH`)

### Install & Run
```bash
npm install
npm run dev
```

### Verify & Test
```bash
npm run verify   # Runs architecture guardrails, TypeScript checks, and Vitest suite
npm run build    # Builds Vite frontend (dist/) and Electron main/workers (dist-electron/)
```

### Local AI Models & Binaries (`bin/`)
YEDP Edit can automatically download optional AI runtimes/models on demand into the app's writable `bin/` directory, or load pre-staged binaries from `bin/`:
- `bin/ffmpeg.exe` & `bin/ffprobe.exe`
- `bin/realesrgan/` (`realesrgan-ncnn-vulkan.exe` + models)
- `bin/rife/` (`rife-ncnn-vulkan.exe` + models)
- `bin/whisper/` (`whisper-cli.exe` + runtime DLLs)
- `bin/models/` (`rvm_mobilenetv3_fp32.onnx`, `UVR-MDX-NET-Voc_FT.onnx`, `lama_fp32.onnx`, `ggml-base.en-q5_1.bin`, `bd.rnnn`)

---

## License

This project is licensed under the **MIT License** — see the [LICENSE](./LICENSE) file for details.
