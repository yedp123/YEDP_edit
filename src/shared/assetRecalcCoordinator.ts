import { ClipAudioParams, MediaAsset, TimelineClip } from '../contracts';
import { ClipAiRecipe, findAssetById, findClipLocation } from '../systems/core';
import { cancelClipAiMask, startClipAiMask } from './aiMaskService';
import { useEditorStore } from './editorStore';
import { cancelClipInpaint, startClipInpaintClean } from './inpaintService';
import { runRifeInterpolationForClip } from './rifeService';
import { cancelClipUpscale, startClipUpscale } from './upscaleService';

export type AudioCleanupHandler = (
  clip: TimelineClip,
  asset: MediaAsset | undefined,
  projectFilePath: string | null,
  nextAudio: ClipAudioParams,
  onCleaned: (clipId: string, cleanedCachePath: string | null) => void
) => void;

let audioCleanupHandler: AudioCleanupHandler | null = null;

export function registerAudioCleanupHandler(handler: AudioCleanupHandler): void {
  audioCleanupHandler = handler;
}

export function cancelActiveAiJobsForClips(clipIds: readonly string[]): void {
  for (const clipId of clipIds) {
    cancelClipUpscale(clipId);
    cancelClipInpaint(clipId);
    cancelClipAiMask(clipId);
  }
}

export function recalculateClipAiRecipes(
  recipes: readonly ClipAiRecipe[],
  assetId: string,
  projectFilePath: string | null
): void {
  if (recipes.length === 0) return;

  for (const recipe of recipes) {
    const store = useEditorStore.getState();
    const loc = findClipLocation(store.project, recipe.clipId);
    const asset = findAssetById(store.project, assetId);
    if (!loc || !asset || asset.isOffline) continue;
    const clip = loc.clip;

    if (recipe.hadAiMatte && asset.hasVideo && asset.kind === 'video') {
      startClipAiMask(clip, asset, projectFilePath);
    }

    if (recipe.hadAudioCleanup && asset.hasAudio && audioCleanupHandler) {
      audioCleanupHandler(
        clip,
        asset,
        projectFilePath,
        {
          ...clip.params.audio,
          noiseReductionEnabled: recipe.noiseReductionEnabled,
          normalizeVoiceEnabled: recipe.normalizeVoiceEnabled,
        },
        (targetClipId, cleanedCachePath) => {
          useEditorStore.getState().dispatch({
            type: 'updateClipParams',
            clipId: targetClipId,
            params: { audio: { cleanedCachePath } },
          });
        }
      );
    }

    if (recipe.variantMode === '2x-fast' || recipe.variantMode === '2x-hq' || recipe.variantMode === '4x-hq') {
      if (asset.hasVideo && asset.kind === 'video') {
        startClipUpscale(clip, asset, recipe.variantMode, projectFilePath);
      }
    } else if (
      recipe.variantMode === 'rife-2x' ||
      recipe.variantMode === 'rife-4x' ||
      recipe.variantMode === 'rife-tail-1s' ||
      recipe.variantMode === 'rife-tail-2s'
    ) {
      if (asset.hasVideo && asset.kind === 'video') {
        void runRifeInterpolationForClip(clip.id, recipe.variantMode).catch(() => {});
      }
    } else if (recipe.variantMode === 'inpaint-clean' && asset.kind === 'video') {
      const mask =
        (clip.params.masks ?? []).find((m) => m.id === recipe.inpaintMaskId) ??
        (clip.params.masks ?? []).find((m) => m.shape !== 'none');
      if (mask) {
        void startClipInpaintClean(clip, mask);
      }
    }
  }
}
