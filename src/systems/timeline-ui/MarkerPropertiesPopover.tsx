import React, { useEffect, useRef, useState } from 'react';
import { RationalFps, TimelineMarker, formatTimecode } from '../../contracts';
import styles from './TimelinePopovers.module.css';

const MARKER_COLORS = [
  { name: 'Gold', hex: '#eab308' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Red', hex: '#ef4444' },
  { name: 'Emerald', hex: '#10b981' },
  { name: 'Purple', hex: '#a855f7' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Orange', hex: '#f97316' },
  { name: 'White', hex: '#e2e8f0' },
] as const;

interface MarkerPropertiesPopoverProps {
  readonly marker: TimelineMarker;
  readonly x: number;
  readonly y: number;
  readonly fps: RationalFps;
  readonly onUpdate: (patch: { label?: string; color?: string }) => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

export function MarkerPropertiesPopover({
  marker,
  x,
  y,
  fps,
  onUpdate,
  onDelete,
  onClose,
}: MarkerPropertiesPopoverProps): React.ReactElement {
  const [label, setLabel] = useState(marker.label);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLabel(marker.label);
  }, [marker.id, marker.label]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const commitLabel = (): void => {
    const trimmed = label.trim();
    if (trimmed && trimmed !== marker.label) {
      onUpdate({ label: trimmed });
    }
  };

  const left = Math.min(x, window.innerWidth - 246);
  const top = Math.min(y, window.innerHeight - 170);

  return (
    <div
      ref={popRef}
      className={styles.popover}
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={styles.popoverHeader}>
        <span>Marker Properties</span>
        <span className={styles.popoverTime}>{formatTimecode(marker.positionTicks, fps)}</span>
      </div>
      <input
        type="text"
        className={styles.popoverInput}
        value={label}
        autoFocus
        placeholder="Marker name..."
        onChange={(e) => setLabel(e.target.value)}
        onBlur={commitLabel}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            commitLabel();
            onClose();
          } else if (e.key === 'Escape') {
            onClose();
          }
        }}
      />
      <div className={styles.swatchGrid}>
        {MARKER_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            title={c.name}
            className={`${styles.swatchBtn} ${
              marker.color.toLowerCase() === c.hex ? styles.swatchActive : ''
            }`}
            style={{ background: c.hex }}
            onClick={() => onUpdate({ color: c.hex })}
          />
        ))}
      </div>
      <div className={styles.popoverActions}>
        <button
          type="button"
          className={styles.popoverDangerBtn}
          onClick={() => {
            onDelete();
            onClose();
          }}
        >
          Delete
        </button>
        <button
          type="button"
          className={styles.popoverDoneBtn}
          onClick={() => {
            commitLabel();
            onClose();
          }}
        >
          Done
        </button>
      </div>
    </div>
  );
}
