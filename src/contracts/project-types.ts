/**
 * Core Project Data Model Contracts
 *
 * Pure data interfaces for YEDP Edit (.yedp.json).
 * Every timeline coordinate and media duration uses exact integer `Ticks`.
 */

import { ClipParams } from './clip-param-types';
import { ClipKeyframeMap } from './keyframe-types';
import { evaluateSpeedAtLocalTicks, integrateSpeedCurveFromZero } from './speed-ramp-math';
import { FPS_24, RationalFps, Ticks } from './time';
import { ClipTitleParams } from './title-types';

export * from './clip-param-types';

export const PROJECT_SCHEMA_VERSION = 1;

export type AssetKind = 'video' | 'audio' | 'image';
export type TrackKind = 'video' | 'audio';
export type TransitionKind =
  | 'cross-dissolve'
  | 'dip-to-black'
  | 'dip-to-white'
  | 'wipe-left'
  | 'wipe-right'
  | 'slide-left'
  | 'zoom-dissolve'
  | 'flash-white'
  | 'morph-cut'
  | 'audio-crossfade';
export type TransitionAlignment = 'center-on-cut' | 'start-at-cut' | 'end-at-cut';
export type WorkflowTab = 'composition' | 'shot-matcher' | 'color';
export type UpscaleMode = '2x-fast' | '2x-hq' | '4x-hq';
export type RifeMode = 'rife-2x' | 'rife-4x' | 'rife-tail-1s' | 'rife-tail-2s';
export type InpaintMode = 'inpaint-clean';

export interface ClipAssetVariant {
  readonly mode: UpscaleMode | RifeMode | InpaintMode;
  readonly assetId: string;
  readonly label: string;
}

export type FolderColorId =
  | 'none'
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'rose';

export interface ProjectFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly color?: FolderColorId;
}

export interface AssetGenerationMeta {
  readonly prompt?: string;
  readonly negativePrompt?: string;
  readonly seed?: string;
  readonly model?: string;
  readonly notes?: string;
}

export interface MediaAsset {
  readonly id: string;
  readonly name: string;
  readonly filePath: string;
  readonly folderId: string | null;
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
  readonly isOffline: boolean;
  readonly proxyPath: string | null;
  readonly waveformPath: string | null;
  readonly cleanedAudioPath: string | null;
  readonly thumbnailPath?: string | null;
  readonly generationMeta?: AssetGenerationMeta;
  readonly isInternalVariant?: boolean;
  readonly mediaRev?: number;
}

export const ADJUSTMENT_SYNTHETIC_ASSET_ID = '__yedp_adjustment__';

export interface ClipTakeItem {
  readonly id: string;
  readonly assetId: string;
  readonly name: string;
  readonly sourceInTicks?: Ticks;
}

export interface TimelineClip {
  readonly id: string;
  readonly assetId: string;
  readonly trackId: string;
  readonly name: string;
  readonly timelineStartTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly sourceInTicks: Ticks;
  readonly linkedClipId: string | null;
  readonly fadeInTicks?: Ticks;
  readonly fadeOutTicks?: Ticks;
  readonly params: ClipParams;
  readonly keyframes?: ClipKeyframeMap;
  readonly title?: ClipTitleParams;
  readonly isAdjustment?: boolean;
  readonly takes?: readonly ClipTakeItem[];
  readonly activeTakeIndex?: number;
  readonly originalAssetId?: string | null;
  readonly originalSourceInTicks?: Ticks;
  readonly originalDurationTicks?: Ticks;
  readonly upscaledVariants?: readonly ClipAssetVariant[];
}

export interface ClipTransition {
  readonly id: string;
  readonly trackId: string;
  readonly fromClipId: string | null;
  readonly toClipId: string | null;
  readonly kind: TransitionKind;
  readonly alignment: TransitionAlignment;
  readonly durationTicks: Ticks;
}

