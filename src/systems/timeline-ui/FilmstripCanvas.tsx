import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MediaAsset, Ticks } from '../../contracts';
import {
  LoadedThumbnailSprite,
  computeVisibleFilmstripTiles,
  getCachedThumbnailSprite,
  loadThumbnailSprite,
  subscribeThumbnailCache,
} from '../../shared';

interface FilmstripCanvasProps {
  readonly asset: MediaAsset | null;
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly speed: number;
  readonly reversed: boolean;
  readonly freezeFrame: boolean;
  readonly clipWidthPx: number;
  readonly clipHeightPx: number;
  readonly visibleStartPx: number;
  readonly visibleEndPx: number;
  readonly projectFilePath: string | null;
}

const MAX_BACKING_WIDTH_PX = 8192;

export function FilmstripCanvas({
  asset,
  sourceInTicks,
  durationTicks,
  speed,
  reversed,
  freezeFrame,
  clipWidthPx,
  clipHeightPx,
  visibleStartPx,
  visibleEndPx,
  projectFilePath,
}: FilmstripCanvasProps): React.ReactElement | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isInViewport = visibleEndPx > visibleStartPx + 0.5;
  const [sprite, setSprite] = useState<LoadedThumbnailSprite | null>(() =>
    asset ? getCachedThumbnailSprite(asset) : null
  );

  useEffect(() => {
    if (!asset || asset.kind === 'audio' || asset.isOffline || !isInViewport) {
      if (!asset || asset.isOffline) setSprite(null);
      return;
    }
    const syncFromCache = (): boolean => {
      const hit = getCachedThumbnailSprite(asset);
      if (hit) {
        setSprite(hit);
        return true;
      }
      return false;
    };
    if (syncFromCache()) return;

    let cancelled = false;
    void loadThumbnailSprite(asset, projectFilePath).then((loaded) => {
      if (!cancelled) setSprite(loaded);
    });
    const unsub = subscribeThumbnailCache(() => {
      if (!cancelled && !syncFromCache()) {
        void loadThumbnailSprite(asset, projectFilePath).then((loaded) => {
          if (!cancelled) setSprite(loaded);
        });
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [asset, isInViewport, projectFilePath]);

  const layout = useMemo(() => {
    if (!asset || !sprite || !isInViewport) return null;
    return computeVisibleFilmstripTiles({
      clipWidthPx,
      clipHeightPx,
      visibleStartPx,
      visibleEndPx,
      assetDurationTicks: asset.durationTicks,
      sourceInTicks,
      durationTicks,
      speed,
      reversed,
      freezeFrame,
      meta: sprite.meta,
    });
  }, [
    asset,
    clipHeightPx,
    clipWidthPx,
    durationTicks,
    freezeFrame,
    isInViewport,
    reversed,
    sourceInTicks,
    speed,
    sprite,
    visibleEndPx,
    visibleStartPx,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sprite || !layout || layout.canvasWidthPx <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = Math.max(1, Math.round(layout.canvasWidthPx));
    const cssH = Math.max(16, Math.round(clipHeightPx));
    const rawDpr = Math.min(2, window.devicePixelRatio || 1);
    const dpr = cssW * rawDpr > MAX_BACKING_WIDTH_PX ? MAX_BACKING_WIDTH_PX / cssW : rawDpr;
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.globalAlpha = 0.82;

    for (const tile of layout.tiles) {
      const srcFracW =
        layout.tileDrawWidthPx > 0
          ? Math.min(1, tile.destW / layout.tileDrawWidthPx)
          : 1;
      const drawSw = Math.max(1, Math.round(tile.sw * srcFracW));
      ctx.drawImage(
        sprite.spriteImg,
        tile.sx,
        tile.sy,
        drawSw,
        tile.sh,
        tile.destX,
        0,
        tile.destW,
        cssH
      );
      if (tile.destX > 0.5) {
        ctx.fillStyle = 'rgba(10, 12, 16, 0.45)';
        ctx.fillRect(Math.round(tile.destX), 0, 1, cssH);
      }
    }

    ctx.globalAlpha = 1;
    const grad = ctx.createLinearGradient(0, 0, 0, cssH);
    grad.addColorStop(0, 'rgba(14, 16, 20, 0.62)');
    grad.addColorStop(0.42, 'rgba(14, 16, 20, 0.14)');
    grad.addColorStop(1, 'rgba(14, 16, 20, 0.48)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.restore();
  }, [clipHeightPx, layout, sprite]);

  if (!sprite || !layout || layout.canvasWidthPx <= 0) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: layout.canvasOffsetLeftPx,
        width: layout.canvasWidthPx,
        height: '100%',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    />
  );
}
