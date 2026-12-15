import { AssetGenerationMeta, AssetKind, ProjectState } from './project-types';
import { RationalFps, Ticks } from './time';

export interface MediaProbeResult {
  readonly filePath: string;
  readonly name: string;
  readonly kind: AssetKind;
  readonly durationTicks: Ticks;
  readonly width: number;
  readonly height: number;
  readonly fps: RationalFps | null;
  readonly hasVideo: boolean;
  readonly hasAudio: boolean;
  readonly audioChannels: number;
  readonly sampleRateHz: number;
  readonly codec: string;
  readonly isVfr: boolean;
  readonly fileSizeBytes: number;
  readonly mediaUrl: string;
  readonly generationMeta?: AssetGenerationMeta;
}

export interface SceneCutDetectRequest {
  readonly jobId: string;
  readonly filePath: string;
  readonly startSec: number;
  readonly durationSec: number;
  readonly threshold?: number;
}

export interface SceneCutDetectResult {
  readonly cutTimesSec: readonly number[];
}

export interface WaveformPeaksRequest {
  readonly jobId: string;
  readonly assetId: string;
  readonly filePath: string;
  readonly cacheRoot: string;
}

export interface WaveformPeaksResult {
  readonly assetId: string;
  readonly waveformPath: string;
  readonly sampleCount: number;
  readonly peaks: readonly number[];
}

export interface ThumbnailSpriteMeta {
  readonly version: 1;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly tileCount: number;
  readonly posterTileIndex: number;
  readonly spriteFileName: string;
  readonly posterFileName: string;
}

export interface ThumbnailExtractRequest {
  readonly jobId: string;
  readonly assetId: string;
  readonly filePath: string;
  readonly cacheRoot: string;
  readonly durationTicks: Ticks;
  readonly kind: AssetKind;
}

export interface ThumbnailExtractResult {
  readonly assetId: string;
  readonly thumbnailPath: string;
  readonly spritePath: string;
  readonly posterPath: string;
  readonly meta: ThumbnailSpriteMeta;
}

export interface ProxyGenerateRequest {
  readonly jobId: string;
  readonly assetId: string;
  readonly filePath: string;
  readonly cacheRoot: string;
}

export interface ProxyGenerateResult {
  readonly assetId: string;
  readonly proxyPath: string;
}

export interface AudioWavCacheRequest {
  readonly jobId: string;
  readonly assetId: string;
  readonly filePath: string;
  readonly cacheRoot: string;
}

export interface AudioWavCacheResult {
  readonly assetId: string;
  readonly wavPath: string;
  readonly mediaUrl: string;
}

export interface AudioCleanupRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly filePath: string;
  readonly cacheRoot: string;
  readonly projectFilePath?: string | null;
  readonly noiseReductionEnabled: boolean;
  readonly normalizeVoiceEnabled: boolean;
}

export interface AudioCleanupResult {
  readonly clipId: string;
  readonly cleanedPath: string;
  readonly mediaUrl: string;
}

export interface CacheInfo {
  readonly activeCacheRoot: string;
  readonly customCacheDir: string | null;
  readonly maxSizeBytes: number;
  readonly usedBytes: number;
  readonly fileCount: number;
  readonly autoProxyOnImport: boolean;
}

export interface CacheSettingsPatch {
  readonly customCacheDir?: string | null;
  readonly maxSizeBytes?: number;
  readonly autoProxyOnImport?: boolean;
}

export type ExportCodec = 'h264' | 'hevc' | 'prores' | 'wav';

export interface ExportRequest {
  readonly jobId: string;
  readonly project: ProjectState;
  readonly outputPath: string;
  readonly width: number;
  readonly height: number;
  readonly fps: RationalFps;
  readonly codec: ExportCodec;
  readonly crf: number;
  readonly audioBitrateKbps: 192 | 320;
  readonly preRenderedAudioPath?: string;
  readonly rangeStartTicks?: Ticks;
  readonly rangeEndTicks?: Ticks;
}

export interface ExportProgressEvent {
  readonly jobId: string;
  readonly stage: string;
  readonly percent: number;
  readonly currentFrame: number;
  readonly totalFrames: number;
  readonly etaSeconds: number | null;
}

export interface ExportResult {
  readonly ok: boolean;
  readonly outputPath?: string;
  readonly encoderUsed?: string;
  readonly cancelled?: boolean;
  readonly error?: string;
}

export interface GpuEncoderStatus {
  readonly hasNvenc: boolean;
  readonly gpuName: string;
}
