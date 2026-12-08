import React, { useEffect, useRef } from 'react';
import styles from './ParamSlider.module.css';

export interface ParamSliderKeyframeProps {
  readonly hasKeyframes: boolean;
  readonly isAtKeyframe: boolean;
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly onToggleKeyframe: () => void;
  readonly onPrevKeyframe: () => void;
  readonly onNextKeyframe: () => void;
}

interface ParamSliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly defaultValue: number;
  readonly formatValue?: (value: number) => string;
  readonly keyframe?: ParamSliderKeyframeProps;
  readonly onBeginTransaction: () => void;
  readonly onPreview: (value: number) => void;
  readonly onCommit: () => void;
  readonly onReset: (defaultValue: number) => void;
}

export function ParamSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  formatValue,
  keyframe,
  onBeginTransaction,
  onPreview,
  onCommit,
  onReset,
}: ParamSliderProps): React.ReactElement {
  const inDragRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      if (inDragRef.current) {
        inDragRef.current = false;
        onCommit();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePointerUp = (): void => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (inDragRef.current) {
      inDragRef.current = false;
      onCommit();
    }
  };

  const handlePointerDown = (): void => {
    if (!inDragRef.current) {
      inDragRef.current = true;
      onBeginTransaction();
      const onGlobalEnd = (): void => handlePointerUp();
      window.addEventListener('pointerup', onGlobalEnd);
      window.addEventListener('pointercancel', onGlobalEnd);
      window.addEventListener('blur', onGlobalEnd);
      cleanupRef.current = () => {
        window.removeEventListener('pointerup', onGlobalEnd);
        window.removeEventListener('pointercancel', onGlobalEnd);
        window.removeEventListener('blur', onGlobalEnd);
      };
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const next = Number(e.target.value);
    if (!inDragRef.current) {
      // Keyboard arrow nudge or direct click without prior pointerdown
      onBeginTransaction();
      onPreview(next);
      onCommit();
      return;
    }
    onPreview(next);
  };

  const handleDoubleClick = (): void => {
    handlePointerUp();
    onReset(defaultValue);
  };

  const display = formatValue ? formatValue(value) : String(value);

  return (
    <div className={`${styles.row} ${keyframe ? styles.rowKeyframed : ''}`}>
      <span className={styles.label} title="Double-click to reset" onDoubleClick={handleDoubleClick}>
        {label}
      </span>
      <input
        type="range"
        className={styles.slider}
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onBlur={handlePointerUp}
        onChange={handleChange}
        onDoubleClick={handleDoubleClick}
      />
      <span className={styles.value} title="Double-click to reset" onDoubleClick={handleDoubleClick}>
        {display}
      </span>
      {keyframe && (
        <div className={styles.kfGroup}>
          <button
            type="button"
            className={styles.kfArrow}
            disabled={!keyframe.hasPrev}
            onClick={keyframe.onPrevKeyframe}
            title="Previous Keyframe"
          >
            ‹
          </button>
          <button
            type="button"
            className={`${styles.kfDiamond} ${keyframe.hasKeyframes ? styles.kfHas : ''} ${keyframe.isAtKeyframe ? styles.kfAt : ''}`}
            onClick={keyframe.onToggleKeyframe}
            title={keyframe.isAtKeyframe ? 'Remove Keyframe at Playhead' : 'Add Keyframe at Playhead'}
          >
            {keyframe.isAtKeyframe ? '◆' : '◇'}
          </button>
          <button
            type="button"
            className={styles.kfArrow}
            disabled={!keyframe.hasNext}
            onClick={keyframe.onNextKeyframe}
            title="Next Keyframe"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
