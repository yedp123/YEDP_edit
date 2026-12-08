import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  AssetKind,
  ThumbnailExtractRequest,
  ThumbnailExtractResult,
  ThumbnailSpriteMeta,
  Ticks,
  ticksToSeconds,
} from '../../src/contracts';
import { isRemoteOrUncPath } from '../main/ipcSecurityHelpers';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath, hashFileKey } from './binaryLookup';
import { ProgressSink, withLightJobSlot } from './jobManager';

export const THUMB_TILE_WIDTH = 160;
export const THUMB_TILE_HEIGHT = 90;
const POSTER_WIDTH = 320;
const POSTER_HEIGHT = 180;
export const MAX_SPRITE_TILES = 60;
export const MAX_SPRITE_COLUMNS = 10;

export function computeThumbnailSpriteGrid(
  durationTicks: Ticks,
  kind: AssetKind
): { tileCount: number; columns: number; rows: number; posterTileIndex: number } {
  if (kind !== 'video') {
    return { tileCount: 1, columns: 1, rows: 1, posterTileIndex: 0 };
  }
  const durationSec = Math.max(0.1, ticksToSeconds(Math.max(0, durationTicks)));
  let tileCount: number;
  if (durationSec < 0.6) {
    tileCount = 1;
  } else if (durationSec <= 5) {
    tileCount = Math.max(2, Math.min(10, Math.ceil(durationSec * 2)));
  } else if (durationSec <= 40) {
    tileCount = Math.min(40, Math.max(8, Math.ceil(durationSec)));
  } else {
    tileCount = Math.min(MAX_SPRITE_TILES, Math.max(40, Math.ceil(durationSec / 3)));
  }
  const columns = Math.min(MAX_SPRITE_COLUMNS, tileCount);
  const rows = Math.max(1, Math.ceil(tileCount / columns));
  const posterTileIndex = Math.min(tileCount - 1, Math.floor(tileCount * 0.2));
  return { tileCount, columns, rows, posterTileIndex };
}

function runFfmpegOnce(jobId: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { windowsHide: true });
    processWatchdog.register(jobId, proc);
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (processWatchdog.isCancelled(jobId)) {
        reject(new Error(`Thumbnail job "${jobId}" cancelled.`));
        return;
      }
      if (code === 0) resolve();
      else reject(new Error(`Thumbnail extraction failed (code ${code}): ${stderr.trim()}`));
    });
  });
}

