---
trigger: always_on
description: Enforces strict file line limits, isolated system boundaries, public barrel exports, and UI ErrorBoundaries.
---
# Architecture & Blast-Radius Isolation Rules

## 1. File Size & Single-Responsibility Limits
- **Soft limit**: **250 lines** per `.ts`, `.tsx`, or `.css` file.
- **Hard limit**: **350 lines** per `.ts`, `.tsx`, or `.css` file (`node scripts/check-architecture.mjs` fails at >350 lines).
- **Entrypoint limit**: `src/main.tsx`, `src/app-shell/App.tsx`, and `electron/main/index.ts` MUST stay under **150 lines**.
- Place one cohesive responsibility (one component, one command group, one worker, or one math module) per file. If a file approaches 280 lines, split it into focused sub-modules *before* adding new features.
- Use scoped `.module.css` files alongside UI components rather than a single global stylesheet (only CSS design tokens `:root` belong in `src/shared/tokens.css`).

## 2. System Encapsulation (`src/systems/<system>/`)
- Every system under `src/systems/` MUST expose its public API exclusively through `src/systems/<system>/index.ts`.
- **Deep imports across systems are forbidden**: `import { x } from '../color-grade/gradeMath'` is BANNED; import from `'../color-grade'` ONLY when the dependency matrix permits it.
- **Allowed System Dependency Matrix**:
  - `contracts` -> *(none)*
  - `core` -> `contracts`
  - `color-grade` -> `contracts`
  - `shot-matcher` -> `contracts`, `shared`, `core`, `color-grade`
  - `viewer-compositor` -> `contracts`, `shared`, `core`, `color-grade`, `playback-engine`
  - `playback-engine` -> `contracts`, `shared`, `core`, `audio-engine`
  - `audio-engine` -> `contracts`, `shared`, `core`
  - `project-assets` -> `contracts`, `shared`, `core`
  - `timeline-ui` -> `contracts`, `shared`, `core`, `playback-engine`, `audio-engine`
  - `inspector` -> `contracts`, `shared`, `core`, `color-grade`, `shot-matcher`, `audio-engine`
  - `export-engine` -> `contracts`, `shared`, `core`, `color-grade`, `viewer-compositor`, `audio-engine`
  - `app-shell` -> any system's public `index.ts`, `contracts`, `shared`

## 3. UI Fault Containment
- Wrap each major region (`ProjectAssets`, `Viewer`, `Inspector` workflow tab, `Timeline`, `VuMeter`, `ExportDialog`) in `<PanelErrorBoundary systemName="...">` so a rendering bug in one workflow tab NEVER white-screens the application or blocks saving the project.
- Renderer code (`src/**`) MUST NEVER import `electron`, `fs`, `path`, or `child_process`. Communicate with Electron strictly via `window.yedpBridge` typed in `src/contracts/ipc-types.ts`.
