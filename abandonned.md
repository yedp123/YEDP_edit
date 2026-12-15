# Abandoned Approaches & Anti-Patterns (`abandonned.md`)

> **Mandatory Agent Rule**: Read this file BEFORE proposing an architecture change, workaround, or library addition. Never re-introduce an approach listed here unless the user explicitly overrides it after reviewing the documented failure reason.
>
> Whenever an implementation attempt fails, causes regressions, hits performance walls, or is reverted, **log it here immediately** using the template at the bottom of this file.

---

## Pre-Seeded Anti-Patterns (Ruled Out Upfront)

### [2026-11-30] 1. Monolithic Imperative `src/main.ts` & Global `styles.css`
- **Context**: In `Shot_Matcher` (a single-purpose 2-clip tool), imperative DOM wiring in `src/main.ts` reached **1,537 lines** and `src/styles.css` reached **1,274 lines**.
- **Why Abandoned**: A multi-track video editor has 6x the surface area (Asset Tree, Viewer, 4 Workflow Tabs, Contextual Inspector, Multi-track Timeline, Audio Mixer/VU, Shot Matcher, Export). Imperative DOM query-selector spaghetti causes silent regressions whenever a panel or tab changes.
- **What To Do Instead**: Segmented `src/systems/*` modules (<250 lines soft, <350 lines hard cap), scoped CSS Modules per component, React ErrorBoundaries around each panel, and Canvas2D/WebGL2 only for 60fps surfaces (Viewer, Timeline tracks/waveforms, VU meter).

### [2026-11-30] 2. Floating-Point Seconds (`number` in `0.333333...` sec) in Timeline State
- **Context**: Storing `startTimeSec: number` or `durationSec: number` on timeline clips.
- **Why Abandoned**: IEEE-754 float math (`0.1 + 0.2 !== 0.3`) and NTSC frame rates (`23.976` = `24000/1001`) accumulate rounding error across Split, Trim, and Ripple Delete operations. This produces 1-frame black flashes between touching clips, broken snap equality checks, and audio drift.
- **What To Do Instead**: Store all timeline and media positions as **Exact Integer Ticks (`Ticks`, where `1 second = 705,600,000 ticks` / Flicks)** snapped to sequence frame boundaries via `src/contracts/time.ts`. Convert to decimal seconds ONLY at the final boundary when formatting an FFmpeg CLI argument or setting `HTMLVideoElement.currentTime`.

### [2026-11-30] 3. One `<video>` Element Per Timeline Clip (or Swapping `video.src` on the Cut Frame)
- **Context**: Creating `<video>` tags for every clip on the timeline, or changing `videoEl.src = nextClip.url` at the instant the playhead crosses a cut.
- **Why Abandoned**:
  1. Chromium enforces a strict hardware decoder limit (~16 active decoders on Windows); a 25-clip timeline crashes media decoding.
  2. Mutating `video.src` + seeking at the cut frame takes **80ms–300ms** on H.264 MP4s, causing a visible freeze or black flash at every cut.
- **What To Do Instead**: Use a fixed **Decoder Pool (`decoderPool.ts`)** (e.g., `activeV1`, `preloadV1`, `activeV2`, `preloadV2`). Pre-seek `preloadV1` to the incoming clip's `sourceIn` ~1.5 seconds *before* the playhead reaches the cut, then swap active WebGL textures in 0ms on the exact cut tick.

### [2026-11-30] 4. Single Global `activeChild` Process Pointer in Electron
- **Context**: In `Shot_Matcher/electron/mediaPipeline.ts`, a single module-level `let activeChild: ChildProcess | null` tracked FFmpeg/Real-ESRGAN.
- **Why Abandoned**: An NLE runs background tasks concurrently (e.g., extracting audio waveform peaks on import while generating a proxy or running Voice Cleanup). A single global pointer overwrites PIDs, breaks cancellation, and leaves zombie `ffmpeg.exe` processes on Windows that lock user MP4 files (`EBUSY` / `EPERM`).
- **What To Do Instead**: Central `JobManager` + `ProcessWatchdog` keyed by `jobId`, tracking every spawned `ChildProcess` PID and forcefully terminating all active child processes on job cancel or `app.on('before-quit')`.

