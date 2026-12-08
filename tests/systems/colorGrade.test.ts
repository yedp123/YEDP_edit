import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADE, FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  computeAutoBalanceGrade,
  generateCubeLut,
  gradeRgbPixel,
  isDefaultGrade,
  resolveEffectiveGrade,
} from '../../src/systems/color-grade';
import { createEmptyProject, reduceEditorCommand } from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/compositorExportRunner';

describe('color-grade OKLab math & .cube LUT', () => {
  it('preserves exact identity for DEFAULT_GRADE and strength=0', () => {
    const samples: [number, number, number][] = [
      [0, 0, 0],
      [0.25, 0.5, 0.75],
      [0.9, 0.4, 0.1],
      [1, 1, 1],
    ];
    for (const [r, g, b] of samples) {
      const [or, og, ob] = gradeRgbPixel(r, g, b, DEFAULT_GRADE);
      expect(or).toBeCloseTo(r, 4);
      expect(og).toBeCloseTo(g, 4);
      expect(ob).toBeCloseTo(b, 4);

      const [zr, zg, zb] = gradeRgbPixel(r, g, b, {
        ...DEFAULT_GRADE,
        exposure: 1.5,
        contrast: 40,
        temperature: 50,
        strength: 0,
      });
      expect(zr).toBeCloseTo(r, 4);
      expect(zg).toBeCloseTo(g, 4);
      expect(zb).toBeCloseTo(b, 4);
    }

    expect(isDefaultGrade({ ...DEFAULT_GRADE, exposure: 1.2, strength: 0 })).toBe(true);
    expect(resolveEffectiveGrade({ ...DEFAULT_GRADE, exposure: 1.0, strength: 50 }).exposure).toBeCloseTo(0.5, 4);
  });

  it('generates valid 33x33x33 .cube LUT matching gradeRgbPixel', () => {
    const grade = { ...DEFAULT_GRADE, exposure: 0.35, contrast: 15, temperature: -12 };
    const cube = generateCubeLut(grade, 33, 'TestLUT');
    const lines = cube.trim().split(/\r?\n/);

    expect(lines[0]).toBe('TITLE "TestLUT"');
    expect(lines).toContain('LUT_3D_SIZE 33');

    const dataLines = lines.filter((l) => /^\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+$/.test(l));
    expect(dataLines.length).toBe(33 * 33 * 33);

    // Midpoint (16,16,16) => (0.5, 0.5, 0.5)
    const midIdx = 16 * 33 * 33 + 16 * 33 + 16;
    const [lr, lg, lb] = dataLines[midIdx]!.split(' ').map(Number);
    const [pr, pg, pb] = gradeRgbPixel(0.5, 0.5, 0.5, grade);
    expect(lr).toBeCloseTo(pr, 5);
    expect(lg).toBeCloseTo(pg, 5);
    expect(lb).toBeCloseTo(pb, 5);
  });

  it('computes auto-balance corrections for dark warm pixels', () => {
    const rgba = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) {
      rgba[i * 4] = 80;
      rgba[i * 4 + 1] = 55;
      rgba[i * 4 + 2] = 35;
      rgba[i * 4 + 3] = 255;
    }
    const patch = computeAutoBalanceGrade(rgba);
    expect(patch.exposure).toBeGreaterThan(0);
    expect(patch.temperature).toBeLessThan(0);
  });
});

describe('projectNeedsCompositorPipe parity routing', () => {
  it('routes plain cuts to fast FFmpeg and transforms/grades/masks to WebGL2 pipe', () => {
    let project = createEmptyProject({ projectName: 'Parity' });
    const asset: MediaAsset = {
      id: 'a1',
      name: 'shot.mp4',
      filePath: 'D:\\shot.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: 5 * TICKS_PER_SECOND,
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: true,
      audioChannels: 2,
      sampleRateHz: 48000,
      codec: 'H264',
      isVfr: false,
      fileSizeBytes: 1000,
      isOffline: false,
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
    };
    project = reduceEditorCommand(project, { type: 'importAsset', asset });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(48, FPS_24),
    });

    expect(projectNeedsCompositorPipe(project)).toBe(false);

    const graded = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 'c1',
      params: { grade: { exposure: 0.4 } },
    });
    expect(projectNeedsCompositorPipe(graded)).toBe(true);
  });
});
