# YEDP Edit — System Architecture & Engineering Blueprint

## 1. Core Architectural Pillars

YEDP Edit is built as a **desktop-first Electron + Vite + TypeScript + WebGL2 + WebAudio + FFmpeg/NVENC** application on Windows. To keep everyday editing fast, stable, and immune to cascading regressions as AI tools are added, the codebase enforces **four non-negotiable engineering pillars**:

1. **Pure Data Core (`src/systems/core/`)**: Timeline state, edits, undo/redo history, and `.yedp.json` serialization are 100% pure, deterministic functions with zero UI, DOM, WebGL, Audio, or Electron imports.
2. **Exact Integer Time (`Ticks` / Flicks)**: All durations, playhead positions, clip trim points, and track offsets are stored as exact integers (`1 second = 705,600,000 ticks`). Floating-point seconds are banned inside state and edit math.
3. **Blast-Radius System Isolation (`src/systems/*`)**: Every major editor capability lives in its own isolated system folder with a strict public `index.ts` boundary and per-panel UI `<ErrorBoundary>`.
4. **Sidecar Crash Firewall (`electron/workers/` + `ProcessWatchdog`)**: Heavy decoding, `ffprobe`, waveform generation, proxy transcoding, audio denoising, Real-ESRGAN upscaling, and FFmpeg exports run in isolated background processes managed by a PID watchdog—never blocking the UI or leaving locked files on Windows.

---

## 2. Exact Integer Time Standard (`src/contracts/time.ts`)

Why `TICKS_PER_SECOND = 705_600_000` ("Flicks", created by Sony Imageworks / Oculus for NLEs & DAWs)?
- Divides **with zero remainder** into every standard frame rate:
  - `24 fps` -> `29,400,000` ticks/frame
  - `25 fps` -> `28,224,000` ticks/frame
  - `30 fps` -> `23,520,000` ticks/frame
  - `48 fps` -> `14,700,000` ticks/frame
  - `50 fps` -> `14,112,000` ticks/frame
  - `60 fps` -> `11,760,000` ticks/frame
  - NTSC rates (`24000/1001`, `30000/1001`, `60000/1001`) -> `29,429,400`, `23,543,520`, `11,771,760` ticks/frame (**also exact integers!** `705,600,000 * 1001 / 24000 = 29,429,400`!)
- Divides **with zero remainder** into every standard audio sample rate:
  - `44,100 Hz` -> `16,000` ticks/sample
  - `48,000 Hz` -> `14,700` ticks/sample
  - `96,000 Hz` -> `7,350` ticks/sample
- Fits **354+ hours** inside standard JavaScript safe integers (`Number.MAX_SAFE_INTEGER = 9,007,199,254,740,991`) without `BigInt` JSON serialization headaches.

**Rule**:
- Timeline clips store `timelineStartTicks: Ticks`, `durationTicks: Ticks`, and `sourceInTicks: Ticks`—always snapped to the sequence frame grid (`snapTicksToFrame`) for video cuts.
- Conversion to float seconds (`ticksToSeconds(t)`) is allowed **only** at hardware boundaries (`videoElement.currentTime`, WebAudio scheduling, and FFmpeg CLI flags).

---

## 3. Segmented System Map & Dependency Matrix

```mermaid
flowchart TD
    Shell["src/app-shell<br/>(Layout Grid, Menus, Shortcuts, ErrorBoundaries)"]
    Assets["src/systems/project-assets<br/>(Folder Tree, Import, Relink)"]
    TimelineUI["src/systems/timeline-ui<br/>(Toolbar, Track Lanes, Scrub/Cut Tools)"]
    Inspector["src/systems/inspector<br/>(Contextual Right Panels)"]
    ShotMatch["src/systems/shot-matcher<br/>(Ref/Target Picker, Wipe Controls, Solver Worker)"]
    Viewer["src/systems/viewer-compositor<br/>(WebGL2 Canvas, Transform, Blend, Masks)"]
    Playback["src/systems/playback-engine<br/>(Transport Clock, Pooled Video Decoders)"]
    Audio["src/systems/audio-engine<br/>(WebAudio Graph, Stereo VU Meter, Cached Cleanup)"]
    Export["src/systems/export-engine<br/>(Export Dialog, Render Coordinator)"]
    Color["src/systems/color-grade<br/>(Pure OKLab Math, 3D .cube LUT, Scopes)"]
    Core["src/systems/core<br/>(Pure ProjectState, Commands, Undo/Redo, .yedp Serializer)"]
    Contracts["src/contracts & src/shared<br/>(Integer Time, Pure Interfaces, IPC Bridge)"]

    Shell --> Assets & TimelineUI & Inspector & Viewer & Playback & Audio & Export
    Inspector --> ShotMatch & Color & Core
    ShotMatch --> Color & Core
    Viewer --> Color & Playback & Core
    Playback --> Audio & Core
    TimelineUI --> Playback & Core
    Assets --> Core
    Export --> Color & Viewer & Core
    Core --> Contracts
    Color --> Contracts
```

