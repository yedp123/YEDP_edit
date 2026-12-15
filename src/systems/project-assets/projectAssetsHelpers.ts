import { MediaAsset, ProjectFolder } from '../../contracts';

export type AssetSortMode =
  | 'added'
  | 'name-asc'
  | 'name-desc'
  | 'kind'
  | 'duration-desc'
  | 'duration-asc';

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const KIND_RANK: Record<MediaAsset['kind'], number> = {
  video: 0,
  audio: 1,
  image: 2,
};

export function sortFolders(
  folders: readonly ProjectFolder[],
  sortMode: AssetSortMode
): ProjectFolder[] {
  if (sortMode === 'added') return folders.slice();
  const dir = sortMode === 'name-desc' ? -1 : 1;
  return folders.slice().sort((a, b) => naturalCollator.compare(a.name, b.name) * dir);
}

export function sortAssets(
  assets: readonly MediaAsset[],
  sortMode: AssetSortMode
): MediaAsset[] {
  if (sortMode === 'added') return assets.slice();
  const list = assets.slice();
  switch (sortMode) {
    case 'name-asc':
      return list.sort((a, b) => naturalCollator.compare(a.name, b.name));
    case 'name-desc':
      return list.sort((a, b) => naturalCollator.compare(b.name, a.name));
    case 'kind':
      return list.sort((a, b) => {
        const kd = KIND_RANK[a.kind] - KIND_RANK[b.kind];
        return kd !== 0 ? kd : naturalCollator.compare(a.name, b.name);
      });
    case 'duration-desc':
      return list.sort((a, b) => {
        const dd = b.durationTicks - a.durationTicks;
        return dd !== 0 ? dd : naturalCollator.compare(a.name, b.name);
      });
    case 'duration-asc':
      return list.sort((a, b) => {
        const dd = a.durationTicks - b.durationTicks;
        return dd !== 0 ? dd : naturalCollator.compare(a.name, b.name);
      });
  }
}

export function computeVisibleAssetIds(opts: {
  readonly folders: readonly ProjectFolder[];
  readonly filteredAssets: readonly MediaAsset[];
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly query: string;
  readonly sortMode?: AssetSortMode;
}): string[] {
  if (!opts.expanded.root) return [];
  const sortMode = opts.sortMode ?? 'added';

  const folderIds = new Set(opts.folders.map((f) => f.id));
  const childrenByParent = new Map<string | null, ProjectFolder[]>();
  for (const folder of opts.folders) {
    const parentKey =
      folder.parentId !== null && folderIds.has(folder.parentId) ? folder.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(folder);
    childrenByParent.set(parentKey, list);
  }

  const ordered: string[] = [];
  const visited = new Set<string>();

  const walkFolder = (folder: ProjectFolder): void => {
    if (visited.has(folder.id)) return;
    visited.add(folder.id);
    if (!opts.expanded[folder.id] && opts.query.length === 0) return;

    const subFolders = sortFolders(childrenByParent.get(folder.id) ?? [], sortMode);
    for (const sub of subFolders) {
      walkFolder(sub);
    }
    const folderAssets = sortAssets(
      opts.filteredAssets.filter((a) => a.folderId === folder.id),
      sortMode
    );
    for (const a of folderAssets) {
      ordered.push(a.id);
    }
  };

  for (const top of sortFolders(childrenByParent.get(null) ?? [], sortMode)) {
    walkFolder(top);
  }
  const rootAssets = sortAssets(
    opts.filteredAssets.filter((a) => a.folderId === null || !folderIds.has(a.folderId)),
    sortMode
  );
  for (const a of rootAssets) {
    ordered.push(a.id);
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

export function filterAssetsByQuery(assets: readonly MediaAsset[], query: string): MediaAsset[] {
  const visible = assets.filter((a) => !a.isInternalVariant);
  if (!query) return visible;
  return visible.filter((a) => {
    if (a.name.toLowerCase().includes(query)) return true;
    const g = a.generationMeta;
    if (!g) return false;
    return (
      (g.prompt?.toLowerCase().includes(query) ?? false) ||
      (g.negativePrompt?.toLowerCase().includes(query) ?? false) ||
      (g.model?.toLowerCase().includes(query) ?? false) ||
      (g.seed?.toLowerCase().includes(query) ?? false) ||
      (g.notes?.toLowerCase().includes(query) ?? false)
    );
  });
}
