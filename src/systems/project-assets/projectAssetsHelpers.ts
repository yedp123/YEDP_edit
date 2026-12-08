import { MediaAsset, ProjectFolder } from '../../contracts';

export function computeVisibleAssetIds(opts: {
  readonly folders: readonly ProjectFolder[];
  readonly filteredAssets: readonly MediaAsset[];
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly query: string;
}): string[] {
  if (!opts.expanded.root) return [];
  const ordered: string[] = [];
  for (const folder of opts.folders) {
    if (opts.expanded[folder.id] || opts.query.length > 0) {
      for (const a of opts.filteredAssets) {
        if (a.folderId === folder.id) ordered.push(a.id);
      }
    }
  }
  for (const a of opts.filteredAssets) {
    if (a.folderId === null) ordered.push(a.id);
  }
  return ordered;
}

export function resolveDraggedSelection(
  selectedAssetIds: readonly string[],
  visibleAssetIds: readonly string[],
  draggedAssetId: string
): string[] {
  if (selectedAssetIds.includes(draggedAssetId) && selectedAssetIds.length > 0) {
    const selectedSet = new Set(selectedAssetIds);
    const ordered = visibleAssetIds.filter((id) => selectedSet.has(id));
    return ordered.length > 0 ? ordered : [draggedAssetId];
  }
  return [draggedAssetId];
}
