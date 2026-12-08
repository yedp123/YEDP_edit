import React, { useEffect, useRef, useState } from 'react';
import { MediaAsset, Ticks } from '../../contracts';
import { subscribeCacheGenerationResume } from '../../shared';
import { dbToLinearGain } from '../audio-engine';
import {
  computeWaveformSliceRange,
  getCachedWaveformPeaks,
  loadWaveformPeaks,
  samplePeakColumn,
} from './waveformPeakCache';

interface WaveformCanvasProps {
  readonly asset: MediaAsset | null;
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly volumeDb: number;
  readonly muted: boolean;
  readonly widthPx: number;
  readonly heightPx?: number;
  readonly projectFilePath: string | null;
}

const DEFAULT_CLIP_HEIGHT_PX = 36;

export function WaveformCanvas({
  asset,
  sourceInTicks,
  durationTicks,
  volumeDb,
  muted,
  widthPx,
  heightPx = DEFAULT_CLIP_HEIGHT_PX,
  projectFilePath,
}: WaveformCanvasProps): React.ReactElement | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(() =>
    asset ? getCachedWaveformPeaks(asset) : null
  );

  useEffect(() => {
    if (!asset) {
      setPeaks(null);
      return;
    }
    const cached = getCachedWaveformPeaks(asset);
    if (cached) {
      setPeaks(cached);
      return;
    }
    setPeaks(null);
    let cancelled = false;
    const triggerLoad = (): void => {
      void loadWaveformPeaks(asset, projectFilePath).then((loaded) => {
        if (!cancelled && loaded) setPeaks(loaded);
      });
    };
    triggerLoad();
    const unsub = subscribeCacheGenerationResume(() => {
      if (!cancelled && !getCachedWaveformPeaks(asset)) {
        triggerLoad();
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [asset, projectFilePath]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !asset || !peaks || peaks.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = Math.max(1, Math.round(widthPx));
    const cssH = Math.max(20, Math.round(heightPx));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const { startIdx, endIdx } = computeWaveformSliceRange(
      peaks.length,
      asset.durationTicks,
      sourceInTicks,
      durationTicks
    );
    const span = Math.max(0.0001, endIdx - startIdx);
    const gain = muted ? 0.2 : Math.min(2.2, dbToLinearGain(volumeDb));
    const midY = cssH * 0.5;
    const maxHalfH = midY - 3;

    ctx.fillStyle = muted ? 'rgba(148, 163, 184, 0.25)' : 'rgba(134, 205, 224, 0.68)';

    const stepPx = cssW > 1800 ? 2 : 1;
    for (let x = 0; x < cssW; x += stepPx) {
      const cStart = startIdx + (x / cssW) * span;
      const cEnd = startIdx + ((x + stepPx) / cssW) * span;
      const rawPeak = samplePeakColumn(peaks, cStart, cEnd);
      const scaled = Math.min(1, rawPeak * gain);
      const halfH = Math.max(1, scaled * maxHalfH);
      ctx.fillRect(x, midY - halfH, stepPx, halfH * 2);
    }

    // Center baseline
    ctx.fillStyle = 'rgba(180, 224, 236, 0.22)';
    ctx.fillRect(0, midY - 0.5, cssW, 1);
    ctx.restore();
  }, [asset, durationTicks, heightPx, muted, peaks, sourceInTicks, volumeDb, widthPx]);

  if (!asset || !peaks) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}
