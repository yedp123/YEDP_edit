---
trigger: always_on
description: Enforces crash isolation for media/AI processes, pooled video decoding, and 60fps UI responsiveness.
---
# Sidecar Crash Firewall & Real-Time Performance Rules

## 1. Sidecar Process Isolation & Windows File-Lock Safety
- Heavy operations (`ffprobe`, waveform extraction, proxy generation, FFmpeg audio cleanup, Real-ESRGAN upscaling, final export) MUST execute outside the Renderer thread via `electron/workers/` + child processes.
- Every spawned `ChildProcess` (`ffmpeg.exe`, `ffprobe.exe`, `realesrgan-ncnn-vulkan.exe`) MUST register with `ProcessWatchdog` by `jobId`:
  - Support clean cancellation (`killJob(jobId)`).
  - Clean up temporary directories in `finally` blocks.
  - Kill all remaining child PIDs on `app.on('before-quit')` so Windows never leaves orphan processes locking user media files (`EBUSY` / `EPERM`).
- Never modify, move, or overwrite the user's original source video/audio files. Store generated proxies, waveforms, and cleaned audio strictly inside `<projectDir>/.yedp-cache/` or OS temp folders.

## 2. 60fps Playback & Decoder Pool Rules
- **Never** mount one `<video>` element per timeline clip, and **never** swap `video.src` at the exact frame of a cut.
- Use `playback-engine`'s fixed `DecoderPool` (active + lookahead standby `<video>` elements per active video track) to pre-seek upcoming clips ~1.5s ahead of cuts.
- **Never** store 60fps `playheadTicks` or live VU meter audio peaks inside React component state that re-renders panels or clip lists every frame. Drive the Viewer Canvas, Timeline Playhead line, Timecode readout, and VU Meter Canvas via `requestAnimationFrame` subscriptions to `TransportClock` / `AnalyserNode`.
- CPU-intensive pixel analysis (e.g., `Shot Matcher` Batch Match across multiple clips) MUST run inside a Web Worker so the UI never freezes.
