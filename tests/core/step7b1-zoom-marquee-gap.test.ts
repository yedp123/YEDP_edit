import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  serializeProject,
} from '../../src/systems/core';
import { computeMarqueeIntersectingClipIds } from '../../src/systems/timeline-ui/MarqueeOverlay';
import {
  computeMinPxPerSec,
  findGapAtTrackTicks,
  pxPerSecToZoom,
  zoomToPxPerSec,
} from '../../src/systems/timeline-ui/timelineGeometry';

function makeVideoAsset(id = 'v1'): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: 30 * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: false,
    audioChannels: 0,
    sampleRateHz: 0,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 2048,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 7B-1: Proportional Zoom, Marquee Intersection & Magnetic Gap Closing', () => {
  it('scales minPxPerSec proportionally so 2-hour timelines fit inside the viewport at zoom 0', () => {
    const twoHoursTicks = 7200 * TICKS_PER_SECOND;
    const minPx = computeMinPxPerSec(twoHoursTicks, 900);
    expect(minPx).toBeLessThan(0.15);
    expect(zoomToPxPerSec(0, minPx) * 7200).toBeLessThanOrEqual(900);

    const midPx = zoomToPxPerSec(50, minPx);
    const backZoom = pxPerSecToZoom(midPx, minPx);
    expect(backZoom).toBe(50);

    const shortMin = computeMinPxPerSec(15 * TICKS_PER_SECOND, 900);
    expect(shortMin).toBe(6);
    expect(zoomToPxPerSec(100, shortMin)).toBeCloseTo(2400, 3);
  });

  it('finds intersecting clips accurately under MarqueeOverlay across tracks', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'MarqueeTest' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });

    const v2 = history.state.tracks[0]!;
    const v1 = history.state.tracks[1]!;
    history.execute({
      type: 'placeClip',
      clipId: 'c-v2',
      assetId: asset.id,
      trackId: v2.id,
      timelineStartTicks: 1 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c-v1',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 2 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
    });

    const hits = computeMarqueeIntersectingClipIds(
      history.state.tracks,
      { left: 110, top: 30, width: 120, height: 80 },
      100
    );
    expect(hits).toEqual(['c-v2', 'c-v1']);
  });

  it('detects empty gaps and closes them cleanly with 1-step Undo/Redo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'GapCloseTest' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    const twoSec = framesToTicks(48, FPS_24);
    const fiveSec = framesToTicks(120, FPS_24);

    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: twoSec,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: fiveSec,
      durationTicks: twoSec,
    });

    const trackWithGap = history.state.tracks.find((t) => t.id === v1.id)!;
    const gap = findGapAtTrackTicks(trackWithGap, framesToTicks(72, FPS_24));
    expect(gap).toEqual({ trackId: v1.id, startTicks: twoSec, endTicks: fiveSec });

    const beforeJson = serializeProject(history.state);
    history.execute({
      type: 'closeTrackGap',
      trackId: v1.id,
      gapStartTicks: gap!.startTicks,
      gapEndTicks: gap!.endTicks,
    });

    const closedClips = history.state.tracks.find((t) => t.id === v1.id)!.clips;
    expect(closedClips.map((c) => c.timelineStartTicks)).toEqual([0, twoSec]);

    history.undo();
    expect(serializeProject(history.state)).toBe(beforeJson);

    history.redo();
    expect(
      history.state.tracks.find((t) => t.id === v1.id)!.clips.map((c) => c.timelineStartTicks)
    ).toEqual([0, twoSec]);
  });
});
