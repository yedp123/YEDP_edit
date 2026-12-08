import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { isManagedCacheFilename, purgeCache, updateCacheSettings } from '../../electron/main/cacheManager';
import { computeThumbnailSpriteGrid } from '../../electron/workers/thumbnailWorker';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, ThumbnailSpriteMeta } from '../../src/contracts';
import {
  computeFilmstripSampleSourceTicks,
  computeVisibleFilmstripTiles,
  getSpriteTileRect,
  mapSourceTicksToTileIndex,
} from '../../src/shared/thumbnailSpriteMath';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  serializeProject,
} from '../../src/systems/core';
import { computeUniformViewerFrameSize } from '../../src/systems/viewer-compositor';

vi.mock('electron', () => ({
  app: {
    getPath: () => path.join(os.tmpdir(), 'yedp-step8a-electron-test'),
    isPackaged: false,
  },
}));

const SAMPLE_META: ThumbnailSpriteMeta = {
  version: 1,
  tileWidth: 160,
  tileHeight: 90,
  columns: 10,
  rows: 2,
  tileCount: 20,
  posterTileIndex: 4,
  spriteFileName: 'thumbs_abcdef123456.jpg',
  posterFileName: 'poster_abcdef123456.jpg',
};

function makeAsset(id = 'vid-1'): MediaAsset {
  return {
    id,
    name: 'Clip_01.mp4',
    filePath: 'C:/media/Clip_01.mp4',
    folderId: null,
    kind: 'video',
    durationTicks: 20 * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 4096,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 8A: Filmstrip Sprite Mapping, Viewport Culling & Cache Allowlisting', () => {
  it('maps sprite tile indices accurately across normal, 2x speed, reversed, and freeze-frame clips', () => {
    const assetDur = 20 * TICKS_PER_SECOND; // 20 tiles -> 1 tile per second (0..19)

    // 1. Normal 1x trimmed [4s .. 10s]
    const normLayout = computeVisibleFilmstripTiles({
      clipWidthPx: 600,
      clipHeightPx: 40,
      visibleStartPx: 0,
      visibleEndPx: 600,
      assetDurationTicks: assetDur,
      sourceInTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 6 * TICKS_PER_SECOND,
      speed: 1,
      reversed: false,
      freezeFrame: false,
      meta: SAMPLE_META,
    });
    expect(normLayout.tiles.length).toBeGreaterThan(4);
    const firstNorm = normLayout.tiles[0]!.tileIndex;
    const lastNorm = normLayout.tiles[normLayout.tiles.length - 1]!.tileIndex;
    expect(firstNorm).toBe(4);
    expect(lastNorm).toBe(9);
    for (let i = 1; i < normLayout.tiles.length; i++) {
      expect(normLayout.tiles[i]!.tileIndex).toBeGreaterThanOrEqual(normLayout.tiles[i - 1]!.tileIndex);
    }

    // 2. 2x Speed: 4s timeline duration starting at 2s spans [2s .. 10s] of source media
    const fastStartTicks = computeFilmstripSampleSourceTicks({
      sourceInTicks: 2 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      speed: 2,
      reversed: false,
      freezeFrame: false,
      timelineFraction: 0.05,
    });
    const fastEndTicks = computeFilmstripSampleSourceTicks({
      sourceInTicks: 2 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      speed: 2,
      reversed: false,
      freezeFrame: false,
      timelineFraction: 0.95,
    });
    expect(mapSourceTicksToTileIndex(fastStartTicks, assetDur, 20)).toBe(2);
    expect(mapSourceTicksToTileIndex(fastEndTicks, assetDur, 20)).toBe(9);

    // 3. Reversed: tiles run backward from sourceOut to sourceIn
    const revLayout = computeVisibleFilmstripTiles({
      clipWidthPx: 600,
      clipHeightPx: 40,
      visibleStartPx: 0,
      visibleEndPx: 600,
      assetDurationTicks: assetDur,
      sourceInTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 6 * TICKS_PER_SECOND,
      speed: 1,
      reversed: true,
      freezeFrame: false,
      meta: SAMPLE_META,
    });
    expect(revLayout.tiles[0]!.tileIndex).toBe(9);
    expect(revLayout.tiles[revLayout.tiles.length - 1]!.tileIndex).toBe(4);
    for (let i = 1; i < revLayout.tiles.length; i++) {
      expect(revLayout.tiles[i]!.tileIndex).toBeLessThanOrEqual(revLayout.tiles[i - 1]!.tileIndex);
    }

    // 4. Freeze-Frame: every tile across the clip repeats the exact held frame
    const freezeLayout = computeVisibleFilmstripTiles({
      clipWidthPx: 800,
      clipHeightPx: 40,
      visibleStartPx: 0,
      visibleEndPx: 800,
      assetDurationTicks: assetDur,
      sourceInTicks: 11 * TICKS_PER_SECOND,
      durationTicks: 8 * TICKS_PER_SECOND,
      speed: 1,
      reversed: false,
      freezeFrame: true,
      meta: SAMPLE_META,
    });
    expect(freezeLayout.tiles.length).toBeGreaterThan(6);
    for (const tile of freezeLayout.tiles) {
      expect(tile.tileIndex).toBe(11);
      expect(tile).toMatchObject(getSpriteTileRect(11, SAMPLE_META));
    }
  });

  it('viewport-culls 2-hour clips and scales tile width with dynamic track height (36..180px)', () => {
    const twoHoursTicks = 7200 * TICKS_PER_SECOND;
    const grid = computeThumbnailSpriteGrid(twoHoursTicks, 'video');
    expect(grid.tileCount).toBeLessThanOrEqual(60);
    expect(grid.columns).toBe(10);

    // 2 hours @ 240 px/s = 1,728,000 px wide clip; viewport shows only 1,400 px window
    const culled = computeVisibleFilmstripTiles({
      clipWidthPx: 1_728_000,
      clipHeightPx: 28, // 36px track height - 8px padding
      visibleStartPx: 800_000,
      visibleEndPx: 801_400,
      assetDurationTicks: twoHoursTicks,
      sourceInTicks: 0,
      durationTicks: twoHoursTicks,
      speed: 1,
      reversed: false,
      freezeFrame: false,
      meta: { tileWidth: 160, tileHeight: 90, columns: grid.columns, tileCount: grid.tileCount },
    });
    expect(culled.canvasOffsetLeftPx).toBe(800_000);
    expect(culled.canvasWidthPx).toBe(1400);
    expect(culled.tiles.length).toBeLessThan(35);

    const tallTrack = computeVisibleFilmstripTiles({
      clipWidthPx: 1_728_000,
      clipHeightPx: 172, // 180px track height - 8px padding
      visibleStartPx: 800_000,
      visibleEndPx: 801_400,
      assetDurationTicks: twoHoursTicks,
      sourceInTicks: 0,
      durationTicks: twoHoursTicks,
      speed: 1,
      reversed: false,
      freezeFrame: false,
      meta: { tileWidth: 160, tileHeight: 90, columns: grid.columns, tileCount: grid.tileCount },
    });
    expect(tallTrack.tileDrawWidthPx).toBeGreaterThan(culled.tileDrawWidthPx * 4);
  });

  it('allowlists managed thumbnail cache files while protecting user files and .part temps', async () => {
    expect(isManagedCacheFilename('thumbnails', 'thumbs_a1b2c3d4e5f6.jpg')).toBe(true);
    expect(isManagedCacheFilename('thumbnails', 'thumbs_a1b2c3d4e5f6.webp')).toBe(true);
    expect(isManagedCacheFilename('thumbnails', 'thumbs_a1b2c3d4e5f6.json')).toBe(true);
    expect(isManagedCacheFilename('thumbnails', 'poster_a1b2c3d4e5f6.jpg')).toBe(true);

    expect(isManagedCacheFilename('thumbnails', 'thumbs_a1b2c3d4e5f6.jpg.part')).toBe(false);
    expect(isManagedCacheFilename('thumbnails', 'vacation_photo.jpg')).toBe(false);
    expect(isManagedCacheFilename('thumbnails', 'Thumbs.db')).toBe(false);

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-thumb-purge-'));
    try {
      const info = await updateCacheSettings({ customCacheDir: tmpDir }, null);
      const thumbsDir = path.join(info.activeCacheRoot, 'thumbnails');
      await fs.promises.mkdir(thumbsDir, { recursive: true });

      const managedSprite = path.join(thumbsDir, 'thumbs_0123456789abcdef.jpg');
      const managedMeta = path.join(thumbsDir, 'thumbs_0123456789abcdef.json');
      const userPhoto = path.join(thumbsDir, 'keep_my_reference.jpg');
      await fs.promises.writeFile(managedSprite, 'sprite-bytes');
      await fs.promises.writeFile(managedMeta, '{"version":1}');
      await fs.promises.writeFile(userPhoto, 'precious-user-image');

      const purged = await purgeCache(null);
      expect(purged.freedBytes).toBeGreaterThan(0);
      expect(fs.existsSync(managedSprite)).toBe(false);
      expect(fs.existsSync(managedMeta)).toBe(false);
      expect(fs.existsSync(userPhoto)).toBe(true);
    } finally {
      await updateCacheSettings({ customCacheDir: null }, null);
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('updates thumbnailPath silently without dirtying history and round-trips .yedp.json cleanly', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'ThumbProject' }));
    const asset = makeAsset('v-thumb');
    history.execute({ type: 'importAsset', asset });
    history.markSaved();
    expect(history.isDirty).toBe(false);

    const metaPath = 'C:/proj/.yedp-cache/thumbnails/thumbs_0123456789ab.json';
    history.applySilentMetadata({
      type: 'relinkAsset',
      assetId: asset.id,
      filePath: asset.filePath,
      isOffline: false,
      thumbnailPath: metaPath,
    });
    expect(history.isDirty).toBe(false);
    expect(history.state.assets[0]?.thumbnailPath).toBe(metaPath);

    const json = serializeProject(history.state);
    const loaded = deserializeProject(json);
    expect(loaded.assets[0]?.thumbnailPath).toBe(metaPath);

    // Legacy .yedp.json missing thumbnailPath normalizes to null
    const legacyObj = JSON.parse(json) as { assets: Record<string, unknown>[] };
    delete legacyObj.assets[0]!['thumbnailPath'];
    const migrated = deserializeProject(JSON.stringify(legacyObj));
    expect(migrated.assets[0]?.thumbnailPath).toBeNull();

    // Atomic clearProjectCachePaths clears all cache paths in 1 silent O(1) pass without dirtying
    history.applySilentMetadata({ type: 'clearProjectCachePaths' });
    expect(history.isDirty).toBe(false);
    expect(history.state.assets[0]?.thumbnailPath).toBeNull();
  });

  it('scales Viewer frame uniformly on both X and Y axes when resizing the timeline vertically', () => {
    const tall = computeUniformViewerFrameSize(920, 520, 1920, 1080);
    const short = computeUniformViewerFrameSize(920, 220, 1920, 1080);

    expect(short.height).toBeLessThan(tall.height);
    expect(short.width).toBeLessThan(tall.width);
    expect(Math.abs(tall.width / tall.height - 16 / 9)).toBeLessThan(0.015);
    expect(Math.abs(short.width / short.height - 16 / 9)).toBeLessThan(0.015);

    const portrait = computeUniformViewerFrameSize(400, 320, 1080, 1920);
    expect(Math.abs(portrait.width / portrait.height - 9 / 16)).toBeLessThan(0.015);
  });
});
