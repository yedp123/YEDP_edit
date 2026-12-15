import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADE, FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  generateCubeLut,
  gradeRgbPixel,
  isDefaultGrade,
  parseCubeLut,
  sampleParsedCubeLutTrilinear,
} from '../../src/systems/color-grade';
import {
  createEmptyProject,
  deserializeProject,
  reduceEditorCommand,
  relativizeProjectPaths,
  resolveProjectPaths,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/exportLayerResolver';

function makeAsset(id: string, filePath: string): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(48, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 9D: .cube 3D LUT Import, Parity & Serialization', () => {
  it('round-trips a complex OKLab grade through generateCubeLut -> parseCubeLut within < 0.008 max channel error', () => {
    const grade = {
      ...DEFAULT_GRADE,
      exposure: 0.35,
      contrast: 22,
      highlights: -15,
      shadows: 18,
      temperature: 28,
      tint: -12,
      saturation: 16,
      shadowTemp: -10,
      highlightTemp: 14,
      strength: 100,
    };
    const cubeText = generateCubeLut(grade, 33, 'Test_Look');
    const parsed = parseCubeLut(cubeText);
    expect(parsed.title).toBe('Test_Look');
    expect(parsed.size).toBe(33);
    expect(parsed.stripWidth).toBe(33 * 33);
    expect(parsed.stripHeight).toBe(33);

    const samples: [number, number, number][] = [
      [0.05, 0.05, 0.05],
      [0.2, 0.1, 0.08],
      [0.5, 0.5, 0.5],
      [0.75, 0.45, 0.25],
      [0.15, 0.65, 0.85],
      [0.9, 0.88, 0.82],
      [0.33, 0.72, 0.41],
      [0.82, 0.22, 0.55],
    ];
    let maxErr = 0;
    for (const [r, g, b] of samples) {
      const [er, eg, eb] = gradeRgbPixel(r, g, b, grade);
      const [lr, lg, lb] = sampleParsedCubeLutTrilinear(parsed, r, g, b);
      maxErr = Math.max(maxErr, Math.abs(er - lr), Math.abs(eg - lg), Math.abs(eb - lb));
    }
    expect(maxErr).toBeLessThan(0.008);
  });

  it('parses 1D .cube LUTs, custom DOMAIN_MIN/MAX, and rejects malformed files', () => {
    const lut1D = [
      '# Comment line',
      'TITLE "Invert_1D"',
      'LUT_1D_SIZE 3',
      'DOMAIN_MIN 0.1 0.1 0.1',
      'DOMAIN_MAX 0.9 0.9 0.9',
      '1.0 1.0 1.0',
      '0.5 0.5 0.5',
      '0.0 0.0 0.0',
    ].join('\n');
    const parsed = parseCubeLut(lut1D);
    expect(parsed.size).toBe(33);
    expect(parsed.domainMin).toEqual([0.1, 0.1, 0.1]);
    expect(parsed.domainMax).toEqual([0.9, 0.9, 0.9]);
    const [r, g, b] = sampleParsedCubeLutTrilinear(parsed, 0.1, 0.5, 0.9);
    expect(r).toBeCloseTo(1.0, 2);
    expect(g).toBeCloseTo(0.5, 2);
    expect(b).toBeCloseTo(0.0, 2);

    expect(() => parseCubeLut('TITLE "Broken"\n0.0 0.0 0.0\n')).toThrow();
  });

  it('flags active LUTs in isDefaultGrade and triggers projectNeedsCompositorPipe', () => {
    expect(isDefaultGrade({ ...DEFAULT_GRADE, lutPath: 'D:\\P\\AI_Media\\LUTs\\look.cube', lutIntensity: 80 })).toBe(false);
    expect(isDefaultGrade({ ...DEFAULT_GRADE, lutPath: 'D:\\P\\AI_Media\\LUTs\\look.cube', lutIntensity: 0 })).toBe(true);

    let state = createEmptyProject({ projectName: 'LutPipe' });
    state = { ...state, assets: [makeAsset('a1', 'D:\\P\\Media\\a.mp4')] };
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: TICKS_PER_SECOND,
      params: { grade: { lutPath: 'D:\\P\\AI_Media\\LUTs\\look.cube', lutName: 'look', lutIntensity: 75 } },
    });
    expect(projectNeedsCompositorPipe(state)).toBe(true);
  });

  it('round-trips lutPath, lutName, and lutIntensity through .yedp.json and relative path resolution', () => {
    let state = createEmptyProject({ projectName: 'LutSave' });
    state = { ...state, assets: [makeAsset('a1', 'D:\\Proj\\Media\\v.mp4')] };
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: TICKS_PER_SECOND,
      params: {
        grade: {
          lutPath: 'D:\\Proj\\AI_Media\\LUTs\\film_1234abcd.cube',
          lutName: 'film',
          lutIntensity: 65,
        },
      },
    });

    const rel = relativizeProjectPaths(state, 'D:\\Proj');
    const json = serializeProject(rel);
    const loaded = resolveProjectPaths(deserializeProject(json), 'E:\\MovedProj');
    const clip = loaded.tracks.find((t: { id: string }) => t.id === 'track-v1')!.clips[0]!;
    expect(clip.params.grade.lutPath).toBe('E:\\MovedProj\\AI_Media\\LUTs\\film_1234abcd.cube');
    expect(clip.params.grade.lutName).toBe('film');
    expect(clip.params.grade.lutIntensity).toBe(65);
  });
});
