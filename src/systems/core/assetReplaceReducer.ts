import {
  ProjectState,
  TimelineTrack,
  assertNonNegativeTicks,
  assertValidRationalFps,
} from '../../contracts';
import {
  ReplacementProbePatch,
  isClipUsingAsset,
  reconcileClipTiming,
} from './assetReplaceImpact';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';

export type {
  AssetReplacementImpact,
  ClipAiRecipe,
  ReplacementProbePatch,
} from './assetReplaceImpact';
export { analyzeAssetReplacementImpact } from './assetReplaceImpact';

export interface ReplaceAssetCommand extends ReplacementProbePatch {
  readonly type: 'replaceAsset';
  readonly assetId: string;
}

export function reduceReplaceAsset(state: ProjectState, cmd: ReplaceAssetCommand): ProjectState {
  const idx = state.assets.findIndex((a) => a.id === cmd.assetId);
  const prev = idx >= 0 ? state.assets[idx] : undefined;
  if (!prev || !cmd.filePath.trim()) return state;

  assertNonNegativeTicks(cmd.durationTicks, 'replaceAsset.durationTicks');
  if (cmd.fps !== null) assertValidRationalFps(cmd.fps);

  const orphanVariantIds = new Set<string>();
  const tracks: TimelineTrack[] = state.tracks.map((track) => {
    let trackMutated = false;
    const nextClips = track.clips.map((clip) => {
      if (!isClipUsingAsset(clip, cmd.assetId)) return clip;
      trackMutated = true;
      for (const v of clip.upscaledVariants ?? []) {
        orphanVariantIds.add(v.assetId);
      }

      const timing = reconcileClipTiming(
        clip,
        cmd.durationTicks,
        cmd.hasVideo,
        cmd.hasAudio,
        track.kind,
        state.sequence.fps
      );

      const {
        originalAssetId: _oa,
        originalSourceInTicks: _osi,
        originalDurationTicks: _od,
        upscaledVariants: _uv,
        ...restClip
      } = clip;
      void _oa;
      void _osi;
      void _od;
      void _uv;

      return clampClipFadesToDuration({
        ...restClip,
        assetId: cmd.assetId,
        sourceInTicks: timing.sourceInTicks,
        durationTicks: timing.durationTicks,
        params: {
          ...clip.params,
          mask: {
            ...clip.params.mask,
            aiMattePath: null,
            aiMatteEnabled: false,
            aiMatteSourceInTicks: undefined,
          },
          audio: {
            ...clip.params.audio,
            cleanedCachePath: null,
            ...(timing.mutedBecauseNoAudio ? { muted: true } : {}),
          },
        },
      });
    });

    return trackMutated ? pruneTrackTransitions({ ...track, clips: nextClips }) : track;
  });

  const stillUsedAssetIds = new Set<string>();
  for (const tr of tracks) {
    for (const c of tr.clips) {
      stillUsedAssetIds.add(c.assetId);
      if (c.originalAssetId) stillUsedAssetIds.add(c.originalAssetId);
      for (const v of c.upscaledVariants ?? []) stillUsedAssetIds.add(v.assetId);
      for (const tk of c.takes ?? []) stillUsedAssetIds.add(tk.assetId);
    }
  }

  const nextAssets = state.assets
    .map((a, i) =>
      i === idx
        ? {
            ...prev,
            filePath: cmd.filePath,
            isOffline: false,
            name: cmd.name !== undefined ? cmd.name : prev.name,
            durationTicks: cmd.durationTicks,
            width: cmd.width,
            height: cmd.height,
            fps: cmd.fps ? { num: cmd.fps.num, den: cmd.fps.den } : null,
            hasVideo: cmd.hasVideo,
            hasAudio: cmd.hasAudio,
            audioChannels: cmd.audioChannels ?? prev.audioChannels,
            sampleRateHz: cmd.sampleRateHz ?? prev.sampleRateHz,
            codec: cmd.codec,
            isVfr: cmd.isVfr ?? prev.isVfr,
            fileSizeBytes: cmd.fileSizeBytes,
            proxyPath: null,
            waveformPath: null,
            cleanedAudioPath: null,
            thumbnailPath: null,
            mediaRev: (prev.mediaRev ?? 0) + 1,
          }
        : a
    )
    .filter((a) => !(a.isInternalVariant && orphanVariantIds.has(a.id) && !stillUsedAssetIds.has(a.id)));

  return { ...state, assets: nextAssets, tracks };
}
