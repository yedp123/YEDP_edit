import React from 'react';
import styles from './ViewerControls.module.css';

export interface ViewerGuideFlags {
  readonly ruleOfThirds: boolean;
  readonly centerCrosshair: boolean;
  readonly safeZone90: boolean;
  readonly vertical9x16: boolean;
}

export const DEFAULT_VIEWER_GUIDES: ViewerGuideFlags = {
  ruleOfThirds: false,
  centerCrosshair: false,
  safeZone90: false,
  vertical9x16: false,
};

interface ViewerGuidesOverlayProps {
  readonly guides: ViewerGuideFlags;
  readonly seqWidth: number;
  readonly seqHeight: number;
}

export function ViewerGuidesOverlay({
  guides,
  seqWidth,
  seqHeight,
}: ViewerGuidesOverlayProps): React.ReactElement | null {
  const anyOn =
    guides.ruleOfThirds ||
    guides.centerCrosshair ||
    guides.safeZone90 ||
    guides.vertical9x16;
  if (!anyOn) return null;

  const verticalWidthPct =
    seqWidth > 0 && seqHeight > 0
      ? Math.min(100, (((seqHeight * 9) / 16) / seqWidth) * 100)
      : 31.64;

  return (
    <div className={styles.guidesOverlay}>
      {guides.ruleOfThirds && (
        <>
          <div className={styles.guideLineV} style={{ left: '33.333%' }} />
          <div className={styles.guideLineV} style={{ left: '66.666%' }} />
          <div className={styles.guideLineH} style={{ top: '33.333%' }} />
          <div className={styles.guideLineH} style={{ top: '66.666%' }} />
        </>
      )}
      {guides.safeZone90 && <div className={styles.safeBox90} />}
      {guides.centerCrosshair && (
        <div className={styles.crosshair}>
          <div className={styles.crosshairH} />
          <div className={styles.crosshairV} />
        </div>
      )}
      {guides.vertical9x16 && (
        <div
          className={styles.verticalCropBox}
          style={{ width: `${verticalWidthPct}%` }}
        >
          <span className={styles.verticalCropTag}>9:16</span>
        </div>
      )}
    </div>
  );
}
