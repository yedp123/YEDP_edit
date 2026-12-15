import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_TRACK_HEIGHT_PX, TimelineTrack } from '../../contracts';
import { transportClock } from '../playback-engine';
import { ticksToPx } from './timelineGeometry';
import styles from './TimelineOverlays.module.css';

interface TimelineMinimapProps {
  readonly tracks: readonly TimelineTrack[];
  readonly totalWidthPx: number;
  readonly pxPerSec: number;
  readonly tracksScrollRef: React.RefObject<HTMLDivElement | null>;
}

export function TimelineMinimap({
  tracks,
  totalWidthPx,
  pxPerSec,
  tracksScrollRef,
}: TimelineMinimapProps): React.ReactElement {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<{ leftFrac: number; widthFrac: number }>({
    leftFrac: 0,
    widthFrac: 1,
  });

  useEffect(() => {
    const syncPlayhead = (playheadTicks: number): void => {
      if (!playheadRef.current) return;
      const totalSafe = Math.max(1, totalWidthPx);
      const pct = Math.max(0, Math.min(100, (ticksToPx(playheadTicks, pxPerSec) / totalSafe) * 100));
      playheadRef.current.style.left = `${pct}%`;
    };
    syncPlayhead(transportClock.getPlayheadTicks());
    return transportClock.subscribe((snap) => {
      syncPlayhead(snap.playheadTicks);
    });
  }, [pxPerSec, totalWidthPx]);

  useEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const sync = (): void => {
      const total = Math.max(1, totalWidthPx);
      const widthFrac = Math.min(1, el.clientWidth / total);
      const leftFrac = Math.max(0, Math.min(1 - widthFrac, el.scrollLeft / total));
      setViewport({ leftFrac, widthFrac });
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      ro.disconnect();
    };
  }, [totalWidthPx, pxPerSec, tracksScrollRef]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || !trackRef.current || !tracksScrollRef.current) return;
    e.preventDefault();
    const bar = trackRef.current;
    const scroller = tracksScrollRef.current;
    bar.setPointerCapture(e.pointerId);

    const scrollToClientX = (clientX: number): void => {
      const rect = bar.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const targetCenterPx = frac * totalWidthPx;
      scroller.scrollLeft = Math.max(0, targetCenterPx - scroller.clientWidth * 0.5);
    };

    scrollToClientX(e.clientX);
    const onMove = (mv: PointerEvent): void => scrollToClientX(mv.clientX);
    const onUp = (up: PointerEvent): void => {
      if (bar.hasPointerCapture(up.pointerId)) bar.releasePointerCapture(up.pointerId);
      bar.removeEventListener('pointermove', onMove);
      bar.removeEventListener('pointerup', onUp);
      bar.removeEventListener('pointercancel', onUp);
    };
    bar.addEventListener('pointermove', onMove);
    bar.addEventListener('pointerup', onUp);
    bar.addEventListener('pointercancel', onUp);
  };

  const totalSafe = Math.max(1, totalWidthPx);

  return (
    <div className={styles.minimapRow}>
      <div className={styles.minimapSpacerLeft} />
      <div
        ref={trackRef}
        className={styles.minimapTrack}
        onPointerDown={handlePointerDown}
        title="Timeline Minimap — Click or drag to jump across timeline"
      >
        {tracks.map((track) =>
          track.clips.map((clip) => {
            const leftPct = (ticksToPx(clip.timelineStartTicks, pxPerSec) / totalSafe) * 100;
            const widthPct = Math.max(0.3, (ticksToPx(clip.durationTicks, pxPerSec) / totalSafe) * 100);
            return (
              <div
                key={clip.id}
                className={`${styles.minimapClip} ${
                  track.kind === 'audio' ? styles.minimapClipAudio : ''
                }`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              />
            );
          })
        )}
        <div ref={playheadRef} className={styles.minimapPlayhead} />
        <div
          className={styles.minimapViewport}
          style={{
            left: `${viewport.leftFrac * 100}%`,
            width: `${Math.max(2, viewport.widthFrac * 100)}%`,
          }}
        />
      </div>
      <div className={styles.minimapSpacerRight} data-default-h={DEFAULT_TRACK_HEIGHT_PX} />
    </div>
  );
}
