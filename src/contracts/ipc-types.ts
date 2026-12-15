/**
 * IPC Bridge Contract between Electron Preload and Renderer
 *
 * Renderer code must communicate with Electron strictly via `window.yedpBridge`.
 */

import {
  AiMaskGenerateRequest,
  AiMaskGenerateResult,
  AiMaskModelStatus,
  InpaintClipRequest,
  InpaintClipResult,
  InpaintModelStatus,
  MorphCutGenerateRequest,
  MorphCutGenerateResult,
  RifeInterpolateRequest,
  RifeInterpolateResult,
  RifeStatus,
  StemModelStatus,
  StemSplitRequest,
  StemSplitResult,
  UpscaleClipRequest,
  UpscaleClipResult,
  UpscalerStatus,
  WhisperModelStatus,
  WhisperTranscribeRequest,
  WhisperTranscribeResult,
} from './ai-ipc-types';
import {
  ArchiveAnalysisResult,
  ArchiveProjectOptions,
  ArchiveProjectRequest,
  ArchiveProjectResult,
} from './archive-ipc-types';
import {
  AudioCleanupRequest,
  AudioCleanupResult,
  AudioWavCacheRequest,
  AudioWavCacheResult,
  CacheInfo,
  CacheSettingsPatch,
  ExportCodec,
  ExportProgressEvent,
  ExportRequest,
  ExportResult,
  GpuEncoderStatus,
  MediaProbeResult,
  ProxyGenerateRequest,
  ProxyGenerateResult,
  SceneCutDetectRequest,
  SceneCutDetectResult,
  ThumbnailExtractRequest,
  ThumbnailExtractResult,
  WaveformPeaksRequest,
  WaveformPeaksResult,
} from './media-ipc-types';

export * from './ai-ipc-types';
export * from './archive-ipc-types';
export * from './media-ipc-types';

export type JobKind =
  | 'probe'
  | 'waveform'
  | 'thumbnails'
  | 'proxy'
  | 'audio'
  | 'export'
  | 'upscale'
  | 'ai-mask'
  | 'stem-split'
  | 'captions'
  | 'rife'
  | 'morph-cut'
  | 'inpaint'
  | 'archive';

