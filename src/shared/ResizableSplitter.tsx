import React, { useRef } from 'react';
import styles from './ResizableSplitter.module.css';

interface ResizableSplitterProps {
  readonly orientation: 'vertical' | 'horizontal';
  readonly onDelta: (deltaPx: number) => void;
  readonly ariaLabel?: string;
}

/**
 * Drag handle between panels:
 * - orientation="vertical" resizes horizontally (left/right panels)
 * - orientation="horizontal" resizes vertically (viewer/timeline)
 */
export function ResizableSplitter({
  orientation,
  onDelta,
  ariaLabel = 'Resize panel',
}: ResizableSplitterProps): React.ReactElement {
  const lastPosRef = useRef<number>(0);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    lastPosRef.current = orientation === 'vertical' ? e.clientX : e.clientY;

    const onMove = (moveEvt: PointerEvent): void => {
      const current = orientation === 'vertical' ? moveEvt.clientX : moveEvt.clientY;
      const delta = current - lastPosRef.current;
      if (delta !== 0) {
        lastPosRef.current = current;
        onDelta(delta);
      }
    };

    const onUp = (upEvt: PointerEvent): void => {
      if (target.hasPointerCapture(upEvt.pointerId)) {
        target.releasePointerCapture(upEvt.pointerId);
      }
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      role="separator"
      aria-label={ariaLabel}
      aria-orientation={orientation}
      className={orientation === 'vertical' ? styles.vertical : styles.horizontal}
      onPointerDown={handlePointerDown}
    />
  );
}