async function fileExistsNonEmpty(filePath: string): Promise<boolean> {
  try {
    const st = await fs.promises.stat(filePath);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

export async function extractThumbnailStrip(
  req: ThumbnailExtractRequest,
  onProgress?: ProgressSink
): Promise<ThumbnailExtractResult> {
  if (isRemoteOrUncPath(req.filePath)) {
    throw new Error('Remote or UNC media paths are disallowed.');
  }
  if (req.kind === 'audio') {
    throw new Error('Audio-only assets do not have video thumbnails.');
  }

  const stat = await fs.promises.stat(req.filePath);
  const key = hashFileKey(req.filePath, stat.size, stat.mtimeMs);
  const thumbsDir = path.join(req.cacheRoot, 'thumbnails');
  await fs.promises.mkdir(thumbsDir, { recursive: true });

  const spriteFileName = `thumbs_${key}.jpg`;
  const posterFileName = `poster_${key}.jpg`;
  const metaFileName = `thumbs_${key}.json`;
  const spritePath = path.join(thumbsDir, spriteFileName);
  const posterPath = path.join(thumbsDir, posterFileName);
  const thumbnailPath = path.join(thumbsDir, metaFileName);

  if (
    (await fileExistsNonEmpty(thumbnailPath)) &&
    (await fileExistsNonEmpty(spritePath)) &&
    (await fileExistsNonEmpty(posterPath))
  ) {
    try {
      const cachedMeta = JSON.parse(
        await fs.promises.readFile(thumbnailPath, 'utf-8')
      ) as ThumbnailSpriteMeta;
      if (cachedMeta && cachedMeta.version === 1 && cachedMeta.tileCount >= 1) {
        return { assetId: req.assetId, thumbnailPath, spritePath, posterPath, meta: cachedMeta };
      }
    } catch {
      // Regenerate corrupt cache
    }
  }

  const suffix = `${process.pid}.${Date.now()}.part`;
  const spritePart = `${spritePath}.${suffix}`;
  const posterPart = `${posterPath}.${suffix}`;
  const metaPart = `${thumbnailPath}.${suffix}`;

  processWatchdog.clearCancelled(req.jobId);
  onProgress?.({
    jobId: req.jobId,
    kind: 'thumbnails',
    stage: 'Extracting thumbnails...',
    percent: 20,
  });

  const tileFilter = `scale=${THUMB_TILE_WIDTH}:${THUMB_TILE_HEIGHT}:force_original_aspect_ratio=decrease,pad=${THUMB_TILE_WIDTH}:${THUMB_TILE_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x14161a,setsar=1`;
  const posterFilter = `scale=${POSTER_WIDTH}:${POSTER_HEIGHT}:force_original_aspect_ratio=decrease,pad=${POSTER_WIDTH}:${POSTER_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=0x14161a,setsar=1`;

  try {
    const finalMeta = await withLightJobSlot(async (): Promise<ThumbnailSpriteMeta> => {
      const durationSec = Math.max(0.1, ticksToSeconds(Math.max(0, req.durationTicks)));
      const grid = computeThumbnailSpriteGrid(req.durationTicks, req.kind);

      const posterSeekSec =
        req.kind === 'video' && durationSec > 0.6 ? Math.min(1.0, durationSec * 0.2) : 0;
      const posterArgs = [
        '-v', 'error',
        ...(posterSeekSec > 0 ? ['-ss', posterSeekSec.toFixed(3)] : []),
        '-i', req.filePath,
        '-an', '-frames:v', '1',
        '-vf', posterFilter,
        '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '4',
        '-y', posterPart,
      ];
      await runFfmpegOnce(req.jobId, posterArgs);
      if (!(await fileExistsNonEmpty(posterPart)) && posterSeekSec > 0) {
        await runFfmpegOnce(req.jobId, [
          '-v', 'error', '-i', req.filePath, '-an', '-frames:v', '1',
          '-vf', posterFilter, '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '4', '-y', posterPart,
        ]);
      }

      let usedGrid = grid;
      if (grid.tileCount <= 1) {
        await runFfmpegOnce(req.jobId, [
          '-v', 'error', '-i', req.filePath, '-an', '-frames:v', '1',
          '-vf', tileFilter, '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5', '-y', spritePart,
        ]);
      } else {
        const fpsVal = ((grid.tileCount + 0.35) / durationSec).toFixed(6);
        const vf = `fps=${fpsVal},${tileFilter},tile=${grid.columns}x${grid.rows}`;
        const fastKeyFlag = durationSec > 120 ? ['-skip_frame', 'nokey'] : [];
        await runFfmpegOnce(req.jobId, [
          ...fastKeyFlag,
          '-v', 'error',
          '-i', req.filePath,
          '-an', '-vf', vf, '-frames:v', '1',
          '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5',
          '-y', spritePart,
        ]);
        if (!(await fileExistsNonEmpty(spritePart))) {
          usedGrid = { tileCount: 1, columns: 1, rows: 1, posterTileIndex: 0 };
          await runFfmpegOnce(req.jobId, [
            '-v', 'error', '-i', req.filePath, '-an', '-frames:v', '1',
            '-vf', tileFilter, '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5', '-y', spritePart,
          ]);
        }
      }

      return {
        version: 1,
        tileWidth: THUMB_TILE_WIDTH,
        tileHeight: THUMB_TILE_HEIGHT,
        columns: usedGrid.columns,
        rows: usedGrid.rows,
        tileCount: usedGrid.tileCount,
        posterTileIndex: usedGrid.posterTileIndex,
        spriteFileName,
        posterFileName,
      };
    });

    await fs.promises.writeFile(metaPart, JSON.stringify(finalMeta), 'utf-8');
    await fs.promises.rename(posterPart, posterPath);
    await fs.promises.rename(spritePart, spritePath);
    await fs.promises.rename(metaPart, thumbnailPath);

    onProgress?.({
      jobId: req.jobId,
      kind: 'thumbnails',
      stage: 'Thumbnails ready',
      percent: 100,
    });

    return { assetId: req.assetId, thumbnailPath, spritePath, posterPath, meta: finalMeta };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    for (const part of [spritePart, posterPart, metaPart]) {
      await fs.promises.rm(part, { force: true }).catch(() => {});
    }
  }
}
