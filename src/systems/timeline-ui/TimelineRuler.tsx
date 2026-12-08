import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RationalFps, TICKS_PER_SECOND, TimelineMarker, formatTimecode } from '../../contracts';
import { useEditorStore } from '../../shared';
import { transportClock } from '../playback-engine';
import { MarkerPropertiesPopover } from './MarkerPropertiesPopover';
import { pxToTicks, ticksToPx } from './timelineGeometry';
import { createEdgeAutoScroller, findTracksScrollContainer } from './timelineAutoScroll';
import overlayStyles from './TimelineOverlays.module.css';
import styles from './TimelinePanel.module.css';

interface TimelineRulerProps {
  readonly widthPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly markers: readonly TimelineMarker[];
  readonly selectedMarkerId: string | null;
  readonly onSelectMarker: (markerId: string | null) => void;
}

export function TimelineRuler({
  widthPx,
  pxPerSec,
  fps,
  markers,
  selectedMarkerId,
  onSelectMarker,
}: TimelineRulerProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const inPointTicks = useEditorStore((s) => s.project.sequence.inPointTicks ?? null);
  const outPointTicks = useEditorStore((s) => s.project.sequence.outPointTicks ?? null);

  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [markerMenu, setMarkerMenu] = useState<{
    readonly markerId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const capRef = useRef<HTMLDivElement | null>(null);
  const frameBadgeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const fpsRate = fps.num / fps.den;
    return transportClock.subscribe((snap) => {
      if (capRef.current) {
        capRef.current.style.transform = `translateX(${ticksToPx(snap.playheadTicks, pxPerSec)}px)`;
      }
      if (frameBadgeRef.current) {
        const frameNum = Math.round((snap.playheadTicks / TICKS_PER_SECOND) * fpsRate);
        frameBadgeRef.current.textContent = `F ${frameNum}`;
      }
    });
  }, [fps, pxPerSec]);

  const stepSec =
    pxPerSec > 90
      ? 1
      : pxPerSec > 45
        ? 2
        : pxPerSec > 18
          ? 5
          : pxPerSec > 8
            ? 15
            : pxPerSec > 3
              ? 30
              : pxPerSec > 1
                ? 60
                : pxPerSec > 0.35
                  ? 180
                  : 600;

  const ticks = useMemo(() => {
    const totalSec = Math.ceil(widthPx / pxPerSec);
    const items: { sec: number; left: number; label: string }[] = [];
    for (let s = 0; s <= totalSec; s += stepSec) {
      items.push({
        sec: s,
        left: s * pxPerSec,
        label: formatTimecode(s * TICKS_PER_SECOND, fps).slice(0, 8),
      });
    }
    return items;
  }, [widthPx, pxPerSec, stepSec, fps]);

  const seekFromPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    transportClock.seek(pxToTicks(x, pxPerSec, fps));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const wasPlaying = transportClock.getIsPlaying();
    if (wasPlaying) {
      transportClock.pause();
    }

    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    seekFromPointer(e);
    let lastClientX = e.clientX;
    const scroller = createEdgeAutoScroller(findTracksScrollContainer(el), () => {
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, lastClientX - rect.left);
      transportClock.seek(pxToTicks(x, pxPerSec, fps));
    });

    const onMove = (moveEvt: PointerEvent): void => {
      lastClientX = moveEvt.clientX;
      scroller.updatePointer(moveEvt.clientX, moveEvt.clientY);
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, moveEvt.clientX - rect.left);
      transportClock.seek(pxToTicks(x, pxPerSec, fps));
    };

    const onUp = (upEvt: PointerEvent): void => {
      scroller.stop();
      if (el.hasPointerCapture(upEvt.pointerId)) {
        el.releasePointerCapture(upEvt.pointerId);
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (wasPlaying) {
        transportClock.play();
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const handleMarkerPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    marker: TimelineMarker
  ): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelectMarker(marker.id);
    transportClock.seek(marker.positionTicks);

    const startX = e.clientX;
    const origTicks = marker.positionTicks;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let didDrag = false;

    const onMove = (moveEvt: PointerEvent): void => {
      const dx = moveEvt.clientX - startX;
      if (!didDrag && Math.abs(dx) < 3) return;
      if (!didDrag) {
        didDrag = true;
        beginTransaction();
      }
      const deltaTicks = Math.round((dx / pxPerSec) * TICKS_PER_SECOND);
      const nextTicks = Math.max(0, origTicks + deltaTicks);
      previewCommand({ type: 'moveMarker', markerId: marker.id, positionTicks: nextTicks });
      transportClock.seek(nextTicks);
    };

    const onUp = (upEvt: PointerEvent): void => {
      if (el.hasPointerCapture(upEvt.pointerId)) {
        el.releasePointerCapture(upEvt.pointerId);
      }
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (didDrag) {
        commitTransaction();
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  };

  const commitRename = (markerId: string): void => {
    if (editingLabel.trim()) {
      dispatch({ type: 'renameMarker', markerId, label: editingLabel });
    }
    setEditingMarkerId(null);
  };

  return (
    <div
      className={styles.ruler}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={handlePointerDown}
      title="Click or drag to scrub"
    >
      {ticks.map((t) => (
        <span key={t.sec} className={styles.rulerTick} style={{ left: t.left }}>
          {t.label}
        </span>
      ))}
      {inPointTicks !== null && outPointTicks !== null && outPointTicks > inPointTicks && (
        <div
          className={styles.inOutBand}
          style={{
            left: ticksToPx(inPointTicks, pxPerSec),
            width: Math.max(2, ticksToPx(outPointTicks - inPointTicks, pxPerSec)),
          }}
          title="In / Out Range (I / O, Alt+X to clear)"
        />
      )}
      {inPointTicks !== null && (
        <div
          className={styles.inMarker}
          style={{ left: ticksToPx(inPointTicks, pxPerSec) }}
          title="In Point (I)"
        />
      )}
      {outPointTicks !== null && (
        <div
          className={styles.outMarker}
          style={{ left: ticksToPx(outPointTicks, pxPerSec) }}
          title="Out Point (O)"
        />
      )}
      {markers.map((m) => {
        const left = ticksToPx(m.positionTicks, pxPerSec);
        const isSel = selectedMarkerId === m.id;
        return (
          <React.Fragment key={m.id}>
            <div
              className={`${styles.markerPin} ${isSel ? styles.markerPinSelected : ''}`}
              style={{ left, background: m.color }}
              title={`${m.label} (${formatTimecode(m.positionTicks, fps)}) — Drag to move • Right-click for color & name`}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => handleMarkerPointerDown(e, m)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setEditingMarkerId(m.id);
                setEditingLabel(m.label);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelectMarker(m.id);
                setMarkerMenu({ markerId: m.id, x: e.clientX, y: e.clientY });
              }}
            />
            {editingMarkerId === m.id && (
              <input
                type="text"
                autoFocus
                className={styles.markerRenameInput}
                style={{ left }}
                value={editingLabel}
                onChange={(e) => setEditingLabel(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={() => commitRename(m.id)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitRename(m.id);
                  else if (e.key === 'Escape') setEditingMarkerId(null);
                }}
              />
            )}
          </React.Fragment>
        );
      })}
      <div ref={capRef} className={overlayStyles.rulerPlayheadCap}>
        <div ref={frameBadgeRef} className={overlayStyles.playheadFrameBadge}>
          F 0
        </div>
        <div className={overlayStyles.rulerPlayheadTriangle} />
      </div>
      {markerMenu &&
        (() => {
          const activeMarker = markers.find((mk) => mk.id === markerMenu.markerId);
          if (!activeMarker) return null;
          return (
            <MarkerPropertiesPopover
              marker={activeMarker}
              x={markerMenu.x}
              y={markerMenu.y}
              fps={fps}
              onUpdate={(patch) =>
                dispatch({ type: 'updateMarker', markerId: activeMarker.id, ...patch })
              }
              onDelete={() => {
                dispatch({ type: 'removeMarker', markerId: activeMarker.id });
                if (selectedMarkerId === activeMarker.id) onSelectMarker(null);
              }}
              onClose={() => setMarkerMenu(null)}
            />
          );
        })()}
    </div>
  );
}
