---
trigger: always_on
description: Protocol for maintaining implementation.md and abandonned.md so progress is tracked and mistakes are never repeated.
---
# Living Memory Ledger Protocol (`implementation.md` & `abandonned.md`)

## 1. Before Starting Any Task
1. Read `implementation.md` to see which systems already exist, how they are structured, and which `Shot_Matcher` modules are scheduled for reuse.
2. Read `abandonned.md` (exact filename with double `n`) to verify your planned approach does not repeat a previously rejected or failed pattern.

## 2. When an Approach Fails or Is Reverted
If you try a library, FFmpeg filter, WebGL technique, layout pattern, or IPC design that fails tests, drops frames, causes sync drift, or hits OS quirks:
- **Do not silently bury the failure.**
- Append a concise entry to `abandonned.md` documenting:
  - Date, Phase/System, What Was Attempted, Exact Failure Symptom, Root Cause, and Replacement Chosen.

## 3. Before Concluding a Successful Task
Once `node scripts/check-architecture.mjs`, typechecking, and tests pass:
- Update the milestone table and Completed Implementation Log in `implementation.md` with the date, created/modified system files, and key verification notes.
