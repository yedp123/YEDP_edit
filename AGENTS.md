# YEDP Edit — Architecture Contract & Agent Instructions

You are building **YEDP Edit**, a fast, frictionless desktop video editor (Windows / Electron + Vite + TypeScript + React + WebGL2 + WebAudio + FFmpeg/NVENC) with AI-native production tools (starting with **Shot Matcher**) built directly into the timeline workflow.

## Mandatory Pre-Flight Reading
Before planning or editing any file, ALWAYS inspect:
1. **`implementation.md`** — Current phase status, completed systems, and reusable modules from `e:\_AI_TOOLS\Shot_Matcher`.
2. **`abandonned.md`** — Dead-ends, failed patterns, and forbidden workarounds that MUST NOT be repeated.
3. **`docs/PROJECT_SPEC.md`** & **`docs/ui_mockup.html`** — Functional scope, V1 boundaries, dark neutral visual hierarchy (`#17181b` / `#202226`), and workflow philosophy (*"Don't remove power. Remove friction."*).
4. **`docs/ARCHITECTURE.md`** — Detailed engineering design (Integer `Ticks`, Decoder Pool, 2-Tier Audio, Compositor/Export Parity, Sidecar Crash Firewall).

## Segmented System Architecture (Blast-Radius Isolation)
Every capability lives in an isolated package with a single public `index.ts` barrel:
- `src/contracts/` — Pure TypeScript types, IPC contracts, and Exact Integer Time math (`Ticks` = `705,600,000`/sec). Zero dependencies.
- `src/shared/` — Tiny stateless UI primitives (sliders, splitters, `<ErrorBoundary>`).
- `src/systems/core/` — **Pure Data Core**: Immutable `ProjectState`, deterministic edit commands, Undo/Redo stack, `.yedp.json` save/load. Zero React, DOM, WebGL, Audio, or Electron imports.
- `src/systems/color-grade/` — Pure OKLab grading math, `strength` interpolation, scopes, and 33×33×33 `.cube` 3D LUT generator (adapted from `Shot_Matcher`).
- `src/systems/shot-matcher/` — Reference/Target workflow UI, perceptual stats, and coordinate-search solver running inside a Web Worker.
- `src/systems/viewer-compositor/` — WebGL2 preview & compositing engine (Transform, Crop, Opacity, Blend Modes, Quick Masks, Split-Wipe).
- `src/systems/playback-engine/` — 60fps `TransportClock` (outside React state) + Pooled `<video>` decoders with lookahead cut pre-warming.
- `src/systems/audio-engine/` — Real-time WebAudio graph + Canvas2D Stereo VU Meter + cached background voice cleanup triggers.
- `src/systems/project-assets/` — Virtual project folder tree, drag-to-timeline, search, offline media relinking.
- `src/systems/timeline-ui/` — Toolbar, Canvas2D ruler/waveforms/playhead, track lanes, and editing tools (Select, Blade, Trim, Ripple, Snap, Link).
- `src/systems/inspector/` — Contextual Right Panel (`Composition`, `Shot Matcher`, `Sound Edit`, `Color`), isolated by `<ErrorBoundary>`.
- `src/systems/export-engine/` — Export configuration UI and deterministic render coordinator.
- `src/app-shell/` — Thin top-level grid layout, menus, and global shortcuts (<150 lines/file).
- `electron/main/` & `electron/preload/` — Window bootstrap, `media://` HTTP 206 byte-range protocol, IPC bridge, and `ProcessWatchdog`.
- `electron/workers/` — Crash-isolated background jobs (`ffprobe`, waveform peaks, 720p `-g 4` proxies, cached audio cleanup, Real-ESRGAN upscaling, FFmpeg export).

## Prime Directives
1. **Strict Anti-Monolith Cap**: Soft limit **250 lines**, hard limit **350 lines** per `.ts`/`.tsx`/`.css` file (150 lines for entrypoints). Split before growing.
2. **Exact Integer Time Only**: Never store decimal seconds in `core` state. Use integer `Ticks` (`src/contracts/time.ts`) snapped to sequence frames.
3. **Zero Cross-System Contamination**: Never import internal files across `src/systems/*`. Cross-system calls go strictly through `core` commands or allowed `index.ts` barrels. Wrap every major UI panel in an `<ErrorBoundary>`.
4. **Crash Firewall & Clean Handles**: Run FFmpeg/AI binaries via `electron/workers/` tracked by `ProcessWatchdog`. Never block the UI thread or leave orphan processes locking user MP4/WAV files.
5. **Modify Only What Is Demanded**: Never refactor or touch working unrelated systems during a task.
6. **Verify & Log Every Task**: Run `node scripts/check-architecture.mjs` ( plus `npm run typecheck` and `npm test` once initialized) before finishing, and update `implementation.md` (or `abandonned.md` if an approach failed).
