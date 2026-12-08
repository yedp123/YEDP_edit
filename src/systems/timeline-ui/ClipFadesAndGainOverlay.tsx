import React, { useState } from 'react';
import {
  RationalFps,
  TICKS_PER_SECOND,
  TimelineClip,
  TrackKind,
  snapTicksToFrame,
} from '../../contracts';
import { TimelineTool, getBridgePlayheadTicks, useEditorStore } from '../../shared';
import { computeSnappedClipKeyframeOffset, evaluateClipParamsAtTicks } from '../core';
import styles from './ClipFadesAndGain.module.css';
import { ticksToPx } from './timelineGeometry';

interface ClipFadesAndGainOverlayProps {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly trackLocked: boolean;
  readonly activeTool: TimelineTool;
  readonly widthPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
}

const MIN_DB = -36;
const MAX_DB = 12;

function dbToTopPct(volumeDb: number): number {
  const clamped = Math.max(MIN_DB, Math.min(MAX_DB, volumeDb));
  return ((MAX_DB - clamped) / (MAX_DB - MIN_DB)) * 84 + 8;
}

export function ClipFadesAndGainOverlay({
  clip,
  trackKind,
  trackLocked,
  activeTool,
  widthPx,
  pxPerSec,
  fps,
}: ClipFadesAndGainOverlayProps): React.ReactElement {
  const linkEnabled = useEditorStore((s) => s.linkEnabled);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const [draggingDb, setDraggingDb] = useState<number | null>(null);

  const fadeInPx = Math.min(widthPx * 0.9, ticksToPx(clip.fadeInTicks ?? 0, pxPerSec));
  const fadeOutPx = Math.min(widthPx * 0.9, ticksToPx(clip.fadeOutTicks ?? 0, pxPerSec));
  // Keep fade handles >= 7px inset from outer edges so 0..6px left/right Trim handles never collide!
  const inHandleLeft = Math.max(7, Math.min(Math.max(7, widthPx - 14), fadeInPx));
  const outHandleRight = Math.max(7, Math.min(Math.max(7, widthPx - 14), fadeOutPx));
  const isBlade = activeTool === 'blade';
  const interactive = !trackLocked && !isBlade;

  const startFadeDrag = (e: React.PointerEvent<HTMLDivElement>, edge: 'in' | 'out'): void => {
    if (!interactive || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const origTicks = edge === 'in' ? (clip.fadeInTicks ?? 0) : (clip.fadeOutTicks ?? 0);
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    beginTransaction();

    const onMove = (mv: PointerEvent): void => {
      const dx = mv.clientX - startX;
      const signedDx = edge === 'in' ? dx : -dx;
      const deltaTicks = Math.round((signedDx / pxPerSec) * TICKS_PER_SECOND);
      const nextTicks = snapTicksToFrame(
        Math.max(0, Math.min(clip.durationTicks, origTicks + deltaTicks)),
        fps
      );
      previewCommand({
        type: 'setClipFades',
        clipId: clip.id,
        ...(edge === 'in' ? { fadeInTicks: nextTicks } : { fadeOutTicks: nextTicks }),
        updateLinked: linkEnabled && !mv.altKey,
      });
    };

    const onUp = (up: PointerEvent): void => {
      if (target.hasPointerCapture(up.pointerId)) target.releasePointerCapture(up.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      commitTransaction();
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const hasVolKf = (clip.keyframes?.['audio.volumeDb']?.length ?? 0) > 0;
  const displayedDb =
    draggingDb !== null
      ? draggingDb
      : hasVolKf
        ? evaluateClipParamsAtTicks(clip, getBridgePlayheadTicks()).audio.volumeDb
        : clip.params.audio.volumeDb;

  const startGainDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!interactive || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const origDb = displayedDb;
    const parentH = Math.max(20, e.currentTarget.parentElement?.clientHeight ?? 36);
    const curOffset = computeSnappedClipKeyframeOffset(clip, getBridgePlayheadTicks(), fps);
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    beginTransaction();
    setDraggingDb(origDb);

    const onMove = (mv: PointerEvent): void => {
      const dy = mv.clientY - startY;
      const deltaDb = -(dy / (parentH * 0.84)) * (MAX_DB - MIN_DB);
      const nextDb = Math.round(Math.max(MIN_DB, Math.min(MAX_DB, origDb + deltaDb)) * 2) / 2;
      setDraggingDb(nextDb);
      if (hasVolKf) {
        previewCommand({
          type: 'upsertKeyframe',
          clipId: clip.id,
          property: 'audio.volumeDb',
          sourceOffsetTicks: curOffset,
          value: nextDb,
        });
      } else {
        previewCommand({
          type: 'updateClipParams',
          clipId: clip.id,
          params: { audio: { volumeDb: nextDb } },
        });
      }
    };

    const onUp = (up: PointerEvent): void => {
      if (target.hasPointerCapture(up.pointerId)) target.releasePointerCapture(up.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      setDraggingDb(null);
      commitTransaction();
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const inPct = widthPx > 0 ? Math.min(100, (fadeInPx / widthPx) * 100) : 0;
  const outPct = widthPx > 0 ? Math.min(100, (fadeOutPx / widthPx) * 100) : 0;

  return (
    <div className={styles.overlayRoot}>
      {(fadeInPx > 1 || fadeOutPx > 1) && (
        <svg className={styles.fadeSvg} viewBox="0 0 100 100" preserveAspectRatio="none">
          {fadeInPx > 1 && (
            <polygon points={`0,0 ${inPct},0 0,100`} fill="rgba(15, 23, 42, 0.45)" />
          )}
          {fadeOutPx > 1 && (
            <polygon points={`${100 - outPct},0 100,0 100,100`} fill="rgba(15, 23, 42, 0.45)" />
          )}
        </svg>
      )}
      {interactive && widthPx >= 26 && (
        <>
          <div
            className={`${styles.fadeHandle} ${fadeInPx > 0 ? styles.fadeHandleActive : ''}`}
            style={{ left: inHandleLeft }}
            title="Drag to set Fade In"
            onPointerDown={(e) => startFadeDrag(e, 'in')}
          />
          <div
            className={`${styles.fadeHandle} ${fadeOutPx > 0 ? styles.fadeHandleActive : ''}`}
            style={{ right: outHandleRight }}
            title="Drag to set Fade Out"
            onPointerDown={(e) => startFadeDrag(e, 'out')}
          />
        </>
      )}
      {trackKind === 'audio' && (
        <div
          className={styles.gainLineHit}
          style={{
            top: `${dbToTopPct(displayedDb)}%`,
            pointerEvents: interactive ? 'auto' : 'none',
          }}
          title={`Volume: ${displayedDb.toFixed(1)} dB — Drag up/down`}
          onPointerDown={startGainDrag}
        >
          <div className={styles.gainLineBar} />
          {draggingDb !== null && (
            <span className={styles.gainBadge}>
              {draggingDb > 0 ? '+' : ''}
              {draggingDb.toFixed(1)} dB
            </span>
          )}
        </div>
      )}
    </div>
  );
}
