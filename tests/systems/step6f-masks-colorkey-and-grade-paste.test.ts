import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COLOR_KEY,
  DEFAULT_GRADE,
  GradeParams,
  MaskPoint,
} from '../../src/contracts';
import {
  buildPasteGradeCommand,
  resolveSelectedVideoClips,
} from '../../src/shared';
import { createMockSeedProject } from '../../src/shared/mockProjectSeed';
import { computeAutoBalanceGrade } from '../../src/systems/color-grade';
import {
  CommandHistory,
  deserializeProject,
  findClipLocation,
  reduceEditorCommand,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/compositorExportRunner';
import {
  isCustomPathMaskActive,
  isPointInPolygon,
  simplifyMaskPath,
} from '../../src/systems/viewer-compositor';

describe('Step 6F — Custom Polygon/Lasso Masks, Color Key & Multi-Clip Paste Grade', () => {
  it('simplifies noisy freehand Lasso paths via Ramer-Douglas-Peucker including closed loops', () => {
    const noisySquare: MaskPoint[] = [];
    for (let i = 0; i <= 20; i++) {
      noisySquare.push({ x: 0.2 + (i / 20) * 0.6, y: 0.2 + (i % 2) * 0.001 });
    }
    for (let i = 1; i <= 20; i++) {
      noisySquare.push({ x: 0.8 + (i % 2) * 0.001, y: 0.2 + (i / 20) * 0.6 });
    }
    for (let i = 1; i <= 20; i++) {
      noisySquare.push({ x: 0.8 - (i / 20) * 0.6, y: 0.8 - (i % 2) * 0.001 });
    }
    for (let i = 1; i <= 20; i++) {
      noisySquare.push({ x: 0.2 - (i % 2) * 0.001, y: 0.8 - (i / 20) * 0.6 });
    }

    expect(noisySquare.length).toBe(81);
    const simplified = simplifyMaskPath(noisySquare, 0.005);
    expect(simplified.length).toBeGreaterThanOrEqual(4);
    expect(simplified.length).toBeLessThanOrEqual(8);

    expect(isPointInPolygon(0.5, 0.5, simplified)).toBe(true);
    expect(isPointInPolygon(0.05, 0.05, simplified)).toBe(false);
  });

  it('round-trips polygon/lasso masks and colorKey in .yedp.json and back-fills legacy projects', () => {
    let project = createMockSeedProject();
    const clip = findClipLocation(project, 'clip-v1-1')!.clip;

    expect(clip.params.colorKey).toEqual(DEFAULT_COLOR_KEY);
    expect(clip.params.mask.points).toEqual([]);
    expect(isCustomPathMaskActive(clip.params.mask)).toBe(false);

    const triPoints: MaskPoint[] = [
      { x: 0.5, y: 0.15 },
      { x: 0.85, y: 0.85 },
      { x: 0.15, y: 0.85 },
    ];

    project = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 'clip-v1-1',
      params: {
        mask: { shape: 'polygon', points: triPoints, closed: true, feather: 18, invert: true },
        colorKey: {
          enabled: true,
          targetR: 12,
          targetG: 210,
          targetB: 55,
          tolerance: 34,
          softness: 20,
          invert: false,
        },
      },
    });

    const json = serializeProject(project);
    const reloaded = deserializeProject(json);
    const reloadedClip = findClipLocation(reloaded, 'clip-v1-1')!.clip;

    expect(reloadedClip.params.mask.shape).toBe('polygon');
    expect(reloadedClip.params.mask.points).toEqual(triPoints);
    expect(reloadedClip.params.mask.closed).toBe(true);
    expect(reloadedClip.params.mask.feather).toBe(18);
    expect(reloadedClip.params.mask.invert).toBe(true);
    expect(isCustomPathMaskActive(reloadedClip.params.mask)).toBe(true);
    expect(reloadedClip.params.colorKey).toEqual({
      enabled: true,
      targetR: 12,
      targetG: 210,
      targetB: 55,
      tolerance: 34,
      softness: 20,
      invert: false,
    });
    expect(projectNeedsCompositorPipe(reloaded)).toBe(true);

    // Simulate legacy .yedp.json without mask.points or colorKey
    const rawLegacy = JSON.parse(serializeProject(createMockSeedProject())) as Record<string, unknown>;
    const rawTracks = rawLegacy.tracks as Array<{ clips: Array<{ params: Record<string, unknown> }> }>;
    for (const tr of rawTracks) {
      for (const c of tr.clips) {
        delete c.params.colorKey;
        c.params.mask = {
          shape: 'none',
          centerX: 0.5,
          centerY: 0.5,
          width: 0.5,
          height: 0.5,
          feather: 0,
          invert: false,
        };
      }
    }

    const upgraded = deserializeProject(JSON.stringify(rawLegacy));
    const upgradedClip = findClipLocation(upgraded, 'clip-v1-1')!.clip;
    expect(upgradedClip.params.mask.points).toEqual([]);
    expect(upgradedClip.params.colorKey).toEqual(DEFAULT_COLOR_KEY);
  });

  it('pastes copied Grade onto multiple selected video clips in a single Undo/Redo transaction', () => {
    const initial = createMockSeedProject();
    const history = new CommandHistory(initial);

    const customGrade: GradeParams = {
      ...DEFAULT_GRADE,
      exposure: 0.45,
      contrast: 18,
      highlights: -12,
      shadows: 14,
      blacks: -6,
      saturation: 12,
      temperature: -16,
      tint: 5,
      strength: 100,
    };

    const selectedIds = ['clip-v1-1', 'clip-v1-2', 'clip-v1-3', 'clip-a1-1'];
    const resolvedVideos = resolveSelectedVideoClips(history.state, selectedIds);
    expect(resolvedVideos.map((c) => c.id)).toEqual(['clip-v1-1', 'clip-v1-2', 'clip-v1-3']);

    const pasteCmd = buildPasteGradeCommand(history.state, selectedIds, customGrade);
    expect(pasteCmd).not.toBeNull();
    expect(pasteCmd!.type).toBe('batchUpdateClipParams');

    history.execute(pasteCmd!);
    expect(findClipLocation(history.state, 'clip-v1-1')!.clip.params.grade).toEqual(customGrade);
    expect(findClipLocation(history.state, 'clip-v1-2')!.clip.params.grade).toEqual(customGrade);
    expect(findClipLocation(history.state, 'clip-v1-3')!.clip.params.grade).toEqual(customGrade);
    expect(findClipLocation(history.state, 'clip-v1-4')!.clip.params.grade).toEqual(DEFAULT_GRADE);

    // Single Undo reverts all 3 video clips together
    history.undo();
    expect(findClipLocation(history.state, 'clip-v1-1')!.clip.params.grade).toEqual(DEFAULT_GRADE);
    expect(findClipLocation(history.state, 'clip-v1-2')!.clip.params.grade).toEqual(DEFAULT_GRADE);
    expect(findClipLocation(history.state, 'clip-v1-3')!.clip.params.grade).toEqual(DEFAULT_GRADE);

    // Single Redo reapplies all 3 video clips together
    history.redo();
    expect(findClipLocation(history.state, 'clip-v1-2')!.clip.params.grade).toEqual(customGrade);
  });

  it('computes Auto Balance adjustments from dark warm RGBA pixel buffers', () => {
    const pxCount = 64 * 36;
    const buf = new Uint8ClampedArray(pxCount * 4);
    for (let i = 0; i < pxCount; i++) {
      buf[i * 4] = 95;
      buf[i * 4 + 1] = 68;
      buf[i * 4 + 2] = 42;
      buf[i * 4 + 3] = 255;
    }
    const patch = computeAutoBalanceGrade(buf);
    expect(patch.exposure).toBeGreaterThan(0);
    expect(patch.temperature).toBeLessThan(0);
    expect(patch.strength).toBe(100);
  });
});