### Strict Dependency Rules (Enforced by `scripts/check-architecture.mjs`)
1. `src/contracts/` -> imports NOTHING outside `src/contracts/`.
2. `src/systems/core/` -> imports ONLY `src/contracts/`. Zero React, DOM, WebGL, WebAudio, or Electron imports.
3. `src/systems/color-grade/` -> imports ONLY `src/contracts/`. Pure math + LUT generation usable in UI, Workers, and Node tests.
4. Peer UI/Engine systems (`project-assets`, `timeline-ui`, `shot-matcher`, `audio-engine`, `export-engine`) -> may import `contracts`, `shared`, `core` (via its `index.ts`), and explicitly permitted engine `index.ts` entrypoints—**never** internal files of another system.
5. Renderer (`src/*`) -> **never** imports `electron`, `fs`, or `child_process`. All OS/media work crosses `window.yedpBridge` defined in `src/contracts/ipc-types.ts`.

---

## 4. Solving the 5 Hardest NLE Engineering Challenges

### A. Seamless Cut Playback (`decoderPool.ts`)
- Never create one `<video>` per clip or change `video.src` on the cut frame.
- Maintain a small fixed pool of hidden `<video>` elements (`activeV1`, `standbyV1`, `activeV2`, `standbyV2`).
- When `transportClock` approaches within `1.5s` of the next clip on a track, `standby` loads and seeks to `nextClip.sourceInTicks`.
- On the exact cut frame tick, `viewer-compositor` swaps its bound source from `active` to `standby` in `0ms`—and during a cross-dissolve transition, blends both textures simultaneously on GPU.

### B. Fast Scrubbing on AI & VFR Media (Proxy & Peaks Pipeline)
- On asset import, `probeWorker` runs `ffprobe` to extract resolution, rational FPS (`r_frame_rate` vs `avg_frame_rate`), codec, audio channels, and VFR status.
- `proxyAndWaveformWorker` immediately extracts a tiny `<assetHash>.peaks.json` file for instant Canvas2D timeline waveforms.
- If the user toggles **Proxy: ON** (or imports heavy 4K / VFR / Long-GOP media), the background worker generates a 720p short-GOP (`-g 4`) H.264 proxy in `<projectFolder>/.yedp-cache/proxies/`. Playback uses the proxy URL; Export always reads the original high-res asset path.

### C. Two-Tier Audio Engine (`audio-engine`)
- **Tier 1 — Real-Time WebAudio Graph (0ms latency)**:
  - Each active audio/video clip routes through `GainNode` (Volume + Fade transitions) -> `StereoPannerNode` (Pan) -> `BiquadFilterNode` (80Hz rumble high-pass + 3kHz Voice Presence shelf) -> `DynamicsCompressorNode` (Compression) -> Master `DynamicsCompressorNode` (Brickwall Limiter at `-1 dB`) -> `AnalyserNode` -> Speakers.
  - The `AnalyserNode` drives the **Permanent Stereo VU Meter** (`VuMeter.tsx`) via a dedicated Canvas2D `requestAnimationFrame` loop (L/R bars, peak hold tick, red clip indicator).
- **Tier 2 — Cached Offline Cleanup (`audioCleanupWorker`)**:
  - Checking **Noise Reduction** or **Normalize Voice** triggers a fast background FFmpeg pass (`afftdn` + `loudnorm`, ~0.2s per 10s of audio) producing `<projectFolder>/.yedp-cache/audio/<clipHash>.wav`. Both Preview and Export use that cached WAV seamlessly.

### D. Integrated Shot Matcher (`shot-matcher`)
- Reuses `Shot_Matcher`'s OKLab perceptual statistics and coordinate-search solver inside a **Web Worker (`matchWorker.ts`)**.
- **Strength Slider (`0..100%`)**: Stored non-destructively on the clip (`matchBaseGrade` + `matchStrength`). Adjusting `Strength` linearly interpolates between neutral (`0`) and `matchBaseGrade` in real time (`0ms`, zero re-solving!).
- **Viewer Integration**: Selecting the `Shot Matcher` workflow tab activates Split-Wipe / Side-by-Side comparison in `viewer-compositor` (`Reference` on left, `Target` on right) and offers 1-click *"Use Previous Clip on Track as Reference"* plus multi-clip **Batch Match**.

### E. Deterministic Export Parity (`export-engine` + `exportWorker`)
- **Phase 1 (Cuts + Audio)**: Uses `-filter_complex_script` file (avoiding Windows CLI length limits) + NVENC (`h264_nvenc` when available, `libx264` fallback).
- **Phase 2+ (Full Compositor Parity)**: Renders exact timeline frames through the WebGL2 Compositor (applying identical Transform, Scale, Rotation, Opacity, Blend Modes, Feathered Masks, Transitions, and OKLab Color Grades) and streams RGBA frames to `ffmpeg` via stdin pipe alongside the rendered master audio mix—guaranteeing **what you see in the Viewer is 100% identical to the exported MP4**.