export const DEFAULT_TRACK_HEIGHT_PX = 48;
export const MIN_TRACK_HEIGHT_PX = 36;
export const MAX_TRACK_HEIGHT_PX = 180;

export interface TimelineTrack {
  readonly id: string;
  readonly name: string;
  readonly kind: TrackKind;
  readonly visible: boolean;
  readonly muted: boolean;
  readonly solo: boolean;
  readonly locked: boolean;
  readonly heightPx?: number;
  readonly clips: readonly TimelineClip[];
  readonly transitions: readonly ClipTransition[];
}

export interface TimelineMarker {
  readonly id: string;
  readonly positionTicks: Ticks;
  readonly label: string;
  readonly color: string;
}

export interface SequenceSettings {
  readonly width: number;
  readonly height: number;
  readonly fps: RationalFps;
  readonly sampleRateHz: number;
  readonly backgroundColor?: string;
  readonly inPointTicks?: Ticks | null;
  readonly outPointTicks?: Ticks | null;
}

export const DEFAULT_SEQUENCE_SETTINGS: SequenceSettings = Object.freeze({
  width: 1920,
  height: 1080,
  fps: FPS_24,
  sampleRateHz: 48000,
  backgroundColor: '#000000',
  inPointTicks: null,
  outPointTicks: null,
});

export interface ProjectState {
  readonly schemaVersion: number;
  readonly projectId: string;
  readonly projectName: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly sequence: SequenceSettings;
  readonly folders: readonly ProjectFolder[];
  readonly assets: readonly MediaAsset[];
  readonly tracks: readonly TimelineTrack[];
  readonly markers: readonly TimelineMarker[];
}

function sanitizeStaticSpeed(rawSpeed: unknown): number {
  return typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed > 0
    ? Math.max(0.05, Math.min(32, rawSpeed))
    : 1;
}

export function computeClipSourceSpanTicks(
  clip: Pick<TimelineClip, 'durationTicks' | 'params' | 'keyframes'>,
  localElapsedTicks: Ticks = clip.durationTicks
): Ticks {
  if (clip.params.freezeFrame) return 0;
  const elapsed = Math.max(0, localElapsedTicks);
  const staticSpeed = sanitizeStaticSpeed(clip.params.speed);
  const speedPoints = clip.keyframes?.speed;
  if (speedPoints && speedPoints.length > 0) {
    return integrateSpeedCurveFromZero(speedPoints, staticSpeed, elapsed);
  }
  return Math.round(elapsed * staticSpeed);
}

export function computeClipInstantaneousSpeed(
  clip: Pick<TimelineClip, 'timelineStartTicks' | 'params' | 'keyframes'>,
  playheadTicks: Ticks
): number {
  if (clip.params.freezeFrame) return 0;
  const staticSpeed = sanitizeStaticSpeed(clip.params.speed);
  const speedPoints = clip.keyframes?.speed;
  if (speedPoints && speedPoints.length > 0) {
    const elapsed = Math.max(0, playheadTicks - clip.timelineStartTicks);
    return evaluateSpeedAtLocalTicks(speedPoints, staticSpeed, elapsed);
  }
  return staticSpeed;
}

export function computeClipSourceTicks(
  clip: Pick<
    TimelineClip,
    'sourceInTicks' | 'timelineStartTicks' | 'durationTicks' | 'params' | 'keyframes'
  >,
  playheadTicks: Ticks
): Ticks {
  if (clip.params.freezeFrame) {
    return clip.sourceInTicks;
  }
  const elapsed = Math.max(0, playheadTicks - clip.timelineStartTicks);
  const consumed = computeClipSourceSpanTicks(clip, elapsed);
  if (clip.params.reversed) {
    const totalConsumed = computeClipSourceSpanTicks(clip, clip.durationTicks);
    const sourceOut = clip.sourceInTicks + totalConsumed;
    return Math.max(0, sourceOut - consumed);
  }
  return clip.sourceInTicks + consumed;
}
