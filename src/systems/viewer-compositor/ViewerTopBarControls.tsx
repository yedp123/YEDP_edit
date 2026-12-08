import React, { useEffect, useRef, useState } from 'react';
import styles from './ViewerControls.module.css';
import { ViewerGuideFlags } from './ViewerGuidesOverlay';

interface ViewerTopBarControlsProps {
  readonly viewZoom: number;
  readonly guides: ViewerGuideFlags;
  readonly onSelectZoom: (zoom: number) => void;
  readonly onResetView: () => void;
  readonly onToggleGuide: (key: keyof ViewerGuideFlags) => void;
}

const ZOOM_OPTIONS = [
  { label: 'Fit (100%)', value: 1 },
  { label: '25%', value: 0.25 },
  { label: '50%', value: 0.5 },
  { label: '75%', value: 0.75 },
  { label: '150%', value: 1.5 },
  { label: '200%', value: 2 },
  { label: '400%', value: 4 },
] as const;

export function ViewerTopBarControls({
  viewZoom,
  guides,
  onSelectZoom,
  onResetView,
  onToggleGuide,
}: ViewerTopBarControlsProps): React.ReactElement {
  const [guidesOpen, setGuidesOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!guidesOpen) return;
    const onDown = (e: PointerEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setGuidesOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [guidesOpen]);

  const anyGuideOn =
    guides.ruleOfThirds ||
    guides.centerCrosshair ||
    guides.safeZone90 ||
    guides.vertical9x16;

  return (
    <div className={styles.topRightBar} onPointerDown={(e) => e.stopPropagation()}>
      <select
        className={styles.ctrlSelect}
        value={String(
          ZOOM_OPTIONS.find((o) => Math.abs(o.value - viewZoom) < 0.02)?.value ?? 'custom'
        )}
        onChange={(e) => {
          const val = Number(e.target.value);
          if (Number.isFinite(val)) onSelectZoom(val);
        }}
        title="Viewer Zoom (or scroll mouse wheel)"
      >
        {ZOOM_OPTIONS.map((o) => (
          <option key={o.value} value={String(o.value)}>
            {o.label}
          </option>
        ))}
        {!ZOOM_OPTIONS.some((o) => Math.abs(o.value - viewZoom) < 0.02) && (
          <option value="custom">{Math.round(viewZoom * 100)}%</option>
        )}
      </select>

      {viewZoom !== 1 && (
        <button type="button" className={styles.ctrlBtn} onClick={onResetView} title="Reset Zoom & Pan">
          Fit
        </button>
      )}

      <div ref={wrapRef} className={styles.guidesMenuWrap}>
        <button
          type="button"
          className={`${styles.ctrlBtn} ${anyGuideOn ? styles.ctrlBtnActive : ''}`}
          onClick={() => setGuidesOpen((v) => !v)}
          title="Safe Zones & Composition Guides"
        >
          ⊞ Guides
        </button>
        {guidesOpen && (
          <div className={styles.guidesPopover}>
            <label className={styles.guidesCheck}>
              <input
                type="checkbox"
                checked={guides.ruleOfThirds}
                onChange={() => onToggleGuide('ruleOfThirds')}
              />
              Rule of Thirds
            </label>
            <label className={styles.guidesCheck}>
              <input
                type="checkbox"
                checked={guides.centerCrosshair}
                onChange={() => onToggleGuide('centerCrosshair')}
              />
              Center Crosshair
            </label>
            <label className={styles.guidesCheck}>
              <input
                type="checkbox"
                checked={guides.safeZone90}
                onChange={() => onToggleGuide('safeZone90')}
              />
              90% Safe Zone
            </label>
            <label className={styles.guidesCheck}>
              <input
                type="checkbox"
                checked={guides.vertical9x16}
                onChange={() => onToggleGuide('vertical9x16')}
              />
              9:16 Vertical Crop
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
