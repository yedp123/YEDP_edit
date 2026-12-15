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
  readonly visibleStartPx?: number;
  readonly visibleEndPx?: number;
  readonly projectFilePath: string | null;
}

const DEFAULT_CLIP_HEIGHT_PX = 36;
const MAX_BACKING_WIDTH_PX = 8192;

export function WaveformCanvas({
  asset,
  sourceInTicks,
  durationTicks,
  volumeDb,
  muted,
  widthPx,
  heightPx = DEFAULT_CLIP_HEIGHT_PX,
  visibleStartPx = 0,
  visibleEndPx = widthPx,
  projectFilePath,
}: WaveformCanvasProps): React.ReactElement | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(() =>
    asset ? getCachedWaveformPeaks(asset) : null
  );

  const sliceStartPx = Math.max(0, Math.floor(visibleStartPx));
  const sliceEndPx = Math.min(Math.max(1, Math.ceil(widthPx)), Math.ceil(visibleEndPx));
  const sliceWidthPx = Math.max(0, sliceEndPx - sliceStartPx);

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
    if (!canvas || !asset || !peaks || peaks.length === 0 || sliceWidthPx <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const totalW = Math.max(1, widthPx);
    const cssW = Math.max(1, Math.round(sliceWidthPx));
    const cssH = Math.max(20, Math.round(heightPx));
    const rawDpr = Math.min(2, window.devicePixelRatio || 1);
    const dpr = cssW * rawDpr > MAX_BACKING_WIDTH_PX ? MAX_BACKING_WIDTH_PX / cssW : rawDpr;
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
      const globalX = sliceStartPx + x;
      const cStart = startIdx + (globalX / totalW) * span;
      const cEnd = startIdx + ((globalX + stepPx) / totalW) * span;
      const rawPeak = samplePeakColumn(peaks, cStart, cEnd);
      const scaled = Math.min(1, rawPeak * gain);
      const halfH = Math.max(1, scaled * maxHalfH);
      ctx.fillRect(x, midY - halfH, stepPx, halfH * 2);
    }

    ctx.fillStyle = 'rgba(180, 224, 236, 0.22)';
    ctx.fillRect(0, midY - 0.5, cssW, 1);
    ctx.restore();
  }, [
    asset,
    durationTicks,
    heightPx,
    muted,
    peaks,
    sliceStartPx,
    sliceWidthPx,
    sourceInTicks,
    volumeDb,
    widthPx,
  ]);

  if (!asset || !peaks || sliceWidthPx <= 0) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: sliceStartPx,
        width: sliceWidthPx,
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}
