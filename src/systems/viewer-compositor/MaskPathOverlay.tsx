import React, { useEffect, useRef, useState } from 'react';
import { ClipMaskLayer, MaskPoint, TimelineClip, ticksPerFrame } from '../../contracts';
import { subscribeBridgePlayheadTicks, useEditorStore } from '../../shared';
import {
  computeSnappedClipKeyframeOffset,
  evaluateClipParamsAtTicks,
  getEffectiveClipMasks,
  patchMaskInStack,
} from '../core';
import { transportClock } from '../playback-engine';
import { getFittedMediaSize, mediaUvToViewer, viewerToMediaUv } from './maskPathCoords';
import { isPointInPolygon, simplifyMaskPath } from './maskRasterizer';
import styles from './MaskPathOverlay.module.css';

interface MaskPathOverlayProps {
  readonly clip: TimelineClip;
  readonly seqWidth: number;
  readonly seqHeight: number;
  readonly mediaWidth?: number;
  readonly mediaHeight?: number;
}

export function MaskPathOverlay({
  clip,
  seqWidth,
  seqHeight,
  mediaWidth,
  mediaHeight,
}: MaskPathOverlayProps): React.ReactElement | null {
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const selectedMaskId = useEditorStore((s) => s.selectedMaskId);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [hoverViewPt, setHoverViewPt] = useState<MaskPoint | null>(null);
  const [liveLasso, setLiveLasso] = useState<readonly MaskPoint[] | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const [playheadTicks, setPlayheadTicks] = useState(() => transportClock.getPlayheadTicks());
  useEffect(() => {
    const tpf = ticksPerFrame(fps);
    let lastFrame = Math.round(transportClock.getPlayheadTicks() / tpf);
    return subscribeBridgePlayheadTicks((next) => {
      const f = Math.round(next / tpf);
      if (f !== lastFrame) {
        lastFrame = f;
        setPlayheadTicks(next);
      }
    });
  }, [fps]);

  const evalParams = evaluateClipParamsAtTicks(clip, playheadTicks);
  const { transform } = evalParams;
  const evalMasks = getEffectiveClipMasks(evalParams);
  const activeMask = evalMasks.find((m) => m.id === selectedMaskId) ?? evalMasks[0] ?? null;

  const points = activeMask?.points ?? [];
  const isClosed = activeMask ? activeMask.closed !== false && points.length >= 3 : false;
  const [fitW, fitH] = getFittedMediaSize(
    seqWidth,
    seqHeight,
    mediaWidth,
    mediaHeight,
    transform.spatialConform ?? 'none'
  );

  const applyMaskUpdate = (patch: Partial<ClipMaskLayer>, isPreview: boolean): void => {
    if (!activeMask) return;
    const merged: ClipMaskLayer = { ...activeMask, ...patch };
    const hasPathKfs = Boolean(activeMask.pathKeyframes && activeMask.pathKeyframes.length > 0);
    if (hasPathKfs && patch.points !== undefined && merged.closed !== false && merged.points.length >= 3) {
      const curOffset = computeSnappedClipKeyframeOffset(clip, transportClock.getPlayheadTicks(), fps);
      const kfCmd = {
        type: 'upsertMaskPathKeyframe' as const,
        clipId: clip.id,
        maskId: activeMask.id,
        keyframe: {
          sourceOffsetTicks: curOffset,
          centerX: merged.centerX,
          centerY: merged.centerY,
          width: merged.width,
          height: merged.height,
          points: merged.points,
          easing: 'linear' as const,
        },
      };
      if (isPreview) previewCommand(kfCmd);
      else dispatch(kfCmd);
      return;
    }
    const cmd = {
      type: 'setClipMasks' as const,
      clipId: clip.id,
      masks: patchMaskInStack(clip.params, activeMask.id, patch),
    };
    if (isPreview) previewCommand(cmd);
    else dispatch(cmd);
  };

  useEffect(() => {
    if (!activeMask || activeMask.shape !== 'polygon' || isClosed) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && points.length >= 3) {
        e.preventDefault();
        applyMaskUpdate({ closed: true }, false);
      } else if (e.key === 'Backspace' && points.length > 0) {
        e.preventDefault();
        applyMaskUpdate({ points: points.slice(0, -1), closed: false }, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMask?.id, activeMask?.shape, isClosed, points, clip.id]);

  if (!activeMask) return null;

  const toViewNorm = (clientX: number, clientY: number, rect: DOMRect): MaskPoint => ({
    x: (clientX - rect.left) / Math.max(1, rect.width),
    y: (clientY - rect.top) / Math.max(1, rect.height),
  });

  const handleVertexDown = (e: React.PointerEvent, idx: number): void => {
    e.stopPropagation();
    e.preventDefault();
    if (e.altKey) {
      const next = points.filter((_, i) => i !== idx);
      applyMaskUpdate(
        next.length >= 3 ? { points: next, closed: isClosed } : { points: [], closed: false },
        false
      );
      return;
    }
    if (activeMask.shape === 'polygon' && !isClosed && idx === 0 && points.length >= 3) {
      applyMaskUpdate({ closed: true }, false);
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    beginTransaction();
    const onMove = (mv: PointerEvent): void => {
      const vp = toViewNorm(mv.clientX, mv.clientY, rect);
      const mp = viewerToMediaUv(vp.x, vp.y, transform, seqWidth, seqHeight, fitW, fitH);
      applyMaskUpdate({ points: points.map((p, i) => (i === idx ? mp : p)) }, true);
    };
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      dragCleanupRef.current = null;
      commitTransaction();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    dragCleanupRef.current = onUp;
  };

  const handleSurfaceDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.stopPropagation();
    e.preventDefault();
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const startView = toViewNorm(e.clientX, e.clientY, rect);
    const startMedia = viewerToMediaUv(startView.x, startView.y, transform, seqWidth, seqHeight, fitW, fitH);

    if (activeMask.shape === 'lasso') {
      const viewPts: MaskPoint[] = [startView];
      const mediaPts: MaskPoint[] = [startMedia];
      setLiveLasso(viewPts);
      const onMove = (mv: PointerEvent): void => {
        const vp = toViewNorm(mv.clientX, mv.clientY, rect);
        if (Math.hypot(vp.x - viewPts[viewPts.length - 1]!.x, vp.y - viewPts[viewPts.length - 1]!.y) > 0.004) {
          viewPts.push(vp);
          mediaPts.push(viewerToMediaUv(vp.x, vp.y, transform, seqWidth, seqHeight, fitW, fitH));
          setLiveLasso([...viewPts]);
        }
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        window.removeEventListener('blur', onUp);
        dragCleanupRef.current = null;
        setLiveLasso(null);
        if (mediaPts.length >= 3) {
          applyMaskUpdate(
            { shape: 'lasso', points: simplifyMaskPath(mediaPts, 0.004), closed: true },
            false
          );
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      window.addEventListener('blur', onUp);
      dragCleanupRef.current = onUp;
      return;
    }

    if (!isClosed) {
      applyMaskUpdate({ shape: 'polygon', points: [...points, startMedia], closed: false }, false);
      return;
    }

    if (isPointInPolygon(startMedia.x, startMedia.y, points)) {
      const origPts = points.slice();
      beginTransaction();
      const onMove = (mv: PointerEvent): void => {
        const vp = toViewNorm(mv.clientX, mv.clientY, rect);
        const curM = viewerToMediaUv(vp.x, vp.y, transform, seqWidth, seqHeight, fitW, fitH);
        const dx = curM.x - startMedia.x;
        const dy = curM.y - startMedia.y;
        const shifted = origPts.map((p) => ({
          x: Number((p.x + dx).toFixed(4)),
          y: Number((p.y + dy).toFixed(4)),
        }));
        applyMaskUpdate({ points: shifted }, true);
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        window.removeEventListener('blur', onUp);
        dragCleanupRef.current = null;
        commitTransaction();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      window.addEventListener('blur', onUp);
      dragCleanupRef.current = onUp;
    }
  };

  const viewVertices = points.map((p) => mediaUvToViewer(p, transform, seqWidth, seqHeight, fitW, fitH));
  const polyAttr = viewVertices.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' ');
  const lassoAttr = liveLasso?.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' ') ?? '';
  const hint =
    activeMask.shape === 'lasso'
      ? isClosed
        ? `${activeMask.name} (Lasso) • Drag vertices (Alt+Click remove) or drag outside to redraw`
        : `${activeMask.name} (Lasso) • Drag freehand around subject`
      : isClosed
        ? `${activeMask.name} (Polygon) • Drag vertices • Alt+Click to remove`
        : points.length < 3
          ? `${activeMask.name} (Pen) • Click to place vertices (${points.length} placed)`
          : `${activeMask.name} (Pen) • Click start point or press Enter to close`;

  return (
    <div
      ref={rootRef}
      className={styles.overlay}
      onPointerMove={(e) => {
        if (activeMask.shape === 'polygon' && !isClosed && rootRef.current) {
          setHoverViewPt(toViewNorm(e.clientX, e.clientY, rootRef.current.getBoundingClientRect()));
        }
      }}
      onPointerLeave={() => setHoverViewPt(null)}
    >
      <div
        style={{ position: 'absolute', inset: '-250%', pointerEvents: 'auto' }}
        onPointerDown={handleSurfaceDown}
      />
      <svg
        className={styles.svg}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        style={{ overflow: 'visible', position: 'relative', zIndex: 1 }}
      >
        {liveLasso && liveLasso.length >= 2 && <polygon points={lassoAttr} className={styles.lassoLive} />}
        {!liveLasso && viewVertices.length >= 2 && isClosed && <polygon points={polyAttr} className={styles.polyFill} />}
        {!liveLasso && viewVertices.length >= 2 && !isClosed && <polyline points={polyAttr} className={styles.polyOpen} />}
        {!liveLasso && !isClosed && viewVertices.length >= 1 && hoverViewPt && (
          <line
            x1={viewVertices[viewVertices.length - 1]!.x * 1000}
            y1={viewVertices[viewVertices.length - 1]!.y * 1000}
            x2={hoverViewPt.x * 1000}
            y2={hoverViewPt.y * 1000}
            className={styles.rubberLine}
          />
        )}
        {!liveLasso &&
          viewVertices.map((vp, idx) => (
            <circle
              key={idx}
              cx={vp.x * 1000}
              cy={vp.y * 1000}
              r={!isClosed && idx === 0 && viewVertices.length >= 3 ? 8 : 5.5}
              className={!isClosed && idx === 0 && viewVertices.length >= 3 ? styles.vertexStart : styles.vertex}
              onPointerDown={(e) => handleVertexDown(e, idx)}
            />
          ))}
      </svg>
      <div className={styles.hintBadge}>{hint}</div>
    </div>
  );
}
