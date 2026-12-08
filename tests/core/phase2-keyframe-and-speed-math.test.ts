import { describe, expect, it } from 'vitest';
import {
  ClipMaskLayer,
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  buildSpeedRampPresetPoints,
  computeClipSourceTicks,
} from '../../src/contracts';
import { evaluateMaskAtOffset } from '../../electron/workers/inpaintMath';
import {
  DEFAULT_AUTO_DUCK_OPTIONS,
  buildAutoDuckVolumeKeyframes,
} from '../../src/systems/audio-engine';
import {
  CommandHistory,
  computeSnappedClipKeyframeOffset,
  createEmptyProject,
  evaluateClipParamsAtTicks,
  keyframeTimeToTimelineTicks,
} from '../../src/systems/core';

function makeMediaAsset(id: string, durationSec = 20): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: durationSec * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 2048,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Phase 2: Dual Time-Domain Keyframes, Auto-Duck & Speed-Ramp Splitting', () => {
  it('keeps speed keyframes 0-based timeline-local and opacity keyframes media-source-based on trimmed clips', () => {
    const asset = makeMediaAsset('v1', 20);
    const hist = new CommandHistory({ ...createEmptyProject({ projectName: 'DualDomain' }), assets: [asset] });
    hist.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 5 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    const ramp = buildSpeedRampPresetPoints('montage-speed-in', 4 * TICKS_PER_SECOND, FPS_24);
    hist.execute({ type: 'setPropertyKeyframes', clipId: 'c1', property: 'speed', keyframes: ramp });
    const clip = hist.state.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;

    expect(computeSnappedClipKeyframeOffset(clip, 2 * TICKS_PER_SECOND, FPS_24, 'speed')).toBe(0);
    expect(keyframeTimeToTimelineTicks(clip, 0, 'speed')).toBe(2 * TICKS_PER_SECOND);

    const opOffset = computeSnappedClipKeyframeOffset(clip, 3 * TICKS_PER_SECOND, FPS_24, 'opacity');
    expect(opOffset).toBe(computeClipSourceTicks(clip, 3 * TICKS_PER_SECOND));
    expect(keyframeTimeToTimelineTicks(clip, opOffset, 'opacity')).toBe(3 * TICKS_PER_SECOND);
  });

  it('evaluates Auto-Duck keyframes accurately on trimmed and reversed clips', () => {
    const asset = makeMediaAsset('mus', 20);
    const hist = new CommandHistory({ ...createEmptyProject({ projectName: 'DuckTrimRev' }), assets: [asset] });
    hist.execute({
      type: 'placeClip',
      clipId: 'm1',
      assetId: 'mus',
      trackId: 'track-a2',
      timelineStartTicks: 0,
      sourceInTicks: 5 * TICKS_PER_SECOND,
      durationTicks: 8 * TICKS_PER_SECOND,
    });
    hist.execute({
      type: 'updateClipParams',
      clipId: 'm1',
      params: { reversed: true },
    });
    const clip = hist.state.tracks.find((t) => t.id === 'track-a2')!.clips[0]!;
    const kfs = buildAutoDuckVolumeKeyframes({
      targetClip: clip,
      baseVolumeDb: 0,
      spans: [{ startTicks: 3 * TICKS_PER_SECOND, endTicks: 5 * TICKS_PER_SECOND }],
      options: DEFAULT_AUTO_DUCK_OPTIONS,
      fps: FPS_24,
    });
    hist.execute({
      type: 'setPropertyKeyframes',
      clipId: 'm1',
      property: 'audio.volumeDb',
      keyframes: kfs,
    });
    const duckedClip = hist.state.tracks.find((t) => t.id === 'track-a2')!.clips[0]!;
    expect(evaluateClipParamsAtTicks(duckedClip, 4 * TICKS_PER_SECOND).audio.volumeDb).toBe(-12);
    expect(evaluateClipParamsAtTicks(duckedClip, 1 * TICKS_PER_SECOND).audio.volumeDb).toBe(0);
  });

  it('preserves opacity & speed-ramp continuity across splitClipAtPoints and stripSilenceRanges', () => {
    const asset = makeMediaAsset('v1', 20);
    const hist = new CommandHistory({ ...createEmptyProject({ projectName: 'SplitSpeed' }), assets: [asset] });
    hist.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    const ramp = buildSpeedRampPresetPoints('hero-slow-down', 4 * TICKS_PER_SECOND, FPS_24);
    hist.execute({ type: 'setPropertyKeyframes', clipId: 'c1', property: 'speed', keyframes: ramp });
    hist.execute({
      type: 'setPropertyKeyframes',
      clipId: 'c1',
      property: 'opacity',
      keyframes: [
        { sourceOffsetTicks: 4 * TICKS_PER_SECOND, value: 100, easing: 'linear' },
        { sourceOffsetTicks: 8 * TICKS_PER_SECOND, value: 20, easing: 'linear' },
      ],
    });

    const orig = hist.state.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    const expectedSrcAt3s = computeClipSourceTicks(orig, 3 * TICKS_PER_SECOND);
    const expectedOpAt3s = evaluateClipParamsAtTicks(orig, 3 * TICKS_PER_SECOND).opacity;

    const splitState = hist.execute({
      type: 'splitClipAtPoints',
      clipId: 'c1',
      cutTicksList: [2 * TICKS_PER_SECOND],
      idPrefix: 'sc',
    });
    const right = splitState.tracks.find((t) => t.id === 'track-v1')!.clips[1]!;
    expect(computeClipSourceTicks(right, 3 * TICKS_PER_SECOND)).toBe(expectedSrcAt3s);
    expect(evaluateClipParamsAtTicks(right, 3 * TICKS_PER_SECOND).opacity).toBeCloseTo(expectedOpAt3s, 3);

    hist.undo();
    const strippedState = hist.execute({
      type: 'stripSilenceRanges',
      ranges: [{ startTicks: TICKS_PER_SECOND, endTicks: 2 * TICKS_PER_SECOND }],
      idPrefix: 'sil',
    });
    const strippedRight = strippedState.tracks.find((t) => t.id === 'track-v1')!.clips[1]!;
    // Timeline 2s after stripping [1s..2s] corresponds to original timeline 3s
    expect(computeClipSourceTicks(strippedRight, 2 * TICKS_PER_SECOND)).toBe(expectedSrcAt3s);
    expect(evaluateClipParamsAtTicks(strippedRight, 2 * TICKS_PER_SECOND).opacity).toBeCloseTo(expectedOpAt3s, 3);
  });

  it('evaluates animated inpaint masks with hold and ease-in-out easing at media offsets', () => {
    const mask: ClipMaskLayer = {
      id: 'm1',
      name: 'M1',
      enabled: true,
      mode: 'add',
      shape: 'rectangle',
      centerX: 0.2,
      centerY: 0.5,
      width: 0.1,
      height: 0.1,
      feather: 0,
      opacity: 100,
      invert: false,
      points: [],
      closed: true,
      pathKeyframes: [
        { sourceOffsetTicks: 5 * TICKS_PER_SECOND, centerX: 0.2, centerY: 0.5, width: 0.1, height: 0.1, points: [], easing: 'hold' },
        { sourceOffsetTicks: 7 * TICKS_PER_SECOND, centerX: 0.8, centerY: 0.5, width: 0.1, height: 0.1, points: [], easing: 'linear' },
      ],
    };
    const mid = evaluateMaskAtOffset(mask, 6 * TICKS_PER_SECOND);
    expect(mid.centerX).toBe(0.2);
    const end = evaluateMaskAtOffset(mask, 7 * TICKS_PER_SECOND);
    expect(end.centerX).toBe(0.8);
  });
});
