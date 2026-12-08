import {
  MediaAsset,
  TimelineClip,
  computeClipSourceTicks,
  pathToMediaUrl,
  ticksToSeconds,
} from '../../contracts';
import { NormalizedRect, RawFrameBuffer, RoiMode, SampleWindowMode } from './types';

const SAMPLE_W = 256;
const SAMPLE_H = 144;

export function getRoiForMode(mode: RoiMode): NormalizedRect | null {
  if (mode === 'subject') return { x: 0.25, y: 0.15, w: 0.5, h: 0.7 };
  if (mode === 'background') return { x: 0.0, y: 0.0, w: 0.25, h: 1.0 };
  return null;
}

export interface SampleFramesOptions {
  readonly windowMode: SampleWindowMode;
  readonly isReference: boolean;
  readonly clip?: TimelineClip | null;
  readonly proxyEnabled: boolean;
}

function resolveAssetMediaUrl(asset: MediaAsset, proxyEnabled: boolean): string | null {
  if (asset.isOffline) return null;
  const chosen = proxyEnabled && asset.proxyPath ? asset.proxyPath : asset.filePath;
  if (!chosen || chosen.startsWith('mock://')) return null;
  return pathToMediaUrl(chosen);
}

function computeSampleTimesSec(asset: MediaAsset, opts: SampleFramesOptions): number[] {
  const clip = opts.clip ?? null;
  if (clip?.params.freezeFrame) {
    return [ticksToSeconds(computeClipSourceTicks(clip, clip.timelineStartTicks))];
  }
  const speed = clip && clip.params.speed > 0 ? clip.params.speed : 1;
  const startSec = clip ? ticksToSeconds(clip.sourceInTicks) : 0;
  const durSec = clip
    ? ticksToSeconds(Math.round(clip.durationTicks * speed))
    : ticksToSeconds(asset.durationTicks);
  const safeDur = Math.max(0.1, durSec);
  const endSec = startSec + safeDur;
  const reversed = Boolean(clip?.params.reversed);
  const wantNearEnd = reversed ? !opts.isReference : opts.isReference;

  if (opts.windowMode === 'last-frame') {
    const t = wantNearEnd ? Math.max(startSec, endSec - 0.04) : Math.min(endSec, startSec + 0.04);
    return [t];
  }

  const count = 5;
  let winStart = startSec + 0.04;
  let winEnd = Math.max(winStart, endSec - 0.04);
  if (opts.windowMode === 'last-3s') {
    const winSpan = 3.0 * speed;
    if (wantNearEnd) {
      winStart = Math.max(startSec, endSec - winSpan);
    } else {
      winEnd = Math.min(winEnd, startSec + winSpan);
    }
  }

  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const frac = count > 1 ? i / (count - 1) : 0;
    times.push(winStart + (winEnd - winStart) * frac);
  }
  return times;
}

function createMockFrameBuffer(assetId: string, isReference: boolean): RawFrameBuffer {
  const data = new Uint8ClampedArray(SAMPLE_W * SAMPLE_H * 4);
  let hash = 0;
  for (let i = 0; i < assetId.length; i++) hash = (hash * 31 + assetId.charCodeAt(i)) | 0;
  const shift = ((Math.abs(hash) % 40) - 20) + (isReference ? 0 : -15);

  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE_W; x++) {
      const idx = (y * SAMPLE_W + x) * 4;
      const fx = x / SAMPLE_W;
      const fy = y / SAMPLE_H;
      data[idx] = Math.max(0, Math.min(255, Math.round(70 + fx * 110 + shift)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(78 + (1 - fy) * 85)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(92 + fy * 70 - shift)));
      data[idx + 3] = 255;
    }
  }
  return { width: SAMPLE_W, height: SAMPLE_H, data };
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - timeSec) < 0.01 && video.readyState >= 2) {
      resolve();
      return;
    }
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 700);
    video.addEventListener('seeked', done, { once: true });
    video.currentTime = Math.max(0, timeSec);
  });
}

function loadVideoMetadata(video: HTMLVideoElement, url: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      video.removeEventListener('loadeddata', onLoad);
      video.removeEventListener('error', onErr);
      clearTimeout(timer);
      resolve(ok);
    };
    const onLoad = (): void => finish(true);
    const onErr = (): void => finish(false);
    const timer = setTimeout(() => finish(false), 3000);
    video.addEventListener('loadeddata', onLoad, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.src = url;
    video.load();
  });
}

export async function sampleClipFrames(
  asset: MediaAsset,
  opts: SampleFramesOptions
): Promise<RawFrameBuffer[]> {
  if (asset.isOffline) {
    throw new Error(`Media "${asset.name}" is offline and cannot be sampled.`);
  }
  if (!asset.filePath || asset.filePath.startsWith('mock://') || typeof document === 'undefined') {
    return [createMockFrameBuffer(asset.id, opts.isReference)];
  }
  const url = resolveAssetMediaUrl(asset, opts.proxyEnabled);
  if (!url) {
    throw new Error(`Media "${asset.name}" is unavailable for frame sampling.`);
  }

  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [createMockFrameBuffer(asset.id, opts.isReference)];

  if (asset.kind === 'image') {
    const img = new Image();
    const ok = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });
    if (!ok) throw new Error(`Failed to decode image "${asset.name}".`);
    ctx.drawImage(img, 0, 0, SAMPLE_W, SAMPLE_H);
    const imgData = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
    return [{ width: SAMPLE_W, height: SAMPLE_H, data: imgData.data }];
  }

  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const buffers: RawFrameBuffer[] = [];

  try {
    const loaded = await loadVideoMetadata(video, `${url}?sampler=${Date.now()}`);
    if (!loaded) throw new Error(`Failed to decode video "${asset.name}" for matching.`);

    const times = computeSampleTimesSec(asset, opts);
    const maxDur = Math.max(0.05, (video.duration || 10) - 0.02);
    for (const t of times) {
      await seekVideoTo(video, Math.min(maxDur, Math.max(0, t)));
      ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
      const imgData = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
      buffers.push({ width: SAMPLE_W, height: SAMPLE_H, data: imgData.data });
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  if (buffers.length === 0) {
    throw new Error(`No frames could be sampled from "${asset.name}".`);
  }
  return buffers;
}

export async function captureReferencePreviewCanvas(
  asset: MediaAsset,
  clip: TimelineClip | null,
  proxyEnabled: boolean
): Promise<HTMLCanvasElement | null> {
  const frames = await sampleClipFrames(asset, {
    windowMode: 'last-frame',
    isReference: true,
    clip,
    proxyEnabled,
  });
  const frame = frames[0];
  if (!frame) return null;

  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.createImageData(frame.width, frame.height);
  imgData.data.set(frame.data);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}
