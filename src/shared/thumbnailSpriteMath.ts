import { ThumbnailSpriteMeta, Ticks } from '../contracts';

export interface FilmstripSampleParams {
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly speed: number;
  readonly reversed: boolean;
  readonly freezeFrame: boolean;
  readonly timelineFraction: number;
}

export interface SpriteTileRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export interface VisibleFilmstripTile extends SpriteTileRect {
  readonly colIndex: number;
  readonly tileIndex: number;
  readonly destX: number;
  readonly destW: number;
}

export interface VisibleFilmstripLayout {
  readonly canvasOffsetLeftPx: number;
  readonly canvasWidthPx: number;
  readonly tileDrawWidthPx: number;
  readonly tiles: readonly VisibleFilmstripTile[];
}

export function computeFilmstripSampleSourceTicks(params: FilmstripSampleParams): Ticks {
  const safeIn = Math.max(0, params.sourceInTicks);
  if (params.freezeFrame) {
    return safeIn;
  }
  const safeSpeed =
    typeof params.speed === 'number' && Number.isFinite(params.speed) && params.speed > 0
      ? Math.max(0.05, Math.min(32, params.speed))
      : 1;
  const frac = Math.max(0, Math.min(1, params.timelineFraction));
  const safeDur = Math.max(0, params.durationTicks);
  const elapsedTimelineTicks = Math.round(frac * safeDur);
  const sourceOffsetTicks = Math.round(elapsedTimelineTicks * safeSpeed);

  if (params.reversed) {
    const totalSourceSpan = Math.round(safeDur * safeSpeed);
    return Math.max(0, safeIn + totalSourceSpan - sourceOffsetTicks);
  }
  return Math.max(0, safeIn + sourceOffsetTicks);
}

export function mapSourceTicksToTileIndex(
  sourceTicks: Ticks,
  assetDurationTicks: Ticks,
  tileCount: number
): number {
  const safeCount = Math.max(1, Math.floor(tileCount));
  if (safeCount <= 1 || assetDurationTicks <= 0) return 0;
  const clampedTicks = Math.max(0, Math.min(assetDurationTicks, sourceTicks));
  if (clampedTicks >= assetDurationTicks) return safeCount - 1;
  const norm = clampedTicks / assetDurationTicks;
  return Math.max(0, Math.min(safeCount - 1, Math.floor(norm * safeCount)));
}

export function getSpriteTileRect(
  tileIndex: number,
  meta: Pick<ThumbnailSpriteMeta, 'tileWidth' | 'tileHeight' | 'columns' | 'tileCount'>
): SpriteTileRect {
  const safeCount = Math.max(1, meta.tileCount);
  const safeCols = Math.max(1, meta.columns);
  const idx = Math.max(0, Math.min(safeCount - 1, Math.floor(tileIndex)));
  const col = idx % safeCols;
  const row = Math.floor(idx / safeCols);
  return {
    sx: col * meta.tileWidth,
    sy: row * meta.tileHeight,
    sw: meta.tileWidth,
    sh: meta.tileHeight,
  };
}

export function computeVisibleFilmstripTiles(opts: {
  readonly clipWidthPx: number;
  readonly clipHeightPx: number;
  readonly visibleStartPx: number;
  readonly visibleEndPx: number;
  readonly assetDurationTicks: Ticks;
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly speed: number;
  readonly reversed: boolean;
  readonly freezeFrame: boolean;
  readonly meta: Pick<ThumbnailSpriteMeta, 'tileWidth' | 'tileHeight' | 'columns' | 'tileCount'>;
}): VisibleFilmstripLayout {
  const clipW = Math.max(0, opts.clipWidthPx);
  const visStart = Math.max(0, Math.min(clipW, Math.floor(opts.visibleStartPx)));
  const visEnd = Math.max(visStart, Math.min(clipW, Math.ceil(opts.visibleEndPx)));
  const canvasWidthPx = visEnd - visStart;
  if (canvasWidthPx < 1 || opts.meta.tileCount <= 0) {
    return { canvasOffsetLeftPx: 0, canvasWidthPx: 0, tileDrawWidthPx: 0, tiles: [] };
  }

  const aspect =
    opts.meta.tileHeight > 0 ? opts.meta.tileWidth / opts.meta.tileHeight : 16 / 9;
  const tileDrawWidthPx = Math.max(28, Math.round(Math.max(20, opts.clipHeightPx) * aspect));
  const firstCol = Math.floor(visStart / tileDrawWidthPx);
  const lastCol = Math.max(firstCol, Math.ceil(visEnd / tileDrawWidthPx) - 1);

  const tiles: VisibleFilmstripTile[] = [];
  for (let col = firstCol; col <= lastCol; col++) {
    const absLeft = col * tileDrawWidthPx;
    const absRight = Math.min(clipW, absLeft + tileDrawWidthPx);
    const destW = absRight - absLeft;
    if (destW <= 0) continue;

    const sampleCenterPx = absLeft + destW * 0.5;
    const timelineFraction =
      clipW <= tileDrawWidthPx ? 0 : Math.max(0, Math.min(1, sampleCenterPx / clipW));
    const srcTicks = computeFilmstripSampleSourceTicks({
      sourceInTicks: opts.sourceInTicks,
      durationTicks: opts.durationTicks,
      speed: opts.speed,
      reversed: opts.reversed,
      freezeFrame: opts.freezeFrame,
      timelineFraction,
    });
    const tileIndex = mapSourceTicksToTileIndex(
      srcTicks,
      opts.assetDurationTicks,
      opts.meta.tileCount
    );
    const rect = getSpriteTileRect(tileIndex, opts.meta);
    tiles.push({
      colIndex: col,
      tileIndex,
      destX: absLeft - visStart,
      destW,
      ...rect,
    });
  }

  return {
    canvasOffsetLeftPx: visStart,
    canvasWidthPx,
    tileDrawWidthPx,
    tiles,
  };
}
