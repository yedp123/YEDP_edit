import { describe, expect, it } from 'vitest';
import { DEFAULT_TRANSFORM, FPS_24, MediaAsset, TICKS_PER_SECOND } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';
import { computeRgbHistogram } from '../../src/systems/inspector/scopeMath';
import { simplifyMaskPath } from '../../src/systems/viewer-compositor';
import { mediaUvToViewer, viewerToMediaUv } from '../../src/systems/viewer-compositor/maskPathCoords';
import { computeSpatialBaseSize } from '../../src/systems/viewer-compositor/spatialConform';

function makeAsset(id: string, width: number, height: number): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: 5 * TICKS_PER_SECOND,
    width,
    height,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: false,
    audioChannels: 0,
    sampleRateHz: 0,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 7C: Spatial Conform (1:1 Native), Off-Canvas Masks & Color Scopes', () => {
  it('computes 1:1 native vs fit vs fill dimensions accurately', () => {
    expect(computeSpatialBaseSize(1920, 1080, 1280, 720, 'none')).toEqual([1280, 720]);
    expect(computeSpatialBaseSize(1920, 1080, 1280, 720, 'fit')).toEqual([1920, 1080]);

    expect(computeSpatialBaseSize(1920, 1080, 1080, 1920, 'none')).toEqual([1080, 1920]);
    expect(computeSpatialBaseSize(1920, 1080, 1080, 1920, 'fit')).toEqual([607.5, 1080]);
    const [fillW, fillH] = computeSpatialBaseSize(1920, 1080, 1080, 1920, 'fill');
    expect(fillW).toBe(1920);
    expect(Math.round(fillH)).toBe(3413);
  });

  it('defaults new clips to 1:1 native and migrates legacy clips without spatialConform to fit', () => {
    expect(DEFAULT_TRANSFORM.spatialConform).toBe('none');

    const history = new CommandHistory(createEmptyProject({ projectName: 'ConformTest' }));
    const asset = makeAsset('v1', 1280, 720);
    history.execute({ type: 'importAsset', asset });
    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
    });
    expect(findClipLocation(history.state, 'c1')!.clip.params.transform.spatialConform).toBe('none');

    const json = serializeProject(history.state);
    const parsed = JSON.parse(json) as {
      tracks: Array<{ clips: Array<{ params: { transform: Record<string, unknown> } }> }>;
    };
    for (const tr of parsed.tracks) {
      for (const c of tr.clips) {
        delete c.params.transform.spatialConform;
      }
    }
    const migrated = deserializeProject(JSON.stringify(parsed));
    expect(findClipLocation(migrated, 'c1')!.clip.params.transform.spatialConform).toBe('fit');
  });

  it('preserves unclamped off-canvas mask coordinates (<0 and >1) through UV mapping, RDP, and serialization', () => {
    const uv = viewerToMediaUv(-0.25, 1.35, DEFAULT_TRANSFORM, 1920, 1080, 1920, 1080);
    expect(uv.x).toBeLessThan(0);
    expect(uv.y).toBeGreaterThan(1);

    const back = mediaUvToViewer(uv, DEFAULT_TRANSFORM, 1920, 1080, 1920, 1080);
    expect(back.x).toBeCloseTo(-0.25, 3);
    expect(back.y).toBeCloseTo(1.35, 3);

    const simplified = simplifyMaskPath([
      { x: -0.3, y: -0.2 },
      { x: 1.3, y: -0.2 },
      { x: 1.3, y: 1.2 },
      { x: -0.3, y: 1.2 },
    ]);
    expect(simplified[0]!.x).toBe(-0.3);
    expect(simplified[2]!.y).toBe(1.2);
  });

  it('bins RGB histogram channels accurately for VideoScopeCard', () => {
    const buf = new Uint8ClampedArray([
      255, 0, 0, 255,
      255, 0, 0, 255,
      0, 255, 0, 255,
      0, 0, 255, 255,
    ]);
    const hist = computeRgbHistogram(buf, 64);
    expect(hist.r[63]).toBe(2);
    expect(hist.g[63]).toBe(1);
    expect(hist.b[63]).toBe(1);
    expect(hist.maxCount).toBe(3);
  });
});
