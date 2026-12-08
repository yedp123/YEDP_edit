import React, { useEffect, useRef } from 'react';
import {
  CLIP_WARNING_DBFS,
  MIN_DBFS,
  dbfsToNormalized,
  getLiveStereoMeterLevels,
} from './audioGraph';
import styles from './VuMeter.module.css';

export interface VuTransportSource {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getIsPlaying: () => boolean;
  readonly getPlayheadTicks: () => number;
}

interface VuMeterProps {
  readonly transport?: VuTransportSource;
}

const PEAK_HOLD_MS = 650;
const DB_READOUT_HOLD_MS = 900;
const SCALE_MARKS_DB = [0, -6, -12, -24, -36, -48] as const;

/**
 * Permanent wider numeric stereo VU meter beside the timeline.
 * Driven by rAF reading real-time AnalyserNode dBFS levels without React state churn.
 */
export function VuMeter({ transport }: VuMeterProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clipResetRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId: number | null = null;
    let cssW = 56;
    let cssH = 140;
    let levelL = 0;
    let levelR = 0;
    let peakL = 0;
    let peakR = 0;
    let peakHoldUntilL = 0;
    let peakHoldUntilR = 0;
    let heldPeakDb = MIN_DBFS;
    let heldPeakDbUntil = 0;
    let clippedL = false;
    let clippedR = false;

    const syncCanvasSize = (): void => {
      const rect = container.getBoundingClientRect();
      cssW = Math.max(54, Math.round(rect.width - 6));
      cssH = Math.max(116, Math.round(rect.height - 8));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const bw = Math.round(cssW * dpr);
      const bh = Math.round(cssH * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
    };

    const draw = (): void => {
      const now = performance.now();
      const playing = transport?.getIsPlaying() ?? false;
      const meter = getLiveStereoMeterLevels();

      levelL = meter.leftNorm > levelL ? meter.leftNorm : levelL * 0.84;
      levelR = meter.rightNorm > levelR ? meter.rightNorm : levelR * 0.84;

      if (meter.leftNorm >= peakL) {
        peakL = meter.leftNorm;
        peakHoldUntilL = now + PEAK_HOLD_MS;
      } else if (now > peakHoldUntilL) {
        peakL = Math.max(levelL, peakL - 0.015);
      }

      if (meter.rightNorm >= peakR) {
        peakR = meter.rightNorm;
        peakHoldUntilR = now + PEAK_HOLD_MS;
      } else if (now > peakHoldUntilR) {
        peakR = Math.max(levelR, peakR - 0.015);
      }

      const instantPeakDb = Math.max(meter.leftDb, meter.rightDb);
      if (instantPeakDb >= heldPeakDb || now > heldPeakDbUntil) {
        heldPeakDb = instantPeakDb >= heldPeakDb ? instantPeakDb : Math.max(MIN_DBFS, heldPeakDb - 1.5);
        if (instantPeakDb >= heldPeakDb) heldPeakDbUntil = now + DB_READOUT_HOLD_MS;
      }

      if (meter.leftDb >= CLIP_WARNING_DBFS) clippedL = true;
      if (meter.rightDb >= CLIP_WARNING_DBFS) clippedR = true;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Clickable CLIP indicator pill at top
      const isClipped = clippedL || clippedR;
      ctx.fillStyle = isClipped ? '#dc2626' : '#23262d';
      ctx.fillRect(3, 2, cssW - 6, 11);
      ctx.fillStyle = isClipped ? '#ffffff' : '#6b7280';
      ctx.font = '700 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('CLIP', cssW * 0.5, 7.5);

      // Live numeric peak dB readout
      const dbLabel = heldPeakDb <= -59.5 ? '-∞' : `${heldPeakDb.toFixed(1)} dB`;
      ctx.fillStyle = heldPeakDb >= CLIP_WARNING_DBFS ? '#f87171' : '#d1d5db';
      ctx.font = '600 9px monospace';
      ctx.fillText(dbLabel, cssW * 0.5, 21);

      const barTop = 31;
      const barBottom = cssH - 14;
      const trackH = Math.max(40, barBottom - barTop);

      // dBFS scale labels & tick marks
      ctx.font = '500 8px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const db of SCALE_MARKS_DB) {
        const ty = Math.round(barBottom - trackH * dbfsToNormalized(db));
        ctx.fillStyle = '#78808c';
        ctx.fillText(String(db), 18, ty);
        ctx.fillStyle = '#474c56';
        ctx.fillRect(20, ty, 3, 1);
      }

      const barW = 12;
      const leftX = Math.max(25, cssW - 30);
      const rightX = Math.max(40, cssW - 15);

      const drawBar = (x: number, level: number, peak: number): void => {
        ctx.fillStyle = '#22252a';
        ctx.fillRect(x, barTop, barW, trackH);

        const barH = Math.round(trackH * Math.min(1, Math.max(0, level)));
        if (barH > 0) {
          const y = barBottom - barH;
          const grad = ctx.createLinearGradient(0, barBottom, 0, barTop);
          grad.addColorStop(0, '#3f8554');
          grad.addColorStop(0.68, '#c7a23e');
          grad.addColorStop(0.92, '#d94848');
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, barW, barH);
        }

        if (peak > 0.01) {
          const peakY = Math.max(barTop, Math.round(barBottom - trackH * Math.min(1, peak)));
          ctx.fillStyle = peak > 0.96 ? '#f87171' : '#e5e7eb';
          ctx.fillRect(x, peakY, barW, 1.5);
        }
      };

      drawBar(leftX, levelL, peakL);
      drawBar(rightX, levelR, peakR);

      // Bottom L / R channel labels
      ctx.fillStyle = '#8e95a2';
      ctx.font = '600 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('L', leftX + barW * 0.5, cssH - 3);
      ctx.fillText('R', rightX + barW * 0.5, cssH - 3);

      ctx.restore();

      if (
        playing ||
        levelL > 0.005 ||
        levelR > 0.005 ||
        peakL > 0.01 ||
        peakR > 0.01 ||
        heldPeakDb > MIN_DBFS + 0.5
      ) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = null;
      }
    };

    const scheduleDraw = (): void => {
      if (rafId === null) rafId = requestAnimationFrame(draw);
    };

    syncCanvasSize();
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncCanvasSize();
            scheduleDraw();
          })
        : null;
    ro?.observe(container);

    clipResetRef.current = () => {
      clippedL = false;
      clippedR = false;
      heldPeakDb = MIN_DBFS;
      scheduleDraw();
    };

    const unsub = transport ? transport.subscribe(scheduleDraw) : () => {};
    draw();

    return () => {
      unsub();
      ro?.disconnect();
      clipResetRef.current = null;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [transport]);

  return (
    <div
      ref={containerRef}
      className={styles.vumeter}
      title="Stereo Output Level (L / R) — Click to reset CLIP"
      onClick={() => clipResetRef.current?.()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') clipResetRef.current?.();
      }}
    >
      <canvas ref={canvasRef} className={styles.canvas} />
    </div>
  );
}
