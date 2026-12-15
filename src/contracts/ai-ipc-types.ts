import type { MediaProbeResult } from './ipc-types';
import type { ClipMaskLayer } from './keyframe-types';
import { RifeMode, UpscaleMode } from './project-types';
import { RationalFps, Ticks } from './time';

export interface AiMaskModelStatus {
  readonly installed: boolean;
  readonly modelPath: string;
}

export interface AiMaskGenerateRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly inputPath: string;
  readonly sourceInTicks: Ticks;
  readonly sourceOutTicks: Ticks;
  readonly cacheRoot: string;
  readonly projectFilePath?: string | null;
}

export interface AiMaskGenerateResult {
  readonly clipId: string;
  readonly mattePath: string;
  readonly sourceInTicks: Ticks;
  readonly cached: boolean;
}

export interface UpscalerStatus {
  readonly installed: boolean;
  readonly exePath: string;
  readonly availableModels: readonly string[];
  readonly hasNvidiaGpu: boolean;
  readonly gpuName: string;
}

export interface UpscaleClipRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly clipName: string;
  readonly inputPath: string;
  readonly mode: UpscaleMode;
  readonly projectFilePath: string | null;
  readonly cacheRoot: string;
  readonly crf?: number;
  readonly sourceInTicks?: Ticks;
  readonly sourceOutTicks?: Ticks;
}

export interface UpscaleClipResult {
  readonly clipId: string;
  readonly mode: UpscaleMode;
  readonly outputPath: string;
  readonly probe: MediaProbeResult;
  readonly newSourceInTicks?: Ticks;
}

export interface StemModelStatus {
  readonly installed: boolean;
  readonly modelPath: string;
}

export interface StemSplitRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly clipName: string;
  readonly inputPath: string;
  readonly projectFilePath: string | null;
  readonly cacheRoot: string;
}

export interface WhisperModelStatus {
  readonly installed: boolean;
  readonly modelPath: string;
  readonly exePath: string;
}

export interface WhisperSegment {
  readonly startTicks: Ticks;
  readonly endTicks: Ticks;
  readonly text: string;
}

export interface WhisperTranscribeRequest {
  readonly jobId: string;
  readonly filePath: string;
  readonly startSec: number;
  readonly durationSec: number;
  readonly fps: RationalFps;
}

export interface WhisperTranscribeResult {
  readonly segments: readonly WhisperSegment[];
}

export interface RifeStatus {
  readonly installed: boolean;
  readonly exePath: string;
  readonly hasNvidiaGpu: boolean;
  readonly gpuName: string;
}

export interface RifeInterpolateRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly clipName: string;
  readonly inputPath: string;
  readonly sourceInTicks: Ticks;
  readonly sourceOutTicks: Ticks;
  readonly fps: RationalFps;
  readonly mode: RifeMode;
  readonly cacheRoot: string;
  readonly projectFilePath?: string | null;
}

export interface RifeInterpolateResult {
  readonly clipId: string;
  readonly mode: RifeMode;
  readonly outputPath: string;
  readonly probe: MediaProbeResult;
  readonly newSourceInTicks: Ticks;
  readonly addedTimelineTicks: Ticks;
}

export interface StemSplitResult {
  readonly clipId: string;
  readonly voicePath: string;
  readonly backgroundPath: string;
  readonly voiceProbe: MediaProbeResult;
  readonly backgroundProbe: MediaProbeResult;
}

export interface MorphCutGenerateRequest {
  readonly jobId: string;
  readonly transitionId: string;
  readonly cacheKey: string;
  readonly inputPathA: string;
  readonly outgoingEndSecA: number;
  readonly inputPathB: string;
  readonly incomingStartSecB: number;
  readonly frameCount: number;
  readonly width: number;
  readonly height: number;
  readonly fps: RationalFps;
  readonly cacheRoot: string;
  readonly projectFilePath?: string | null;
}

export interface MorphCutGenerateResult {
  readonly transitionId: string;
  readonly cacheKey: string;
  readonly outputPath: string;
  readonly cached: boolean;
}

export interface InpaintModelStatus {
  readonly installed: boolean;
  readonly modelPath: string;
}

export interface InpaintClipRequest {
  readonly jobId: string;
  readonly clipId: string;
  readonly clipName: string;
  readonly inputPath: string;
  readonly sourceInTicks: Ticks;
  readonly sourceOutTicks: Ticks;
  readonly fps: RationalFps;
  readonly maskLayer: ClipMaskLayer;
  readonly clipSpeed: number;
  readonly clipReversed: boolean;
  readonly cacheRoot: string;
  readonly projectFilePath?: string | null;
}

export interface InpaintClipResult {
  readonly clipId: string;
  readonly outputPath: string;
  readonly probe: MediaProbeResult;
}
