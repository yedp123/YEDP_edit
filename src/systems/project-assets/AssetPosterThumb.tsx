import React, { useEffect, useRef, useState } from 'react';
import { MediaAsset } from '../../contracts';
import {
  LoadedThumbnailSprite,
  getCachedThumbnailSprite,
  getSpriteTileRect,
  loadThumbnailSprite,
  mapSourceTicksToTileIndex,
  subscribeThumbnailCache,
} from '../../shared';
import styles from './ProjectAssetsPanel.module.css';

interface AssetPosterThumbProps {
  readonly asset: MediaAsset;
  readonly projectFilePath: string | null;
}

const THUMB_CSS_W = 46;
const THUMB_CSS_H = 26;

export function AssetPosterThumb({
  asset,
  projectFilePath,
}: AssetPosterThumbProps): React.ReactElement {
  const [sprite, setSprite] = useState<LoadedThumbnailSprite | null>(() =>
    getCachedThumbnailSprite(asset)
  );
  const [hoverNorm, setHoverNorm] = useState<number | null>(null);
  const scrubCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (asset.kind === 'audio' || asset.isOffline) {
      setSprite(null);
      return;
    }
    const syncHit = (): boolean => {
      const hit = getCachedThumbnailSprite(asset);
      if (hit) {
        setSprite(hit);
        return true;
      }
      return false;
    };
    if (syncHit()) return;

    let cancelled = false;
    void loadThumbnailSprite(asset, projectFilePath).then((loaded) => {
      if (!cancelled) setSprite(loaded);
    });
    const unsub = subscribeThumbnailCache(() => {
      if (!cancelled && !syncHit()) {
        void loadThumbnailSprite(asset, projectFilePath).then((loaded) => {
          if (!cancelled) setSprite(loaded);
        });
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [asset, projectFilePath]);

  useEffect(() => {
    const canvas = scrubCanvasRef.current;
    if (!canvas || !sprite || hoverNorm === null || sprite.meta.tileCount <= 1) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const bw = Math.round(THUMB_CSS_W * dpr);
    const bh = Math.round(THUMB_CSS_H * dpr);
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    const sampleTicks = Math.round(hoverNorm * asset.durationTicks);
    const tileIdx = mapSourceTicksToTileIndex(
      sampleTicks,
      asset.durationTicks,
      sprite.meta.tileCount
    );
    const rect = getSpriteTileRect(tileIdx, sprite.meta);
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, THUMB_CSS_W, THUMB_CSS_H);
    ctx.drawImage(
      sprite.spriteImg,
      rect.sx,
      rect.sy,
      rect.sw,
      rect.sh,
      0,
      0,
      THUMB_CSS_W,
      THUMB_CSS_H
    );
    ctx.restore();
  }, [asset.durationTicks, hoverNorm, sprite]);

  if (asset.isOffline) {
    return (
      <span className={`${styles.posterThumb} ${styles.posterOffline}`} aria-hidden="true">
        ⚠
      </span>
    );
  }

  if (asset.kind === 'audio') {
    return (
      <span className={`${styles.posterThumb} ${styles.posterAudio}`} aria-hidden="true">
        ♪
      </span>
    );
  }

  const canScrub = Boolean(sprite && sprite.meta.tileCount > 1);
  const isScrubbing = canScrub && hoverNorm !== null;

  return (
    <span
      className={styles.posterThumb}
      onPointerMove={
        canScrub
          ? (e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const norm = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
              );
              setHoverNorm(norm);
            }
          : undefined
      }
      onPointerLeave={canScrub ? () => setHoverNorm(null) : undefined}
    >
      {sprite ? (
        <>
          <img
            src={sprite.posterUrl}
            alt=""
            draggable={false}
            className={styles.posterImg}
            style={{ visibility: isScrubbing ? 'hidden' : 'visible' }}
          />
          {isScrubbing && (
            <>
              <canvas ref={scrubCanvasRef} className={styles.posterScrubCanvas} />
              <span
                className={styles.posterScrubBar}
                style={{ width: `${Math.round((hoverNorm ?? 0) * 100)}%` }}
              />
            </>
          )}
        </>
      ) : (
        <span className={styles.fileIco}>{asset.kind === 'image' ? '▣' : '▸'}</span>
      )}
    </span>
  );
}
