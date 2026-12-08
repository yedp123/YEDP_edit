import * as fs from 'node:fs';
import * as path from 'node:path';
import { MediaProbeResult } from '../../src/contracts/ipc-types';
import { AssetKind } from '../../src/contracts/project-types';
import { RationalFps, TICKS_PER_SECOND, secondsToTicks } from '../../src/contracts/time';
import { getFfprobePath, pathToMediaUrl } from './binaryLookup';
import {
  extractPngMetaFromFile,
  parseFfprobeTagsMeta,
} from './generationMetaParser';
import { runTrackedCommand, withLightJobSlot } from './jobManager';

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp']);
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.flac', '.aac', '.m4a', '.ogg']);
const DEFAULT_IMAGE_DURATION_TICKS = 5 * TICKS_PER_SECOND;

interface FfprobeStream {
  readonly codec_type?: string;
  readonly codec_name?: string;
  readonly width?: number;
  readonly height?: number;
  readonly r_frame_rate?: string;
  readonly avg_frame_rate?: string;
  readonly duration?: string | number;
  readonly channels?: number;
  readonly sample_rate?: string | number;
}

interface FfprobeOutput {
  readonly streams?: readonly FfprobeStream[];
  readonly format?: {
    readonly duration?: string | number;
    readonly tags?: Record<string, unknown>;
  };
}

export function parseRationalFps(raw: unknown): RationalFps | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (
      Number.isSafeInteger(num) &&
      Number.isSafeInteger(den) &&
      num > 0 &&
      den > 0 &&
      num / den <= 240
    ) {
      return { num, den };
    }
    return null;
  }
  const decimal = Number(trimmed);
  if (!Number.isFinite(decimal) || decimal <= 0 || decimal > 240) return null;
  return { num: Math.round(decimal * 1000), den: 1000 };
}

export function detectIsVfr(rFps: RationalFps | null, avgFps: RationalFps | null): boolean {
  if (!rFps || !avgFps) return false;
  const rVal = rFps.num / rFps.den;
  const avgVal = avgFps.num / avgFps.den;
  if (rVal <= 0 || avgVal <= 0) return false;
  return Math.abs(rVal - avgVal) / rVal > 0.01;
}

export function parseFfprobeJson(
  filePath: string,
  fileSizeBytes: number,
  parsed: FfprobeOutput
): MediaProbeResult {
  const ext = path.extname(filePath).toLowerCase();
  const streams = parsed.streams ?? [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');

  const isImage =
    IMAGE_EXTENSIONS.has(ext) ||
    Boolean(vStream && !aStream && (vStream.codec_name === 'png' || vStream.codec_name === 'mjpeg'));

  let kind: AssetKind = 'video';
  if (isImage) {
    kind = 'image';
  } else if (!vStream && (aStream || AUDIO_EXTENSIONS.has(ext))) {
    kind = 'audio';
  } else if (!vStream && !aStream) {
    throw new Error(`No video or audio stream found in "${path.basename(filePath)}".`);
  }

  const rFps = kind === 'video' ? parseRationalFps(vStream?.r_frame_rate) : null;
  const avgFps = kind === 'video' ? parseRationalFps(vStream?.avg_frame_rate) : null;
  const fps = kind === 'video' ? avgFps ?? rFps ?? { num: 24, den: 1 } : null;
  const isVfr = kind === 'video' ? detectIsVfr(rFps, avgFps) : false;

  const rawDuration =
    Number(vStream?.duration) ||
    Number(aStream?.duration) ||
    Number(parsed.format?.duration) ||
    0;

  const durationTicks =
    kind === 'image'
      ? DEFAULT_IMAGE_DURATION_TICKS
      : secondsToTicks(rawDuration > 0 ? rawDuration : 0);

  const codec = String(vStream?.codec_name ?? aStream?.codec_name ?? 'unknown').toUpperCase();
  const generationMeta = parseFfprobeTagsMeta(parsed.format?.tags);

  return {
    filePath,
    name: path.basename(filePath),
    kind,
    durationTicks,
    width: Number(vStream?.width) || 0,
    height: Number(vStream?.height) || 0,
    fps,
    hasVideo: kind === 'video',
    hasAudio: Boolean(aStream),
    audioChannels: Number(aStream?.channels) || 0,
    sampleRateHz: Number(aStream?.sample_rate) || 0,
    codec,
    isVfr,
    fileSizeBytes,
    mediaUrl: pathToMediaUrl(filePath),
    ...(generationMeta ? { generationMeta } : {}),
  };
}

export async function probeMediaFile(filePath: string, jobId?: string): Promise<MediaProbeResult> {
  const stat = await fs.promises.stat(filePath);
  const id = jobId ?? `probe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const { stdout } = await withLightJobSlot(() =>
    runTrackedCommand(id, getFfprobePath(), [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      '--',
      filePath,
    ])
  );
  const parsed = JSON.parse(stdout) as FfprobeOutput;
  const base = parseFfprobeJson(filePath, stat.size, parsed);
  if (path.extname(filePath).toLowerCase() === '.png' && !base.generationMeta) {
    const pngMeta = await extractPngMetaFromFile(filePath);
    if (pngMeta) return { ...base, generationMeta: pngMeta };
  }
  return base;
}
