import React from 'react';
import { DEFAULT_TRACK_HEIGHT_PX, TimelineTrack } from '../../contracts';
import { ticksToPx } from './timelineGeometry';
import styles from './TimelineOverlays.module.css';

export interface MarqueeRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function computeMarqueeIntersectingClipIds(
  tracks: readonly TimelineTrack[],
  rect: MarqueeRect,
  pxPerSec: number,
  rulerHeightPx = 26,
  seamHeightPx = 6
): string[] {
  const rx1 = rect.left;
  const rx2 = rect.left + rect.width;
  const ry1 = rect.top;
  const ry2 = rect.top + rect.height;

  const selected: string[] = [];
  let yCursor = rulerHeightPx;

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]!;
    const h = track.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const laneTop = yCursor + 4;
    const laneBottom = yCursor + h - 4;

    if (laneBottom >= ry1 && laneTop <= ry2) {
      for (const clip of track.clips) {
        const cx1 = ticksToPx(clip.timelineStartTicks, pxPerSec);
        const cx2 = cx1 + Math.max(8, ticksToPx(clip.durationTicks, pxPerSec));
        if (cx2 >= rx1 && cx1 <= rx2) {
          selected.push(clip.id);
        }
      }
    }

    yCursor += h;
    const nextTrack = tracks[i + 1];
    if (track.kind === 'video' && nextTrack?.kind === 'audio') {
      yCursor += seamHeightPx;
    }
  }
  return selected;
}

export function MarqueeOverlay({ rect }: { readonly rect: MarqueeRect | null }): React.ReactElement | null {
  if (!rect || (rect.width < 3 && rect.height < 3)) return null;
  return (
    <div
      className={styles.marqueeBox}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
    />
  );
}
