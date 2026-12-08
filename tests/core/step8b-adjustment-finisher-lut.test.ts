import { describe, expect, it } from 'vitest';
import {
  ADJUSTMENT_SYNTHETIC_ASSET_ID,
  DEFAULT_GRADE,
  MediaAsset,
  TICKS_PER_SECOND,
} from '../../src/contracts';
import { generateCubeLut, isDefaultGrade, resolveEffectiveGrade } from '../../src/systems/color-grade';
import {
  createEmptyProject,
  deserializeProject,
  reduceEditorCommand,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine';

const SAMPLE_VIDEO_ASSET: MediaAsset = {
  id: 'asset-v1',
  name: 'shot.mp4',
  filePath: 'C:/media/shot.mp4',
  folderId: null,
  kind: 'video',
  durationTicks: 10 * TICKS_PER_SECOND,
  width: 1920,
  height: 1080,
  fps: { num: 24, den: 1 },
  hasVideo: true,
  hasAudio: false,
  audioChannels: 0,
  sampleRateHz: 48000,
  codec: 'h264',
  isVfr: false,
  fileSizeBytes: 1024,
  isOffline: false,
  proxyPath: null,
  waveformPath: null,
  cleanedAudioPath: null,
};

describe('Step 8B: Adjustment Clips, Film Finisher & .cube LUT Export', () => {
  it('places an Adjustment Clip on an upper video track, supports trim/split/paste, and round-trips .yedp.json', () => {
    let project = createEmptyProject({ projectName: 'AdjTest' });
    project = reduceEditorCommand(project, { type: 'importAsset', asset: SAMPLE_VIDEO_ASSET });
    const videoTracks = project.tracks.filter((t) => t.kind === 'video');
    const v1 = videoTracks[videoTracks.length - 1]!;
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'clip-base',
      assetId: SAMPLE_VIDEO_ASSET.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 5 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });

    // Placing adjustment clip at 0 picks the topmost free video track above V1
    project = reduceEditorCommand(project, {
      type: 'createAdjustmentClip',
      clipId: 'adj-1',
      startTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      newTrackId: 'track-v3',
    });

    const adjTrack = project.tracks[0]!;
    const adjClip = adjTrack.clips[0];
    expect(adjClip?.isAdjustment).toBe(true);
    expect(adjClip?.assetId).toBe(ADJUSTMENT_SYNTHETIC_ASSET_ID);

    // Trim unlimited beyond 4s -> 8s
    project = reduceEditorCommand(project, {
      type: 'trimClip',
      clipId: 'adj-1',
      edge: 'out',
      newBoundaryTicks: 8 * TICKS_PER_SECOND,
    });
    expect(project.tracks[0]?.clips[0]?.durationTicks).toBe(8 * TICKS_PER_SECOND);

    // Split adjustment clip at 3s
    project = reduceEditorCommand(project, {
      type: 'splitClip',
      clipId: 'adj-1',
      splitAtTicks: 3 * TICKS_PER_SECOND,
      rightClipId: 'adj-1-r',
    });
    expect(project.tracks[0]?.clips).toHaveLength(2);
    expect(project.tracks[0]?.clips[1]?.isAdjustment).toBe(true);

    // .yedp.json serialization round-trip preserves isAdjustment + Film Finisher
    project = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 'adj-1',
      params: { grade: { grainAmount: 35, grainSize: 70, halation: 40, deflicker: 25 } },
    });
    const raw = serializeProject(project);
    const loaded = deserializeProject(raw);
    const loadedAdj = loaded.tracks[0]?.clips[0];
    expect(loadedAdj?.isAdjustment).toBe(true);
    expect(loadedAdj?.params.grade.grainAmount).toBe(35);
    expect(loadedAdj?.params.grade.grainSize).toBe(70);
    expect(loadedAdj?.params.grade.halation).toBe(40);
    expect(loadedAdj?.params.grade.deflicker).toBe(25);
  });

  it('treats Film Finisher params as backward-compatible and scales them with grade strength', () => {
    expect(isDefaultGrade(DEFAULT_GRADE)).toBe(true);
    const withFinisher = { ...DEFAULT_GRADE, grainAmount: 40, halation: 20, deflicker: 10, strength: 50 };
    expect(isDefaultGrade(withFinisher)).toBe(false);
    const eff = resolveEffectiveGrade(withFinisher);
    expect(eff.grainAmount).toBe(20);
    expect(eff.halation).toBe(10);
    expect(eff.deflicker).toBe(5);
    expect(eff.grainSize).toBe(50);
  });

  it('generates a valid 33x33x33 .cube 3D LUT', () => {
    const lutText = generateCubeLut({ ...DEFAULT_GRADE, exposure: 0.5, contrast: 20 }, 33, 'TestLut');
    const lines = lutText
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));
    expect(lines[0]).toBe('TITLE "TestLut"');
    expect(lines[1]).toBe('LUT_3D_SIZE 33');
    expect(lines[2]).toBe('DOMAIN_MIN 0.0 0.0 0.0');
    expect(lines[3]).toBe('DOMAIN_MAX 1.0 1.0 1.0');
    const dataLines = lines.slice(4);
    expect(dataLines).toHaveLength(33 * 33 * 33);
    const first = dataLines[0]!.split(' ').map(Number);
    const last = dataLines[dataLines.length - 1]!.split(' ').map(Number);
    expect(first).toHaveLength(3);
    expect(last.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)).toBe(true);
  });

  it('routes Adjustment Clips and Film Finisher grades through the compositor export pipe', () => {
    let project = createEmptyProject({ projectName: 'PipeTest' });
    project = reduceEditorCommand(project, { type: 'importAsset', asset: SAMPLE_VIDEO_ASSET });
    const v1 = project.tracks.find((t) => t.kind === 'video')!;
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: SAMPLE_VIDEO_ASSET.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });
    expect(projectNeedsCompositorPipe(project)).toBe(false);

    const withGrain = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 'c1',
      params: { grade: { grainAmount: 25 } },
    });
    expect(projectNeedsCompositorPipe(withGrain)).toBe(true);

    const withAdj = reduceEditorCommand(project, {
      type: 'createAdjustmentClip',
      clipId: 'adj-pipe',
      startTicks: 0,
      durationTicks: 2 * TICKS_PER_SECOND,
    });
    expect(projectNeedsCompositorPipe(withAdj)).toBe(true);
  });
});
