import { ExportCodec, RationalFps } from '../../contracts';

export type ResolutionPresetId = '1080p' | '1440p' | '4k' | 'custom';

export const RESOLUTION_PRESETS: readonly {
  readonly id: ResolutionPresetId;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}[] = [
  { id: '1080p', label: '1920 × 1080 (Full HD 1080p)', width: 1920, height: 1080 },
  { id: '1440p', label: '2560 × 1440 (QHD 1440p)', width: 2560, height: 1440 },
  { id: '4k', label: '3840 × 2160 (UHD 4K)', width: 3840, height: 2160 },
  { id: 'custom', label: 'Custom Resolution...', width: 1920, height: 1080 },
];

export const FPS_PRESETS: readonly { readonly label: string; readonly fps: RationalFps }[] = [
  { label: '24 fps (Cinema)', fps: { num: 24, den: 1 } },
  { label: '25 fps (PAL)', fps: { num: 25, den: 1 } },
  { label: '30 fps (Web / Broadcast)', fps: { num: 30, den: 1 } },
  { label: '60 fps (High Frame Rate)', fps: { num: 60, den: 1 } },
];

export const CODEC_PRESETS: readonly { readonly id: ExportCodec; readonly label: string }[] = [
  { id: 'h264', label: 'H.264 MP4 (.mp4)' },
  { id: 'hevc', label: 'H.265 / HEVC MP4 (.mp4)' },
  { id: 'prores', label: 'Apple ProRes 422 HQ (.mov)' },
  { id: 'wav', label: 'Audio Only — Uncompressed PCM (.wav)' },
];

export const QUALITY_PRESETS: readonly { readonly crf: number; readonly label: string }[] = [
  { crf: 16, label: 'Visually Lossless (CRF 16)' },
  { crf: 18, label: 'High Quality (CRF 18)' },
  { crf: 22, label: 'Web Optimized (CRF 22)' },
];

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return 'Calculating ETA...';
  if (seconds <= 0) return 'Done';
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return mins > 0 ? `ETA ${mins}m ${secs}s` : `ETA ${secs}s`;
}

export function replaceOutputExtension(filePath: string, codec: ExportCodec): string {
  if (!filePath) return '';
  const ext = codec === 'prores' ? '.mov' : codec === 'wav' ? '.wav' : '.mp4';
  return filePath.replace(/\.(mp4|mov|wav)$/i, '') + ext;
}
