import React, { useEffect, useRef } from 'react';
import { MediaAsset, RationalFps, formatTimecode } from '../../contracts';
import { useEditorStore } from '../../shared';
import { sourceTransportClock } from '../playback-engine';
import styles from './SourceScrubberBar.module.css';

interface SourceScrubberBarProps {
  readonly asset: MediaAsset;
  readonly fallbackFps: RationalFps;
}

export function SourceScrubberBar({
  asset,
  fallbackFps,
}: SourceScrubberBarProps): React.ReactElement {
  const marks = useEditorStore((s) => s.sourceMarksByAsset[asset.id]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const needleRef = useRef<HTMLDivElement | null>(null);

  const fps = asset.fps ?? fallbackFps;
  const dur = Math.max(1, asset.durationTicks);
  const inTicks = Math.max(0, Math.min(dur, marks?.inTicks ?? 0));
  const outTicks =
    marks?.outTicks !== null && marks?.outTicks !== undefined && marks.outTicks > inTicks
      ? Math.min(dur, marks.outTicks)
      : dur;

  useEffect(() => {
    return sourceTransportClock.subscribe((snap) => {
      if (!needleRef.current) return;
      const pct = Math.max(0, Math.min(100, (snap.playheadTicks / dur) * 100));
      needleRef.current.style.left = `${pct}%`;
    });
  }, [dur]);

  const seekAtClientX = (clientX: number): void => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
    sourceTransportClock.seek(Math.round(ratio * dur), true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    seekAtClientX(e.clientX);

    const onMove = (me: PointerEvent): void => seekAtClientX(me.clientX);
    const onUp = (ue: PointerEvent): void => {
      if (target.hasPointerCapture(ue.pointerId)) target.releasePointerCapture(ue.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const inPct = (inTicks / dur) * 100;
  const widthPct = Math.max(0.5, ((outTicks - inTicks) / dur) * 100);

  return (
    <div className={styles.bar} onPointerDown={(e) => e.stopPropagation()}>
      <span className={styles.label}>Source</span>
      <div
        ref={trackRef}
        className={styles.track}
        onPointerDown={handlePointerDown}
        title="Scrub Source Monitor (I = In, O = Out, Alt+X = Clear)"
      >
        <div
          className={styles.range}
          style={{ left: `${inPct}%`, width: `${widthPct}%` }}
        />
        <div ref={needleRef} className={styles.needle} />
      </div>
      <span className={styles.meta}>
        {formatTimecode(inTicks, fps)} → {formatTimecode(outTicks, fps)} (
        {formatTimecode(Math.max(0, outTicks - inTicks), fps)})
      </span>
    </div>
  );
}
