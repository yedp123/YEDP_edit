import React, { useEffect, useRef, useState } from 'react';
import { AnimatablePropertyKey, ClipMaskLayer, TimelineClip, ticksPerFrame } from '../../contracts';
import { subscribeBridgePlayheadTicks, useEditorStore } from '../../shared';
import {
  computeSnappedClipKeyframeOffset,
  evaluateClipParamsAtTicks,
  getEffectiveClipMasks,
  patchMaskInStack,
} from '../core';
import { transportClock } from '../playback-engine';
import styles from './CompositionGizmoOverlay.module.css';
import { rotateDeltaToLocal } from './gizmoMathHelpers';
import { computeSpatialBaseSize } from './spatialConform';

interface CompositionGizmoOverlayProps {
  readonly clip: TimelineClip;
  readonly seqWidth: number;
  readonly seqHeight: number;
  readonly mediaWidth?: number;
  readonly mediaHeight?: number;
}

export function CompositionGizmoOverlay({
  clip,
  seqWidth,
  seqHeight,
  mediaWidth,
  mediaHeight,
}: CompositionGizmoOverlayProps): React.ReactElement {
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const selectedMaskId = useEditorStore((s) => s.selectedMaskId);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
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

  const hasKf = (prop: AnimatablePropertyKey): boolean =>
    (clip.keyframes?.[prop]?.length ?? 0) > 0;
  const [baseW, baseH] = computeSpatialBaseSize(
    seqWidth,
    seqHeight,
    mediaWidth,
    mediaHeight,
    transform.spatialConform ?? 'none'
  );

  const startDrag = (
    e: React.PointerEvent,
    onMoveDelta: (dxSeq: number, dySeq: number, moveEvt: PointerEvent, rect: DOMRect) => void
  ): void => {
    e.stopPropagation();
    e.preventDefault();
    const root = overlayRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    activeCleanupRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    beginTransaction();

    const onMove = (moveEvt: PointerEvent): void => {
      const dxSeq = ((moveEvt.clientX - startX) / rect.width) * seqWidth;
      const dySeq = ((moveEvt.clientY - startY) / rect.height) * seqHeight;
      onMoveDelta(dxSeq, dySeq, moveEvt, rect);
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      activeCleanupRef.current = null;
      commitTransaction();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
    activeCleanupRef.current = onUp;
  };

  const upsertOrStatic = (prop: AnimatablePropertyKey, curOffset: number, val: number, staticKey: keyof typeof transform): void => {
    if (hasKf(prop)) {
      previewCommand({ type: 'upsertKeyframe', clipId: clip.id, property: prop, sourceOffsetTicks: curOffset, value: val });
    } else {
      previewCommand({ type: 'updateClipParams', clipId: clip.id, params: { transform: { [staticKey]: val } } });
    }
  };

  const handleMoveBody = (e: React.PointerEvent<HTMLDivElement>): void => {
    const origX = transform.positionX;
    const origY = transform.positionY;
    const curOffset = computeSnappedClipKeyframeOffset(clip, transportClock.getPlayheadTicks(), fps);
    startDrag(e, (dx, dy, moveEvt) => {
      let effDx = dx;
      let effDy = dy;
      if (moveEvt.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) effDy = 0;
        else effDx = 0;
      }
      const nx = Math.round(origX + effDx);
      const ny = Math.round(origY + effDy);
      if (hasKf('transform.positionX') || hasKf('transform.positionY')) {
        upsertOrStatic('transform.positionX', curOffset, nx, 'positionX');
        upsertOrStatic('transform.positionY', curOffset, ny, 'positionY');
      } else {
        previewCommand({ type: 'updateClipParams', clipId: clip.id, params: { transform: { positionX: nx, positionY: ny } } });
      }
    });
  };

  const handleScaleCorner = (e: React.PointerEvent<HTMLDivElement>, signX: number, signY: number): void => {
    const origScaleX = transform.scaleX;
    const origScaleY = transform.scaleY;
    const origRot = transform.rotationDeg;
    const curOffset = computeSnappedClipKeyframeOffset(clip, transportClock.getPlayheadTicks(), fps);
    startDrag(e, (dx, dy, moveEvt) => {
      const { localDx, localDy } = rotateDeltaToLocal(dx, dy, origRot);
      const dPctX = ((localDx * signX * 2) / Math.max(1, baseW)) * 100;
      const dPctY = ((localDy * signY * 2) / Math.max(1, baseH)) * 100;
      const isUniform = moveEvt.shiftKey || transform.uniformScale;
      let nextScaleX: number;
      let nextScaleY: number;
      if (isUniform) {
        const uniDelta = (dPctX + dPctY) * 0.5;
        nextScaleX = Math.max(10, Math.min(300, Math.round(origScaleX + uniDelta)));
        const ratio = origScaleY / Math.max(1, origScaleX);
        nextScaleY = Math.max(10, Math.min(300, Math.round(nextScaleX * ratio)));
      } else {
        nextScaleX = Math.max(10, Math.min(300, Math.round(origScaleX + dPctX)));
        nextScaleY = Math.max(10, Math.min(300, Math.round(origScaleY + dPctY)));
      }
      if (hasKf('transform.scaleX') || hasKf('transform.scaleY')) {
        upsertOrStatic('transform.scaleX', curOffset, nextScaleX, 'scaleX');
        upsertOrStatic('transform.scaleY', curOffset, nextScaleY, 'scaleY');
      } else {
        previewCommand({ type: 'updateClipParams', clipId: clip.id, params: { transform: { scaleX: nextScaleX, scaleY: nextScaleY } } });
      }
    });
  };

  const handleRotate = (e: React.PointerEvent<HTMLDivElement>): void => {
    const curOffset = computeSnappedClipKeyframeOffset(clip, transportClock.getPlayheadTicks(), fps);
    startDrag(e, (_dx, _dy, moveEvt, rect) => {
      const cx = rect.left + (0.5 + transform.positionX / seqWidth) * rect.width;
      const cy = rect.top + (0.5 + transform.positionY / seqHeight) * rect.height;
      const rawAngle = (Math.atan2(moveEvt.clientX - cx, -(moveEvt.clientY - cy)) * 180) / Math.PI;
      const angle = moveEvt.shiftKey ? Math.round(rawAngle / 15) * 15 : Math.round(rawAngle);
      upsertOrStatic('transform.rotationDeg', curOffset, angle, 'rotationDeg');
    });
  };

  const previewActiveMaskPatch = (patch: Partial<ClipMaskLayer>): void => {
    if (!activeMask) return;
    const updatedLayer: ClipMaskLayer = { ...activeMask, ...patch };
    if (activeMask.pathKeyframes && activeMask.pathKeyframes.length > 0) {
      const curOffset = computeSnappedClipKeyframeOffset(clip, transportClock.getPlayheadTicks(), fps);
      previewCommand({
        type: 'upsertMaskPathKeyframe',
        clipId: clip.id,
        maskId: activeMask.id,
        keyframe: {
          sourceOffsetTicks: curOffset,
          centerX: updatedLayer.centerX,
          centerY: updatedLayer.centerY,
          width: updatedLayer.width,
          height: updatedLayer.height,
          points: updatedLayer.points,
          easing: 'linear',
        },
      });
    } else {
      previewCommand({ type: 'setClipMasks', clipId: clip.id, masks: patchMaskInStack(clip.params, activeMask.id, patch) });
    }
  };

  const effMediaW = Math.max(1, (baseW * transform.scaleX) / 100);
  const effMediaH = Math.max(1, (baseH * transform.scaleY) / 100);

  const handleMaskMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!activeMask) return;
    const origCx = activeMask.centerX;
    const origCy = activeMask.centerY;
    const origRot = transform.rotationDeg;
    startDrag(e, (dx, dy) => {
      const { localDx, localDy } = rotateDeltaToLocal(dx, dy, origRot);
      const nextX = Math.max(-2, Math.min(3, origCx + localDx / effMediaW));
      const nextY = Math.max(-2, Math.min(3, origCy - localDy / effMediaH));
      previewActiveMaskPatch({ centerX: Number(nextX.toFixed(3)), centerY: Number(nextY.toFixed(3)) });
    });
  };

  const handleMaskResize = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!activeMask) return;
    const origW = activeMask.width;
    const origH = activeMask.height;
    const origRot = transform.rotationDeg;
    startDrag(e, (dx, dy) => {
      const { localDx, localDy } = rotateDeltaToLocal(dx, dy, origRot);
      const nextW = Math.max(0.03, Math.min(3, origW + (localDx * 2) / effMediaW));
      const nextH = Math.max(0.03, Math.min(3, origH + (localDy * 2) / effMediaH));
      previewActiveMaskPatch({ width: Number(nextW.toFixed(3)), height: Number(nextH.toFixed(3)) });
    });
  };

  const wPct = (baseW / Math.max(1, seqWidth)) * transform.scaleX;
  const hPct = (baseH / Math.max(1, seqHeight)) * transform.scaleY;
  const leftPct = 50 + (transform.positionX / seqWidth) * 100 - wPct / 2;
  const topPct = 50 + (transform.positionY / seqHeight) * 100 - hPct / 2;

  return (
    <div ref={overlayRef} className={styles.overlay} onPointerDown={handleMoveBody}>
      <div
        className={styles.bbox}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${wPct}%`,
          height: `${hPct}%`,
          transform: `rotate(${transform.rotationDeg}deg)`,
        }}
      >
        <div className={styles.rotStem} />
        <div className={styles.rotKnob} onPointerDown={handleRotate} title="Drag to Rotate" />
        <div className={`${styles.handle} ${styles.handleTL}`} style={{ left: '0%', top: '0%' }} onPointerDown={(e) => handleScaleCorner(e, -1, -1)} />
        <div className={`${styles.handle} ${styles.handleTR}`} style={{ left: '100%', top: '0%' }} onPointerDown={(e) => handleScaleCorner(e, 1, -1)} />
        <div className={`${styles.handle} ${styles.handleBL}`} style={{ left: '0%', top: '100%' }} onPointerDown={(e) => handleScaleCorner(e, -1, 1)} />
        <div className={`${styles.handle} ${styles.handleBR}`} style={{ left: '100%', top: '100%' }} onPointerDown={(e) => handleScaleCorner(e, 1, 1)} />

        {activeMask && activeMask.enabled && (activeMask.shape === 'rectangle' || activeMask.shape === 'ellipse') && (
          <div
            className={`${styles.maskOutline} ${activeMask.shape === 'ellipse' ? styles.maskEllipse : ''}`}
            style={{
              left: `${(activeMask.centerX - activeMask.width / 2) * 100}%`,
              top: `${(1 - activeMask.centerY - activeMask.height / 2) * 100}%`,
              width: `${activeMask.width * 100}%`,
              height: `${activeMask.height * 100}%`,
            }}
            onPointerDown={handleMaskMove}
            title={`Drag to move ${activeMask.name}`}
          >
            <div className={styles.maskHandle} onPointerDown={handleMaskResize} title={`Resize ${activeMask.name}`} />
          </div>
        )}
      </div>
    </div>
  );
}
