import {
  MediaAsset,
  ProjectState,
  TimelineClip,
  computeClipSourceTicks,
  ticksToSeconds,
} from '../../contracts';
import {
  AutoReframeClipUpdate,
  computeClipKeyframeTimeTicks,
  findAssetById,
} from '../core';
import { solveClipReframeAsync } from './autoReframeClient';
import { computeTitleReframeFontSize } from './autoReframeMath';
import type { AutoReframeWorkerFrameInput } from './autoReframeWorker';
import type { RawFrameBuffer } from './types';

const SAMPLE_W = 64;
const SAMPLE_H = 36;
const MAX_SAMPLES_PER_CLIP = 16;

function pathToMediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return `media://local/${encodeURI(normalized)}`;
}

async function seekAndReadFrames(
  filePath: string,
  targetSecs: readonly number[]
): Promise<RawFrameBuffer[]> {
  if (typeof document === 'undefined' || !filePath || filePath.startsWith('mock://')) {
    return [];
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = `${pathToMediaUrl(filePath)}?reframe=${Date.now()}`;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Video load timeout')), 4000);
      video.addEventListener(
        'loadeddata',
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      video.addEventListener(
        'error',
        () => {
          window.clearTimeout(timer);
          reject(new Error('Failed to load video for auto-reframe'));
        },
        { once: true }
      );
      video.load();
    });

    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];

    const maxSec =
      Number.isFinite(video.duration) && video.duration > 0.05 ? video.duration - 0.025 : 99999;
    const out: RawFrameBuffer[] = [];

    for (const sec of targetSecs) {
      const clamped = Math.max(0, Math.min(maxSec, sec));
      if (Math.abs(video.currentTime - clamped) > 0.005) {
        await new Promise<void>((resolve) => {
          const t = window.setTimeout(resolve, 400);
          video.addEventListener(
            'seeked',
            () => {
              window.clearTimeout(t);
              resolve();
            },
            { once: true }
          );
          video.currentTime = clamped;
        });
      }
      ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
      const img = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H);
      out.push({ width: SAMPLE_W, height: SAMPLE_H, data: img.data });
    }
    return out;
  } catch {
    return [];
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

async function analyzeClipForReframe(
  clip: TimelineClip,
  asset: MediaAsset,
  newSeqW: number,
  newSeqH: number,
  proxyEnabled: boolean
): Promise<AutoReframeClipUpdate | null> {
  const durSec = Math.max(0.1, ticksToSeconds(clip.durationTicks));
  const count = Math.min(MAX_SAMPLES_PER_CLIP, Math.max(2, Math.ceil(durSec)));
  const offsets: number[] = [];
  const srcSecs: number[] = [];
  const matteSecs: number[] = [];
  const baseMatteIn = clip.params.mask.aiMatteSourceInTicks ?? clip.sourceInTicks;

  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0 : i / (count - 1);
    const tlTicks = clip.timelineStartTicks + Math.round(frac * Math.max(0, clip.durationTicks - 1));
    const srcTicks = computeClipSourceTicks(clip, tlTicks);
    offsets.push(computeClipKeyframeTimeTicks(clip, tlTicks));
    srcSecs.push(ticksToSeconds(srcTicks));
    matteSecs.push(ticksToSeconds(Math.max(0, srcTicks - baseMatteIn)));
  }

  const mediaPath = proxyEnabled && asset.proxyPath ? asset.proxyPath : asset.filePath;
  const frames = await seekAndReadFrames(mediaPath, srcSecs);
  if (frames.length === 0) return null;

  const matteFrames =
    clip.params.mask.aiMattePath && clip.params.mask.aiMatteEnabled
      ? await seekAndReadFrames(clip.params.mask.aiMattePath, matteSecs)
      : [];

  const samples: AutoReframeWorkerFrameInput[] = frames.map((frame, idx) => ({
    sourceOffsetTicks: offsets[idx] ?? 0,
    frame,
    matteFrame: matteFrames[idx] ?? null,
  }));

  const { posXKeyframes, posYKeyframes } = await solveClipReframeAsync({
    samples,
    seqW: newSeqW,
    seqH: newSeqH,
    mediaW: asset.width || 1920,
    mediaH: asset.height || 1080,
    scaleX: clip.params.transform.scaleX,
    scaleY: clip.params.transform.scaleY,
  });

  return { clipId: clip.id, posXKeyframes, posYKeyframes };
}

export async function buildAutoReframeUpdates(opts: {
  readonly project: ProjectState;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly proxyEnabled: boolean;
  readonly onProgress?: (done: number, total: number) => void;
}): Promise<readonly AutoReframeClipUpdate[]> {
  const { project, targetWidth, targetHeight, proxyEnabled, onProgress } = opts;
  const videoClips = project.tracks
    .filter((t) => t.kind === 'video' && !t.locked)
    .flatMap((t) => t.clips);

  const updates: AutoReframeClipUpdate[] = [];
  const total = videoClips.length;

  for (let i = 0; i < videoClips.length; i++) {
    const clip = videoClips[i]!;
    onProgress?.(i, total);

    if (clip.title) {
      updates.push({
        clipId: clip.id,
        titleFontSize: computeTitleReframeFontSize(
          clip.title,
          project.sequence.width,
          targetWidth
        ),
      });
      continue;
    }
    if (clip.isAdjustment) continue;

    const asset = findAssetById(project, clip.assetId);
    if (!asset || asset.kind !== 'video') continue;

    const upd = await analyzeClipForReframe(
      clip,
      asset,
      targetWidth,
      targetHeight,
      proxyEnabled
    );
    if (upd) updates.push(upd);
  }
  onProgress?.(total, total);
  return updates;
}
