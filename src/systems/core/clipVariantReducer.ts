import {
  ClipAssetVariant,
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  assertNonNegativeTicks,
  assertValidRationalFps,
} from '../../contracts';
import { findClipLocation } from './projectFactory';
import { getEffectiveClipMasks } from './keyframeEval';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';

export interface SwapClipAssetVariantCmd {
  readonly type: 'swapClipAssetVariant';
  readonly clipId: string;
  readonly targetAssetId: string;
  readonly upscaledAsset?: MediaAsset;
  readonly variant?: ClipAssetVariant;
  readonly sourceInTicks?: Ticks;
  readonly durationTicks?: Ticks;
  readonly maskToggle?: { readonly maskId: string; readonly enabled: boolean };
}

/**
 * Non-destructively swaps a timeline clip's active `assetId` between Original
 * and Upscaled media variants while preserving trims, transforms, audio edits,
 * and color grades. Single-Undoable via CommandHistory.
 */
export function reduceSwapClipAssetVariant(
  state: ProjectState,
  cmd: SwapClipAssetVariantCmd
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  let nextAssets = state.assets;
  if (cmd.upscaledAsset && !state.assets.some((a) => a.id === cmd.upscaledAsset?.id)) {
    assertNonNegativeTicks(cmd.upscaledAsset.durationTicks, 'upscaledAsset.durationTicks');
    if (cmd.upscaledAsset.fps !== null) {
      assertValidRationalFps(cmd.upscaledAsset.fps);
    }
    const cleanAsset: MediaAsset = {
      ...cmd.upscaledAsset,
      isInternalVariant: cmd.upscaledAsset.isInternalVariant ?? true,
      fps: cmd.upscaledAsset.fps
        ? { num: cmd.upscaledAsset.fps.num, den: cmd.upscaledAsset.fps.den }
        : null,
    };
    nextAssets = [...state.assets, cleanAsset];
  }

  if (!nextAssets.some((a) => a.id === cmd.targetAssetId)) {
    return state;
  }

  const origId = loc.clip.originalAssetId ?? loc.clip.assetId;
  const origSourceIn = loc.clip.originalSourceInTicks ?? loc.clip.sourceInTicks;
  const origDuration = loc.clip.originalDurationTicks ?? loc.clip.durationTicks;
  const existingVariants = loc.clip.upscaledVariants ?? [];
  let nextVariants = existingVariants;

  if (cmd.variant) {
    const filtered = existingVariants.filter(
      (v) => v.mode !== cmd.variant?.mode && v.assetId !== cmd.variant?.assetId
    );
    nextVariants = [...filtered, cmd.variant];
  }

  let nextParams = loc.clip.params;
  if (cmd.maskToggle) {
    const masks = getEffectiveClipMasks(nextParams);
    const updatedMasks = masks.map((m) =>
      m.id === cmd.maskToggle?.maskId ? { ...m, enabled: cmd.maskToggle.enabled } : m
    );
    nextParams = { ...nextParams, masks: updatedMasks };
  }

  const isRestoringOriginal = cmd.targetAssetId === origId;
  const nextSourceIn =
    cmd.sourceInTicks !== undefined
      ? Math.max(0, cmd.sourceInTicks)
      : isRestoringOriginal
        ? origSourceIn
        : loc.clip.sourceInTicks;
  const nextDuration =
    cmd.durationTicks !== undefined
      ? Math.max(1, cmd.durationTicks)
      : isRestoringOriginal
        ? origDuration
        : loc.clip.durationTicks;

  const updatedClip: TimelineClip = clampClipFadesToDuration({
    ...loc.clip,
    assetId: cmd.targetAssetId,
    originalAssetId: origId,
    originalSourceInTicks: origSourceIn,
    originalDurationTicks: origDuration,
    upscaledVariants: nextVariants,
    params: nextParams,
    sourceInTicks: nextSourceIn,
    durationTicks: nextDuration,
  });

  const deltaDur = nextDuration - loc.clip.durationTicks;
  const oldEnd = loc.clip.timelineStartTicks + loc.clip.durationTicks;
  const nextClips = loc.track.clips.map((c, idx) => {
    if (idx === loc.clipIndex) return updatedClip;
    if (deltaDur > 0 && c.timelineStartTicks >= oldEnd) {
      return { ...c, timelineStartTicks: c.timelineStartTicks + deltaDur };
    }
    return c;
  });

  const nextTracks = state.tracks.slice();
  nextTracks[loc.trackIndex] = pruneTrackTransitions({ ...loc.track, clips: nextClips });

  return {
    ...state,
    assets: nextAssets,
    tracks: nextTracks,
  };
}
