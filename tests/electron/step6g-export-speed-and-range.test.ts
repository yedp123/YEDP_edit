import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, ticksToFrames } from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import { buildExportFilterPlan } from '../../electron/workers/exportFilterBuilder';

function makeAsset(id: string, durationSec = 12): MediaAsset {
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
    fileSizeBytes: 2_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 6G Export: Speed/Reverse/Freeze & In/Out Range Slicing', () => {
  it('slices duration, frame count, and clip trims accurately for In/Out range exports', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_24 } }));
    history.execute({ type: 'importAsset', asset: makeAsset('v1', 12) });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 4 * TICKS_PER_SECOND,
    });

    // Export In=2s, Out=5s (3 seconds total = 72 frames @ 24fps)
    const plan = buildExportFilterPlan({
      jobId: 'job-range',
      project: history.state,
      outputPath: 'C:/exports/range.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
      rangeStartTicks: 2 * TICKS_PER_SECOND,
      rangeEndTicks: 5 * TICKS_PER_SECOND,
    });

    expect(plan.totalDurationTicks).toBe(3 * TICKS_PER_SECOND);
    expect(plan.totalFrames).toBe(ticksToFrames(3 * TICKS_PER_SECOND, FPS_24));
    expect(plan.filterScript).toContain('trim=start=2.000000:duration=2.000000');
    expect(plan.filterScript).toContain('trim=start=4.000000:duration=1.000000');
    expect(plan.filterScript).toContain('setpts=PTS+2.000000/TB[vclip_1]');
  });

  it('emits speed, reverse, and freeze-frame tpad filters in exportFilterBuilder', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_24 } }));
    history.execute({ type: 'importAsset', asset: makeAsset('v1', 12) });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });
    history.execute({ type: 'setClipSpeed', clipId: 'c1', speed: 2, reversed: true });
    history.execute({
      type: 'freezeLastFrame',
      clipId: 'c1',
      freezeClipId: 'c1-freeze',
      durationTicks: 2 * TICKS_PER_SECOND,
    });

    const plan = buildExportFilterPlan({
      jobId: 'job-speed',
      project: history.state,
      outputPath: 'C:/exports/speed.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });

    expect(plan.filterScript).toContain('reverse,setpts=(PTS-STARTPTS)/2.000000');
    expect(plan.filterScript).toContain('areverse');
    expect(plan.filterScript).toContain('atempo=2.0');
    expect(plan.filterScript).toContain('tpad=stop_mode=clone:stop_duration=2.000000');
  });
});
