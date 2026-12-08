import React, { useRef } from 'react';
import { useEditorStore } from '../../shared';
import styles from './ViewerComparisonBar.module.css';

export function WipeOverlay(): React.ReactElement | null {
  const comparisonMode = useEditorStore((s) => s.comparisonMode);
  const wipePosition = useEditorStore((s) => s.wipePosition);
  const setWipePosition = useEditorStore((s) => s.setWipePosition);
  const rootRef = useRef<HTMLDivElement | null>(null);

  if (comparisonMode === 'off') return null;

  const isBeforeAfter = comparisonMode === 'before-after';
  const leftLabel = isBeforeAfter ? 'Before (Ungraded)' : 'Reference';
  const rightLabel = isBeforeAfter ? 'After (Graded)' : 'Graded Target';

  const startDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);

    const updateFromClientX = (clientX: number): void => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      setWipePosition((clientX - rect.left) / rect.width);
    };

    const onMove = (ev: PointerEvent): void => updateFromClientX(ev.clientX);
    const onUp = (ev: PointerEvent): void => {
      if (target.hasPointerCapture(ev.pointerId)) target.releasePointerCapture(ev.pointerId);
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <div ref={rootRef} className={styles.overlayRoot}>
      <span className={styles.labelLeft}>{leftLabel}</span>
      <span className={styles.labelRight}>{rightLabel}</span>
      {comparisonMode === 'side-by-side' ? (
        <div className={styles.centerDivider} />
      ) : (
        <div
          className={styles.wipeLine}
          style={{ left: `${wipePosition * 100}%` }}
          onPointerDown={startDrag}
          title="Drag to compare"
        >
          <div className={styles.wipeHandle}>⋮</div>
        </div>
      )}
    </div>
  );
}
