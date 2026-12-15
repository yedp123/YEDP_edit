import { MediaAsset, TimelineClip, TimelineTrack, TrackKind } from '../../contracts';
import { BatchPlaceClipItem } from '../core';

export function findAlignedPartnerClip(
  tracks: readonly TimelineTrack[],
  clip: TimelineClip,
  trackKind: TrackKind
): TimelineClip | null {
  const oppositeKind: TrackKind = trackKind === 'video' ? 'audio' : 'video';
  const clipBaseAssetId = clip.originalAssetId ?? clip.assetId;
  for (const t of tracks) {
    if (t.kind !== oppositeKind) continue;
    const match = t.clips.find((c) => {
      if (c.linkedClipId !== null || c.timelineStartTicks !== clip.timelineStartTicks) {
        return false;
      }
      const candBaseAssetId = c.originalAssetId ?? c.assetId;
      return c.assetId === clip.assetId || candBaseAssetId === clipBaseAssetId;
    });
    if (match) return match;
  }
  return null;
}

/**
 * Builds `BatchPlaceClipItem[]` for timeline drop placement.
 */
export function buildBatchItemsFromAssets(
  assets: readonly (MediaAsset | null | undefined)[],
  baseId: number
): BatchPlaceClipItem[] {
  const items: BatchPlaceClipItem[] = [];
  assets.forEach((asset, idx) => {
    if (!asset || asset.isOffline) return;
    items.push({
      clipId: `clip-${baseId}-${idx}`,
      assetId: asset.id,
      ...(asset.durationTicks > 0 ? { durationTicks: asset.durationTicks } : {}),
      name: asset.name,
    });
  });
  return items;
}

/**
 * Resolves the clip IDs to select when clicking/dragging a clip,
 * expanding to its linked partner when `Link` is ON and `Alt` is not held.
 */
export function resolveSelectionIds(
  clip: Pick<TimelineClip, 'id' | 'linkedClipId'>,
  linkEnabled: boolean,
  altKey: boolean
): string[] {
  if (linkEnabled && !altKey && clip.linkedClipId !== null) {
    return [clip.id, clip.linkedClipId];
  }
  return [clip.id];
}

/**
 * Toggles a group of clip IDs (single clip or linked pair) inside `currentSelection`.
 */
export function toggleSelectionIds(
  currentSelection: readonly string[],
  targetIds: readonly string[]
): string[] {
  const allPresent = targetIds.every((id) => currentSelection.includes(id));
  if (allPresent) {
    const removeSet = new Set(targetIds);
    return currentSelection.filter((id) => !removeSet.has(id));
  }
  const next = new Set(currentSelection);
  for (const id of targetIds) next.add(id);
  return Array.from(next);
}

/**
 * Filters a list of clips so that when `linkEnabled` is ON, only one half of any
 * linked pair is dispatched for commands that already act on `linkedClipId` (split, delete).
 */
export function dedupeLinkedClips<T extends Pick<TimelineClip, 'id' | 'linkedClipId'>>(
  clips: readonly T[],
  linkEnabled: boolean
): T[] {
  if (!linkEnabled) return clips.slice();
  const seen = new Set<string>();
  const result: T[] = [];
  for (const clip of clips) {
    if (clip.linkedClipId !== null && seen.has(clip.linkedClipId)) continue;
    seen.add(clip.id);
    result.push(clip);
  }
  return result;
}

/**
 * Expands marquee-selected clip IDs to include unlocked linked partners when `linkEnabled` is ON.
 */
export function expandMarqueeWithLinked(
  tracks: readonly TimelineTrack[],
  hitIds: readonly string[],
  linkEnabled: boolean
): string[] {
  if (!linkEnabled || hitIds.length === 0) return [...hitIds];
  const unlockedById = new Map<string, TimelineClip>();
  for (const t of tracks) {
    if (t.locked) continue;
    for (const c of t.clips) unlockedById.set(c.id, c);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of hitIds) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
    const clip = unlockedById.get(id);
    if (clip?.linkedClipId && unlockedById.has(clip.linkedClipId) && !seen.has(clip.linkedClipId)) {
      seen.add(clip.linkedClipId);
      out.push(clip.linkedClipId);
    }
  }
  return out;
}

/**
 * Returns `{ videoId, audioId }` when exactly 2 unlocked clips (one video, one audio)
 * are selected and not yet linked to each other.
 */
export function findLinkableSelectedPair(
  tracks: readonly TimelineTrack[],
  selectedClipIds: readonly string[]
): { readonly videoId: string; readonly audioId: string } | null {
  if (selectedClipIds.length !== 2) return null;
  let videoClip: TimelineClip | null = null;
  let audioClip: TimelineClip | null = null;
  for (const t of tracks) {
    if (t.locked) continue;
    for (const c of t.clips) {
      if (c.id !== selectedClipIds[0] && c.id !== selectedClipIds[1]) continue;
      if (t.kind === 'video') videoClip = c;
      else audioClip = c;
    }
  }
  if (!videoClip || !audioClip || videoClip.linkedClipId === audioClip.id) return null;
  return { videoId: videoClip.id, audioId: audioClip.id };
}
