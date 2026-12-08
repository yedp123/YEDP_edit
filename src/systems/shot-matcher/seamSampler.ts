import {
  MediaAsset,
  RationalFps,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  computeClipSourceTicks,
  snapTicksToFrame,
  ticksPerFrame,
  ticksToSeconds,
} from '../../contracts';
import { findBestSeamAsync } from './seamFinderClient';
import { SeamCandidate, SeamSampleFrame } from './seamFinderMath';

const SAMPLE_W = 48;
const SAMPLE_H = 27;
const WINDOW_TICKS = Math.round(1.5 * TICKS_PER_SECOND);
const MAX_SAMPLES_PER_SIDE = 16;

function pathToMediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return `media://local/${encodeURI(normalized)}`;
}

async function sampleClipWindow(
  clip: TimelineClip,
  asset: MediaAsset,
  startTicks: Ticks,
  endTicks: Ticks,
  fps: RationalFps,
  proxyEnabled: boolean
): Promise<SeamSampleFrame[]> {
  if (typeof document === 'undefined' || asset.kind !== 'video') return [];
  const srcPath = proxyEnabled && asset.proxyPath ? asset.proxyPath : asset.filePath;
  if (!srcPath || srcPath.startsWith('mock://')) return [];

  const tpf = ticksPerFrame(fps);
  const span = Math.max(tpf, endTicks - startTicks);
  const steps = Math.min(MAX_SAMPLES_PER_SIDE, Math.max(2, Math.floor(span / tpf) + 1));

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = `${pathToMediaUrl(srcPath)}?seam=${Date.now()}`;

  await new Promise<void>((resolve, reject) => {
    const onErr = (): void => reject(new Error('Failed to load video for seam analysis.'));
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.load();
  });

  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  const samples: SeamSampleFrame[] = [];
  const maxSec = Number.isFinite(video.duration) && video.duration > 0.05 ? video.duration - 0.025 : 99999;

  for (let i = 0; i < steps; i++) {
    const frac = steps === 1 ? 0 : i / (steps - 1);
    const tlTicks = snapTicksToFrame(Math.round(startTicks + frac * span), fps);
    const srcTicks = computeClipSourceTicks(clip, Math.min(tlTicks, clip.timelineStartTicks + clip.durationTicks - 1));
    const targetSec = Math.max(0, Math.min(maxSec, ticksToSeconds(srcTicks)));

    if (Math.abs(video.currentTime - targetSec) > 0.005) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 400);
        video.addEventListener(
          'seeked',
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
        video.currentTime = targetSec;
      });
    }

    ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
    const imgData = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
    samples.push({
      timelineTicks: tlTicks,
      frame: { width: SAMPLE_W, height: SAMPLE_H, data: imgData.data },
    });
  }

  video.removeAttribute('src');
  video.load();
  return samples;
}

export async function findSeamlessCutForPair(opts: {
  readonly clipA: TimelineClip;
  readonly assetA: MediaAsset;
  readonly clipB: TimelineClip;
  readonly assetB: MediaAsset;
  readonly fps: RationalFps;
  readonly proxyEnabled: boolean;
}): Promise<SeamCandidate | null> {
  const { clipA, assetA, clipB, assetB, fps, proxyEnabled } = opts;
  const tpf = ticksPerFrame(fps);
  const cutTicks = clipA.timelineStartTicks + clipA.durationTicks;

  const winAStart = Math.max(clipA.timelineStartTicks + tpf, cutTicks - WINDOW_TICKS);
  const winBEnd = Math.min(
    clipB.timelineStartTicks + clipB.durationTicks - tpf,
    clipB.timelineStartTicks + WINDOW_TICKS
  );

  const [samplesA, samplesB] = await Promise.all([
    sampleClipWindow(clipA, assetA, winAStart, cutTicks, fps, proxyEnabled),
    sampleClipWindow(clipB, assetB, clipB.timelineStartTicks, winBEnd, fps, proxyEnabled),
  ]);

  return await findBestSeamAsync(samplesA, samplesB);
}
