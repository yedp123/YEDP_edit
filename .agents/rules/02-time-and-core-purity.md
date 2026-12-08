---
trigger: always_on
description: Enforces Exact Integer Time (Ticks/Flicks) and 100% pure immutable Timeline Core state with Undo/Redo.
---
# Exact Integer Time & Pure Data Core Rules

## 1. Exact Integer Time (`Ticks` Only — Zero Float Seconds in State)
- Standard constant: `TICKS_PER_SECOND = 705_600_000` (Flicks), defined in `src/contracts/time.ts`.
- Every timeline position, clip duration, trim point (`sourceInTicks`), transition duration, and marker timestamp in `ProjectState` MUST be a safe integer (`Number.isSafeInteger(t) === true`).
- **Banned in `core` models**: Floating-point second fields (`startTimeSec`, `durationSec`, `inPointSec`, etc.).
- Video edit operations (`placeClip`, `splitClip`, `trimClip`, `moveClip`, `rippleDelete`) MUST snap clip boundaries to exact sequence frame ticks (`ticksPerFrame = Math.round((TICKS_PER_SECOND * fpsDen) / fpsNum)`) so adjacent clips meet with **zero 1-frame gaps and zero overlaps**.
- Convert `Ticks -> seconds` ONLY at external execution edges (`HTMLVideoElement.currentTime`, WebAudio node scheduling, FFmpeg CLI arguments).

## 2. Pure Data Core (`src/systems/core/`)
- `src/systems/core/` MUST contain **zero** side effects and **zero** imports from React, DOM (`window`, `document`, `ImageData`, `HTMLVideoElement`), WebGL, WebAudio, or Electron.
- Every mutation to `ProjectState` MUST be implemented as a pure command reducer:
  `(state: ProjectState, cmd: EditorCommand) => ProjectState`
- All UI panels (`timeline-ui`, `inspector`, `shot-matcher`, `project-assets`) modify the project exclusively by dispatching `EditorCommand` objects through the `core` store so **Undo (`Ctrl+Z`), Redo (`Ctrl+Y`), Dirty-State tracking, and `.yedp.json` serialization work automatically** for every feature.
- Continuous slider drags (e.g., dragging `Exposure` or `Scale` from 0 to 50) MUST coalesce intermediate preview updates into a **single Undo history entry** on pointer release (`commitTransaction`), never flooding Undo with 100 micro-steps.