### [2026-11-30] 5. Giant Inline `-filter_complex` Strings for Multi-Track Rotated/Masked Exports
- **Context**: Passing 40+ clips with masks, blend modes, transforms, and color grades as a single command-line `-filter_complex "..."` string on Windows.
- **Why Abandoned**:
  1. Windows `CreateProcess` fails hard past the `32,767` character command-line limit.
  2. FFmpeg's YUV `overlay`/`blend` math diverges visually from sRGB/Linear WebGL2 blend modes and feathered masks.
- **What To Do Instead**:
  - For Phase 1 (cuts/audio/LUTs): Write filtergraphs to a temporary script file (`-filter_complex_script <file>`) rather than inline CLI args.
  - For Phase 2+ (composited transforms, blend modes, masks, transitions): Render composite frames deterministically through the WebGL2 Compositor (or offscreen surface) and pipe raw frames to `ffmpeg -f rawvideo -pix_fmt rgba -i pipe:0` + mixed audio, guaranteeing 100% pixel-identical Preview and Export.

### [2026-11-30] 6. Triggering Full React Tree Re-Renders on 60fps Playhead Ticks
- **Context**: Putting `currentPlayheadTicks` in top-level React context or subscribing panels (`ProjectTree`, `Inspector`) to `playheadTicks` during 60fps playback.
- **Why Abandoned**: Re-rendering hundreds of DOM nodes 60 times per second causes dropped video frames, sluggish timeline scrubbing, and audio crackles.
- **What To Do Instead**: Keep high-frequency `playheadTicks` and live audio peak levels on a transient `TransportClock` / `SubscribableRef` consumed directly by `requestAnimationFrame` loops in the Viewer Canvas, Timeline Playhead Canvas/transform layer, Timecode readout, and VU Meter Canvas. React UI only re-renders on discrete user actions (play/pause toggle, selection change, edit command).

---

## Logged Failed Approaches During Implementation

### [2026-11-30] Duplicate `<audio>` Demuxer on Video Clips + Tight `0.14s` Drift Re-Seek Loop
- **Phase / System**: Phase 1B / `src/systems/playback-engine` + `electron/main/mediaProtocol.ts`
- **What Was Attempted**: Muting all `DecoderPool` `<video>` elements and opening a second `new Audio(mediaUrl)` in `AudioPlaybackSync` for video clips, plus checking `Math.abs(currentTime - targetSec) > 0.14` on every rAF tick immediately after scrubbing.
- **Symptom / Failure Mode**: Scrubbing while playing and releasing mid-clip caused stuttering/broken audio for the remainder of the clip until the next clip boundary, alongside sluggish frame recovery.
- **Root Cause**:
  1. Opening two media elements (`<video>` + `<audio>`, or `active` + `standby` on a contiguous split clip) against the exact same `media://local/...` URL without `Cache-Control: no-store` / per-slot query keys triggered Chromium's single-writer HTTP media cache lock and doubled demuxing I/O.
  2. Whenever a post-scrub seek took `>= 140ms`, `TransportClock` had already advanced `> 0.14s` by the time `seeked` fired, immediately triggering another seek on the next rAF tick in a continuous death-spiral for the rest of the clip.
- **Replacement Chosen**: Play embedded video-clip audio directly from the `DecoderPool` `<video>` element (`AudioPlaybackSync` handles `audio` tracks only), pre-seek audio slots while paused/scrubbing, enforce a `450ms` post-seek grace window (`0.28s` drift threshold), skip standby slots on contiguous split clips (`areClipsContiguousSplit`), and add `Cache-Control: no-store` + `AbortSignal` stream cleanup in `mediaProtocol.ts`.

### [2026-12-01] Filtering Multi-Track Layers Strictly by `video.readyState >= 2` During Per-Frame Reverse Seeking
- **Phase / System**: Step 6G / `src/systems/playback-engine` (`decoderPool.ts`, `decoderSlotHelpers.ts`)
- **What Was Attempted**: Returning `element: slot.video` with `ready: slot.video.readyState >= 2` for reversed clips (`isPlaying = false` + backward `seekSlotCoalesced` per frame) stacked on `VIDEO 02` above a forward-playing clip on `VIDEO 01`.
- **Symptom / Failure Mode**: Playing a reversed clip on an upper video track caused rapid 60Hz flickering/flashing against the lower video track ("fighting each frame").
- **Root Cause**:
  1. Setting `video.currentTime` in Chromium drops `video.readyState` from `>= 2` down to `1` (`HAVE_METADATA`) until `seeked` fires.
  2. When a single clip is on `V1`, `readyLayers.length === 0` skips rendering and holds the canvas; when `V2` is stacked above `V1`, `V1` has `readyState >= 2` (`readyLayers = [V1]`), so `V2` was filtered out on every seek frame, exposing `V1` underneath.
  3. Worse, when a backward GOP seek took `> 16.6ms`, `seeked` immediately launched `pendingSeekSec` in the same microtask, dropping `readyState` back to `1` before `requestAnimationFrame` rendered.
