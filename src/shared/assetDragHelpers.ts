export const YEDP_ASSETS_MIME = 'application/x-yedp-assets';
export const YEDP_ASSET_SINGLE_MIME = 'application/x-yedp-asset';
export const YEDP_FOLDER_MIME = 'application/x-yedp-folder';

export function isInternalAssetDrag(dt: DataTransfer): boolean {
  return dt.types.includes(YEDP_ASSETS_MIME) || dt.types.includes(YEDP_ASSET_SINGLE_MIME);
}

export function isInternalFolderDrag(dt: DataTransfer): boolean {
  return dt.types.includes(YEDP_FOLDER_MIME);
}

export function parseDraggedFolderId(dt: DataTransfer): string | null {
  const id = dt.getData(YEDP_FOLDER_MIME).trim();
  return id.length > 0 ? id : null;
}

export function parseDraggedAssetIds(dt: DataTransfer): string[] {
  const rawList = dt.getData(YEDP_ASSETS_MIME);
  const seen = new Set<string>();
  const ids: string[] = [];

  if (rawList) {
    try {
      const parsed: unknown = JSON.parse(rawList);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
            seen.add(item);
            ids.push(item);
          }
        }
      }
    } catch {
      // Fall back to single asset MIME below
    }
  }

  const single = dt.getData(YEDP_ASSET_SINGLE_MIME);
  if (single && !seen.has(single)) {
    seen.add(single);
    ids.push(single);
  }

  return ids;
}

export function extractDroppedFilePaths(dt: DataTransfer): string[] {
  const bridge = window.yedpBridge;
  if (!bridge) return [];
  const paths: string[] = [];
  for (const file of Array.from(dt.files)) {
    const p = bridge.media.getPathForFile(file);
    if (p) paths.push(p);
  }
  return paths;
}

export function computeRangeSelection(
  orderedIds: readonly string[],
  anchorId: string | null,
  targetId: string
): string[] {
  const targetIdx = orderedIds.indexOf(targetId);
  if (targetIdx < 0) return [targetId];
  const anchorIdx = anchorId ? orderedIds.indexOf(anchorId) : -1;
  if (anchorIdx < 0) return [targetId];

  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  return orderedIds.slice(start, end + 1);
}
