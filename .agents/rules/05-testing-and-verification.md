---
trigger: model_decision
description: Load when running architecture checks, writing unit/integration tests, or debugging preview/export parity.
---
# Testing, Mechanical Guardrails & Parity Verification

## 1. Mandatory Gate Commands
Before marking any task complete, run:
1. `node scripts/check-architecture.mjs` — Must exit `0` (zero files >350 lines, zero forbidden cross-system imports, zero float-second leaks in `core`).
2. `npm run typecheck` — Must exit `0` (`tsc --noEmit` across both renderer and electron configs).
3. `npm test` — Must exit `0` (Vitest unit & system tests).

## 2. What Must Have Automated Tests
- **`src/contracts/time.ts`**: Round-trip accuracy across `24`, `25`, `30`, `60`, and `24000/1001` fps; frame snapping; timecode formatting (`HH:MM:SS:FF`).
- **`src/systems/core/`**: Every `EditorCommand` (`addAsset`, `placeClip`, `splitClip`, `trimClip`, `moveClip`, `rippleDelete`, `linkClips`, `updateClipProps`), verifying:
  - Adjacent clips after split/ripple have `clipA.timelineStartTicks + clipA.durationTicks === clipB.timelineStartTicks` (exact integer equality, zero gap/overlap).
  - `undo()` followed by `redo()` restores identical JSON state.
  - Save -> Load `.yedp.json` round-trips losslessly.
- **`src/systems/color-grade/` & `shot-matcher/`**: Neutral `DEFAULT_GRADE` produces identity RGB (`maxDelta < 1e-4`); `strength = 0` equals identity; `solveAutoMatch` strictly improves perceptual similarity score on synthetic mismatched test frames.

## 3. Never Weaken Guardrails
- **Never** increase `HARD_MAX_LINES` in `scripts/check-architecture.mjs` or add bypass comments to hide a bloated file. Split the file cleanly instead.