- **Replacement Chosen**: Added a per-slot `frameCache` (`HTMLCanvasElement`) + `snapshotSlotFrame` in `DecoderSlot` (`decoderSlotHelpers.ts`) that captures the decoded `<video>` frame right before `video.currentTime` changes AND inside `seeked` before firing `pendingSeekSec`, serving `slot.frameCache` (`ready: true`) seamlessly while `slot.isSeeking` is in flight (zero overhead during normal forward playback).

### [2026-12-01] `128x128` NVENC Probe + Missing `-pix_fmt yuv420p` on RGBA Compositor Pipe Exports
- **Phase / System**: Step 6G / `electron/workers/exportWorker.ts` + `src/systems/export-engine/compositorExportRunner.ts`
- **What Was Attempted**:
  1. Probing `h264_nvenc` availability with `color=c=black:s=128x128:d=0.1` in `detectGpuAndNvenc()`, and omitting `-pix_fmt yuv420p` in `selectEncoderArgs()`.
  2. Keying `compositorExportRunner` `<video>` elements by `asset.id` (unbounded, without query keys, waiting only on `loadedmetadata` and unclamped `targetSec`).
- **Symptom / Failure Mode**: Both `In / Out Range` and `Full Timeline` exports on composited/multi-track timelines produced `.mp4` files that opened to a black screen and refused to play in Windows 11 Media Player (`Media Foundation`).
- **Root Cause**:
  1. Modern NVIDIA RTX NVENC hardware rejects `128x128` (`Frame Dimension less than the minimum supported value`), forcing `hasNvenc = false` (`libx264` fallback).
  2. Feeding `-f rawvideo -pix_fmt rgba` from `exportPipeWorker` into `libx264` without `-pix_fmt yuv420p` encodes `High 4:4:4 Predictive (yuv444p)`, which Windows Media Foundation / QuickTime / hardware H.264 decoders cannot decode.
  3. Keying export `<video>` elements by `asset.id` caused multi-track clips sharing a source asset (e.g. normal + reversed copy) to overwrite each other's seek position, while unclamped `sourceOut = video.duration` seeks landed at EOF (`readyState < 2`).
- **Replacement Chosen**: Probed `h264_nvenc` at `256x256` (`-pix_fmt yuv420p`), enforced `-pix_fmt yuv420p` (and `-tag:v hvc1` on HEVC) across all H.264/HEVC encoders in `selectEncoderArgs`, and upgraded `compositorExportRunner.ts` to a bounded 6-slot per-`clip.id` LRU pool with unique `?exp=` URLs, `loadeddata` waits, and `video.duration - 0.025s` EOF clamping.

### [2026-12-03] CSS `aspect-ratio` Combined with Explicit `width` + `max-height` on `.frameViewport`
- **Phase / System**: Step 8A / `src/systems/viewer-compositor` (`ViewerPanel.tsx`)
- **What Was Attempted**: Sizing `.frameViewport` with `aspectRatio: "${seqW} / ${seqH}"`, `width: 'min(78%, 720px)'`, and `maxHeight: '78%'` (or `height` + `maxWidth` for portrait).
- **Symptom / Failure Mode**: Dragging the horizontal Timeline splitter upward reduced `.viewer` height, clamping `.frameViewport` height via `maxHeight: 78%` while leaving `width` fixed—vertically squashing the composition/preview in Y instead of scaling uniformly on both X and Y axes.
- **Root Cause**: Per CSS Box Sizing Level 4, when `width` is explicitly set (not `auto`), clamping `height` via `max-height` overrides `aspect-ratio` rather than shrinking `width`.
- **Replacement Chosen**: Measured `.viewer` via `ResizeObserver` in `useViewerZoomPan` (`computeUniformViewerFrameSize`) using a single `scale = Math.min(availW / seqW, availH / seqH)` applied identically to both `width` and `height`.

