import { MediaAsset, TimelineClip } from './project-types';
import { RationalFps, Ticks, ticksPerFrame } from './time';

export const MIN_MORPH_CUT_FRAMES = 4;
export const MAX_MORPH_CUT_FRAMES = 16;

export function clampMorphCutFrames(frames: number): number {
  if (!Number.isFinite(frames)) return 6;
  return Math.max(MIN_MORPH_CUT_FRAMES, Math.min(MAX_MORPH_CUT_FRAMES, Math.round(frames)));
}

export function clampMorphCutDurationTicks(durationTicks: Ticks, fps: RationalFps): Ticks {
  const tpf = ticksPerFrame(fps);
  const frames = clampMorphCutFrames(Math.round(durationTicks / Math.max(1, tpf)));
  return frames * tpf;
}

function fnv1a64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function portableFileBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] ?? filePath;
}

export function computeMorphCutCacheKey(opts: {
  readonly clipA: TimelineClip;
  readonly assetA: MediaAsset;
  readonly clipB: TimelineClip;
  readonly assetB: MediaAsset;
  readonly transitionDurationTicks: Ticks;
  readonly fps: RationalFps;
}): string {
  const { clipA, assetA, clipB, assetB, transitionDurationTicks, fps } = opts;
  const payload = [
    assetA.id,
    portableFileBasename(assetA.filePath),
    assetA.fileSizeBytes,
    assetA.mediaRev ?? 0,
    clipA.sourceInTicks,
    clipA.durationTicks,
    clipA.params.speed,
    clipA.params.reversed ? 1 : 0,
    JSON.stringify(clipA.params.grade),
    assetB.id,
    portableFileBasename(assetB.filePath),
    assetB.fileSizeBytes,
    assetB.mediaRev ?? 0,
    clipB.sourceInTicks,
    clipB.durationTicks,
    clipB.params.speed,
    clipB.params.reversed ? 1 : 0,
    JSON.stringify(clipB.params.grade),
    clampMorphCutDurationTicks(transitionDurationTicks, fps),
    fps.num,
    fps.den,
  ].join('|');
  return fnv1a64Hex(payload);
}