export interface JobProgressEvent {
  readonly jobId: string;
  readonly kind: JobKind;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

export interface ProjectFileData {
  readonly filePath: string;
  readonly content: string;
}

export interface RecentProjectEntry {
  readonly filePath: string;
  readonly name: string;
  readonly lastOpenedIso: string;
}

export interface AutosaveSnapshot {
  readonly projectJson: string;
  readonly projectFilePath: string | null;
  readonly projectName: string;
  readonly savedAtIso: string;
}

export interface YedpBridge {
  readonly platform: string;
  readonly versions: {
    readonly electron: string;
    readonly node: string;
    readonly chrome: string;
  };
  readonly windowControls: {
    readonly minimize: () => Promise<void>;
    readonly toggleMaximize: () => Promise<void>;
    readonly close: () => Promise<void>;
    readonly isMaximized: () => Promise<boolean>;
  };
  readonly project: {
    readonly openDialog: () => Promise<ProjectFileData | null>;
    readonly saveDialog: (defaultName: string) => Promise<string | null>;
    readonly readTextFile: (filePath: string) => Promise<string>;
    readonly writeTextFile: (filePath: string, content: string) => Promise<boolean>;
    readonly checkPathsExist: (filePaths: readonly string[]) => Promise<Record<string, boolean>>;
    readonly getRecent: () => Promise<readonly RecentProjectEntry[]>;
    readonly addRecent: (filePath: string) => Promise<readonly RecentProjectEntry[]>;
    readonly removeRecent: (filePath: string) => Promise<readonly RecentProjectEntry[]>;
    readonly clearRecent: () => Promise<readonly RecentProjectEntry[]>;
    readonly writeAutosave: (snapshot: AutosaveSnapshot) => Promise<boolean>;
    readonly readAutosave: () => Promise<AutosaveSnapshot | null>;
    readonly clearAutosave: () => Promise<boolean>;
    readonly consolidateAiMedia: (req: {
      readonly project: unknown;
      readonly targetProjectFilePath: string;
    }) => Promise<{ readonly relocatedCount: number; readonly pathMap: Record<string, string> }>;
    readonly chooseArchiveDir: () => Promise<string | null>;
    readonly analyzeArchive: (req: {
      readonly project: unknown;
      readonly projectFilePath: string | null;
      readonly options: Pick<ArchiveProjectOptions, 'includeUnusedAssets' | 'includeCache'>;
    }) => Promise<ArchiveAnalysisResult>;
    readonly archiveProject: (req: ArchiveProjectRequest) => Promise<ArchiveProjectResult>;
  };
  readonly media: {
    readonly openImportDialog: () => Promise<readonly string[]>;
    readonly relinkDialog: (assetName: string) => Promise<string | null>;
    readonly probeFile: (filePath: string) => Promise<MediaProbeResult>;
    readonly extractWaveform: (req: WaveformPeaksRequest) => Promise<WaveformPeaksResult>;
    readonly extractThumbnails: (req: ThumbnailExtractRequest) => Promise<ThumbnailExtractResult>;
    readonly detectSceneCuts: (req: SceneCutDetectRequest) => Promise<SceneCutDetectResult>;
    readonly extractAudioWav: (req: AudioWavCacheRequest) => Promise<AudioWavCacheResult>;
    readonly cleanAudio: (req: AudioCleanupRequest) => Promise<AudioCleanupResult>;
    readonly generateProxy: (req: ProxyGenerateRequest) => Promise<ProxyGenerateResult>;
    readonly cancelJob: (jobId: string) => Promise<boolean>;
    readonly getDefaultCacheRoot: (projectFilePath: string | null) => Promise<string>;
    readonly toMediaUrl: (filePath: string) => string;
    readonly getPathForFile: (file: File) => string;
    readonly onJobProgress: (cb: (ev: JobProgressEvent) => void) => () => void;
  };
  readonly cache: {
    readonly getInfo: (projectFilePath: string | null) => Promise<CacheInfo>;
    readonly chooseDirectory: () => Promise<string | null>;
    readonly updateSettings: (
      patch: CacheSettingsPatch,
      projectFilePath: string | null
    ) => Promise<CacheInfo>;
    readonly purge: (projectFilePath: string | null) => Promise<{ freedBytes: number; info: CacheInfo }>;
  };
  readonly exportMedia: {
    readonly getGpuStatus: () => Promise<GpuEncoderStatus>;
    readonly chooseOutputPath: (defaultName: string, codec: ExportCodec) => Promise<string | null>;
    readonly startExport: (req: ExportRequest) => Promise<ExportResult>;
    readonly writeTempAudioWav: (jobId: string, wavBytes: Uint8Array) => Promise<string>;
    readonly startFramePipe: (req: ExportRequest) => Promise<{ ok: boolean; error?: string }>;
    readonly writeFrame: (jobId: string, rgba: Uint8Array) => Promise<boolean>;
    readonly finishFramePipe: (jobId: string) => Promise<ExportResult>;
    readonly cancelExport: (jobId: string) => Promise<boolean>;
    readonly revealInFolder: (filePath: string) => Promise<void>;
    readonly savePngSnapshot: (defaultName: string, pngBytes: Uint8Array) => Promise<string | null>;
    readonly saveCubeLut: (defaultName: string, cubeText: string) => Promise<string | null>;
    readonly importCubeLut: (
      projectFilePath: string | null
    ) => Promise<{ readonly lutPath: string; readonly lutName: string; readonly cubeText: string } | null>;
    readonly readCubeLutFile: (lutPath: string) => Promise<string | null>;
    readonly saveSrtFile: (defaultName: string, srtText: string) => Promise<string | null>;
    readonly onProgress: (cb: (ev: ExportProgressEvent) => void) => () => void;
  };
  readonly upscale: {
    readonly getStatus: () => Promise<UpscalerStatus>;
    readonly install: (jobId: string) => Promise<UpscalerStatus>;
    readonly upscaleClip: (req: UpscaleClipRequest) => Promise<UpscaleClipResult>;
  };
  readonly aiMask: {
    readonly getStatus: () => Promise<AiMaskModelStatus>;
    readonly install: (jobId: string) => Promise<AiMaskModelStatus>;
    readonly generateMatte: (req: AiMaskGenerateRequest) => Promise<AiMaskGenerateResult>;
  };
  readonly stemSplit: {
    readonly getStatus: () => Promise<StemModelStatus>;
    readonly install: (jobId: string) => Promise<StemModelStatus>;
    readonly splitClip: (req: StemSplitRequest) => Promise<StemSplitResult>;
  };
  readonly captions: {
    readonly getStatus: () => Promise<WhisperModelStatus>;
    readonly install: (jobId: string) => Promise<WhisperModelStatus>;
    readonly transcribe: (req: WhisperTranscribeRequest) => Promise<WhisperTranscribeResult>;
  };
  readonly rife: {
    readonly getStatus: () => Promise<RifeStatus>;
    readonly install: (jobId: string) => Promise<RifeStatus>;
    readonly interpolate: (req: RifeInterpolateRequest) => Promise<RifeInterpolateResult>;
  };
  readonly transitions: {
    readonly generateMorphCut: (req: MorphCutGenerateRequest) => Promise<MorphCutGenerateResult>;
  };
  readonly inpaint: {
    readonly getStatus: () => Promise<InpaintModelStatus>;
    readonly install: (jobId: string) => Promise<InpaintModelStatus>;
    readonly cleanRegion: (req: InpaintClipRequest) => Promise<InpaintClipResult>;
  };
  readonly system: {
    readonly listFonts: () => Promise<readonly string[]>;
  };
}

export function pathToMediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return `media://local/${encodeURIComponent(normalized)}`;
}

declare global {
  interface Window {
    readonly yedpBridge?: YedpBridge;
  }
}