### [2026-12-03] Ungated `Purge Cache` + Per-Asset `JSON.stringify` Dirty Checks + 60Hz Audio Retry Storm
- **Phase / System**: Step 8A / `CacheSettingsModal.tsx`, `CommandHistory`, `thumbnailSpriteCache.ts`, `WebAudioRamPlayer`
- **What Was Attempted**: Clearing RAM caches before `bridge.cache.purge()`, broadcasting `notifyThumbnailListeners()` on every asset completion, looping `dispatchSilentMetadata({ type: 'relinkAsset' })` per asset (with `CommandHistory.isDirty` calling `JSON.stringify` twice per snapshot), and omitting a failure cooldown in `WebAudioRamPlayer.ensurePathDecoded`.
- **Symptom / Failure Mode**: Clicking `Purge Cache` froze the UI for many seconds due to synchronous `O(N)` full-project `JSON.stringify` loops, concurrent `ffmpeg.exe` re-extractions racing `fs.promises.rm` on Windows, and 60fps `rAF` retry storms on deleted cache WAVs.
- **Replacement Chosen**: Added `cachePurgeGate.ts` (`setCacheGenerationSuspended`), killed in-flight cache jobs + disposed open media slots before batched `Promise.all` unlinks, replaced the N-item loop with a single atomic `clearProjectCachePaths` command + `O(1)` cached `dirtyFlag` in `CommandHistory`, and added 2-slot Renderer concurrency limiters + 15s failure cooldowns across `WebAudioRamPlayer`, `thumbnailSpriteCache`, and `waveformPeakCache`.

### [2026-12-03] `uniform sampler3D` Without Explicit Precision Qualifier in `#version 300 es`
- **Phase / System**: Step 8B+ / `src/systems/viewer-compositor/compositorShaders.ts`
- **What Was Attempted**: Adding `uniform sampler3D u_lutTex;` to `LAYER_FRAGMENT_SHADER` for `.cube` 3D LUT import.
- **Symptom / Failure Mode**: All videos rendered black in the Viewer.
- **Root Cause**: In GLSL ES 3.00 (`#version 300 es`), `sampler3D` has no default precision qualifier (unlike `sampler2D`), causing `compileGlShader` / `buildGlProgram` to fail on ANGLE/Chromium when `precision highp sampler3D;` is omitted (or a 2D LUT strip texture is not used instead).
- **Replacement Chosen**: Reverted `.cube` LUT import cleanly so Step 8B remains 100% stable; if re-implemented later, use either `precision mediump sampler3D;` verified in Electron or a standard 2D LUT atlas texture (`sampler2D`).

### [2026-12-15] `tar.exe -a` (`--auto-compress`) Writing to a `.part` Temp Filename Before Renaming to `.zip`
- **Phase / System**: Step 9E / `electron/workers/projectArchiveWorker.ts`
- **What Was Attempted**: Invoking Windows `bsdtar` (`tar.exe -a -c -f <finalZipPath>.part -C <stageRoot> <archiveName>`) and atomically renaming `<finalZipPath>.part` to `<finalZipPath>.zip`.
- **Symptom / Failure Mode**: Windows Explorer failed to open the resulting `.zip` with `"Compressed (zipped) Folders Error — The Compressed (zipped) Folder '...Archive.zip' is invalid."`
- **Root Cause**: `bsdtar`'s `-a` (`--auto-compress`) flag infers the archive format strictly from the final extension of the `-f` output argument. Because the temporary path ended in `.part` instead of `.zip`, `bsdtar` silently fell back to writing an uncompressed POSIX USTAR `.tar` stream, which was then renamed to `.zip`.
- **Replacement Chosen**: Pass explicit `--format=zip` (`tar.exe --format=zip -c -f ...`) AND name the atomic temporary file `.<name>.<pid>.<ts>.part.zip` so `PK\x03\x04` (`50 4B 03 04`) PKZIP output is guaranteed and verified by unit test.

---

## Entry Template for Future Abandoned Attempts

```markdown
### [YYYY-MM-DD] Short Title of What Was Tried
- **Phase / System**: e.g., Phase 3 / `src/systems/audio-engine`
- **What Was Attempted**: Brief description of the library, algorithm, or approach tried.
- **Symptom / Failure Mode**: Exact error, visual artifact, FPS drop, or Windows quirk observed.
- **Root Cause**: Why it failed fundamentally.
- **Replacement Chosen**: What worked instead (cross-reference `implementation.md`).
```
