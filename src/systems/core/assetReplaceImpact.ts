import {
  InpaintMode,
  MediaAsset,
  ProjectState,
  RifeMode,
  Ticks,
  TimelineClip,
  UpscaleMode,
  computeClipSourceSpanTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { pruneTrackTransitions } from './timelineMetaReducers';

export interface ReplacementProbePatch {
  readonly filePath: string;
  readonly name?: string;
  readonly durationTicks: Ticks;
  readonly width: number;
  readonly height: number;
  readonly fps: MediaAsset['fps'];
  readonly hasVideo: boolean;
  readonly hasAudio: boolean;
  readonly audioChannels?: number;
  readonly sampleRateHz?: number;
  readonly codec: string;
  readonly isVfr?: boolean;
  readonly fileSizeBytes: number;
}

export interface ClipAiRecipe {
  readonly clipId: string;
  readonly clipName: string;
  readonly trackKind: 'video' | 'audio';
  readonly variantMode: UpscaleMode | RifeMode | InpaintMode | null;
  readonly inpaintMaskId: string | null;
  readonly hadAiMatte: boolean;
  readonly hadAudioCleanup: boolean;
  readonly noiseReductionEnabled: boolean;
  readonly normalizeVoiceEnabled: boolean;
}

export interface AssetReplacementImpact {
  readonly hasImpact: boolean;
  readonly affectedClipIds: readonly string[];
  readonly shortenedClips: readonly {
    readonly clipId: string;
    readonly clipName: string;
    readonly oldDurationTicks: Ticks;
    readonly newDurationTicks: Ticks;
  }[];
  readonly removedTransitions: readonly { readonly transitionId: string; readonly kind: string }[];
  readonly clampedTransitionsCount: number;
  readonly mutedAudioClipsCount: number;
  readonly clearedAiLabels: readonly string[];
  readonly aiRecipes: readonly ClipAiRecipe[];
}

export function isClipUsingAsset(clip: TimelineClip, assetId: string): boolean {
  return (
    clip.assetId === assetId ||
    clip.originalAssetId === assetId ||
    Boolean(clip.upscaledVariants?.some((v) => v.assetId === assetId))
  );
}

export function reconcileClipTiming(
  clip: TimelineClip,
  newAssetDurationTicks: Ticks,
  hasVideo: boolean,
  hasAudio: boolean,
  trackKind: 'video' | 'audio',
  fps: ProjectState['sequence']['fps']
): {
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly mutedBecauseNoAudio: boolean;
} {
  const isFreeze = Boolean(clip.params.freezeFrame) || Boolean(clip.title) || Boolean(clip.isAdjustment);
  const tpf = ticksPerFrame(fps);
  const speed = !isFreeze && clip.params.speed > 0 ? clip.params.speed : 1;
  const mutedBecauseNoAudio = trackKind === 'audio' && !hasAudio && !clip.params.audio.muted;

  if (isFreeze || newAssetDurationTicks <= 0 || (!hasVideo && trackKind === 'video')) {
    return {
      sourceInTicks: clip.sourceInTicks,
      durationTicks: clip.durationTicks,
      mutedBecauseNoAudio,
    };
  }

  const baseSourceIn =
    clip.originalAssetId && clip.originalSourceInTicks !== undefined
      ? clip.originalSourceInTicks
      : clip.sourceInTicks;
  const baseDur =
    clip.originalAssetId && clip.originalDurationTicks !== undefined
      ? clip.originalDurationTicks
      : clip.durationTicks;
  const consumed = Math.max(tpf, computeClipSourceSpanTicks({ ...clip, durationTicks: baseDur }, baseDur));

  if (baseSourceIn + consumed <= newAssetDurationTicks) {
    return { sourceInTicks: baseSourceIn, durationTicks: baseDur, mutedBecauseNoAudio };
  }
  if (consumed <= newAssetDurationTicks) {
    const shiftedIn = Math.max(0, newAssetDurationTicks - consumed);
    return { sourceInTicks: shiftedIn, durationTicks: baseDur, mutedBecauseNoAudio };
  }
  const maxDur = Math.max(
    tpf,
    snapTicksToFrame(Math.floor(newAssetDurationTicks / speed), fps, 'floor')
  );
  return {
    sourceInTicks: 0,
    durationTicks: Math.min(baseDur, maxDur),
    mutedBecauseNoAudio,
  };
}

function extractClipAiInfo(clip: TimelineClip, trackKind: 'video' | 'audio'): {
  readonly labels: string[];
  readonly recipe: ClipAiRecipe | null;
} {
  const labels: string[] = [];
  const activeVar =
    clip.originalAssetId && clip.assetId !== clip.originalAssetId
      ? clip.upscaledVariants?.find((v) => v.assetId === clip.assetId) ?? null
      : null;
  if (activeVar) {
    labels.push(`AI ${activeVar.label} on "${clip.name}"`);
  } else if (clip.upscaledVariants && clip.upscaledVariants.length > 0) {
    labels.push(`${clip.upscaledVariants.length} cached AI variant(s) on "${clip.name}"`);
  }

  const hadAiMatte = Boolean(clip.params.mask.aiMattePath && clip.params.mask.aiMatteEnabled);
  if (hadAiMatte || clip.params.mask.aiMattePath) {
    labels.push(`AI Subject Matte on "${clip.name}"`);
  }

  const hadAudioCleanup = Boolean(
    clip.params.audio.cleanedCachePath &&
      (clip.params.audio.noiseReductionEnabled || clip.params.audio.normalizeVoiceEnabled)
  );
  if (hadAudioCleanup || clip.params.audio.cleanedCachePath) {
    labels.push(`AI Cleaned Voice cache on "${clip.name}"`);
  }

  const inpaintMask =
    activeVar?.mode === 'inpaint-clean'
      ? (clip.params.masks ?? []).find((m) => !m.enabled && m.shape !== 'none') ??
        (clip.params.masks ?? []).find((m) => m.shape !== 'none') ??
        null
      : null;

  const hasRecalc = Boolean(activeVar || hadAiMatte || hadAudioCleanup);
  const recipe: ClipAiRecipe | null = hasRecalc
    ? {
        clipId: clip.id,
        clipName: clip.name,
        trackKind,
        variantMode: activeVar?.mode ?? null,
        inpaintMaskId: inpaintMask?.id ?? null,
        hadAiMatte,
        hadAudioCleanup,
        noiseReductionEnabled: clip.params.audio.noiseReductionEnabled,
        normalizeVoiceEnabled: clip.params.audio.normalizeVoiceEnabled,
      }
    : null;

  return { labels, recipe };
}

export function analyzeAssetReplacementImpact(
  state: ProjectState,
  assetId: string,
  patch: ReplacementProbePatch
): AssetReplacementImpact {
  const affectedClipIds: string[] = [];
  const shortenedClips: {
    clipId: string;
    clipName: string;
    oldDurationTicks: Ticks;
    newDurationTicks: Ticks;
  }[] = [];
  const removedTransitions: { transitionId: string; kind: string }[] = [];
  let clampedTransitionsCount = 0;
  let mutedAudioClipsCount = 0;
  const clearedAiLabels: string[] = [];
  const aiRecipes: ClipAiRecipe[] = [];

  for (const track of state.tracks) {
    let trackAffected = false;
    const simulatedClips: TimelineClip[] = track.clips.map((clip) => {
      if (!isClipUsingAsset(clip, assetId)) return clip;
      trackAffected = true;
      affectedClipIds.push(clip.id);
      const timing = reconcileClipTiming(
        clip,
        patch.durationTicks,
        patch.hasVideo,
        patch.hasAudio,
        track.kind,
        state.sequence.fps
      );
      if (timing.durationTicks < clip.durationTicks) {
        shortenedClips.push({
          clipId: clip.id,
          clipName: clip.name,
          oldDurationTicks: clip.durationTicks,
          newDurationTicks: timing.durationTicks,
        });
      }
      if (timing.mutedBecauseNoAudio) mutedAudioClipsCount += 1;

      const aiInfo = extractClipAiInfo(clip, track.kind);
      clearedAiLabels.push(...aiInfo.labels);
      if (aiInfo.recipe) aiRecipes.push(aiInfo.recipe);

      return { ...clip, sourceInTicks: timing.sourceInTicks, durationTicks: timing.durationTicks };
    });

    if (trackAffected && track.transitions.length > 0) {
      const pruned = pruneTrackTransitions({ ...track, clips: simulatedClips });
      const keptById = new Map(pruned.transitions.map((t) => [t.id, t]));
      for (const oldTr of track.transitions) {
        const nextTr = keptById.get(oldTr.id);
        if (!nextTr) {
          removedTransitions.push({ transitionId: oldTr.id, kind: oldTr.kind });
        } else if (nextTr.durationTicks < oldTr.durationTicks) {
          clampedTransitionsCount += 1;
        }
      }
    }
  }

  const hasImpact =
    shortenedClips.length > 0 ||
    removedTransitions.length > 0 ||
    clampedTransitionsCount > 0 ||
    mutedAudioClipsCount > 0 ||
    clearedAiLabels.length > 0;

  return {
    hasImpact,
    affectedClipIds,
    shortenedClips,
    removedTransitions,
    clampedTransitionsCount,
    mutedAudioClipsCount,
    clearedAiLabels,
    aiRecipes,
  };
}
