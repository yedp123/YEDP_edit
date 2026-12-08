import { useCallback, useState } from 'react';
import { MediaAsset, TimelineTrack } from '../../contracts';
import { EditorCommand } from '../core';

export function countAssetTimelineClips(
  tracks: readonly TimelineTrack[],
  assetIds: readonly string[]
): number {
  const set = new Set(assetIds);
  let count = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (set.has(clip.assetId)) count++;
    }
  }
  return count;
}

export function useProjectAssetDeletion(opts: {
  tracks: readonly TimelineTrack[];
  dispatch: (cmd: EditorCommand) => void;
  setSelectedAssetIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  selectAsset: (id: string | null) => void;
}): {
  readonly pendingRemoveIds: readonly string[];
  readonly pendingClipCount: number;
  readonly requestRemoveAssets: (ids: readonly string[]) => void;
  readonly executeRemoveAssets: (ids: readonly string[]) => void;
  readonly cancelRemove: () => void;
  readonly contextMenu: { readonly x: number; readonly y: number; readonly asset: MediaAsset } | null;
  readonly setContextMenu: React.Dispatch<
    React.SetStateAction<{ readonly x: number; readonly y: number; readonly asset: MediaAsset } | null>
  >;
} {
  const [pendingRemoveIds, setPendingRemoveIds] = useState<readonly string[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    readonly x: number;
    readonly y: number;
    readonly asset: MediaAsset;
  } | null>(null);

  const executeRemoveAssets = useCallback(
    (assetIds: readonly string[]): void => {
      if (assetIds.length === 0) return;
      opts.dispatch({ type: 'removeAssets', assetIds });
      const removedSet = new Set(assetIds);
      opts.setSelectedAssetIds((prev) => prev.filter((id) => !removedSet.has(id)));
      opts.selectAsset(null);
      setPendingRemoveIds([]);
    },
    [opts]
  );

  const requestRemoveAssets = useCallback(
    (assetIds: readonly string[]): void => {
      if (assetIds.length === 0) return;
      const inUse = countAssetTimelineClips(opts.tracks, assetIds);
      if (inUse > 0) {
        setPendingRemoveIds(assetIds);
      } else {
        executeRemoveAssets(assetIds);
      }
    },
    [executeRemoveAssets, opts.tracks]
  );

  return {
    pendingRemoveIds,
    pendingClipCount: countAssetTimelineClips(opts.tracks, pendingRemoveIds),
    requestRemoveAssets,
    executeRemoveAssets,
    cancelRemove: () => setPendingRemoveIds([]),
    contextMenu,
    setContextMenu,
  };
}
