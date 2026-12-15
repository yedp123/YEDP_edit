import { FolderColorId, ProjectFolder, ProjectState } from '../../contracts';

export interface MoveFolderCommand {
  readonly type: 'moveFolder';
  readonly folderId: string;
  readonly targetParentId: string | null;
}

export interface SetFolderColorCommand {
  readonly type: 'setFolderColor';
  readonly folderId: string;
  readonly color: FolderColorId;
}

export const VALID_FOLDER_COLORS: ReadonlySet<FolderColorId> = new Set([
  'none',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'rose',
]);

/**
 * Returns `true` if `candidateId` is equal to `ancestorId` or is a descendant of `ancestorId`.
 * Guarded against malformed cycles via a visited set.
 */
export function isFolderDescendant(
  folders: readonly ProjectFolder[],
  ancestorId: string,
  candidateId: string | null
): boolean {
  if (candidateId === null) return false;
  if (candidateId === ancestorId) return true;
  const byId = new Map(folders.map((f) => [f.id, f]));
  let cursor: string | null = candidateId;
  const visited = new Set<string>();
  while (cursor !== null) {
    if (cursor === ancestorId) return true;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return false;
}

export function reduceCreateFolder(
  state: ProjectState,
  folderId: string,
  name: string,
  parentId: string | null
): ProjectState {
  const cleanName = name.trim();
  if (!folderId || !cleanName) return state;
  if (state.folders.some((f) => f.id === folderId)) return state;
  if (parentId !== null && !state.folders.some((f) => f.id === parentId)) return state;

  const folder: ProjectFolder = { id: folderId, name: cleanName, parentId };
  return { ...state, folders: [...state.folders, folder] };
}

export function reduceRenameFolder(
  state: ProjectState,
  folderId: string,
  name: string
): ProjectState {
  const cleanName = name.trim();
  if (!cleanName) return state;
  const idx = state.folders.findIndex((f) => f.id === folderId);
  const target = idx >= 0 ? state.folders[idx] : undefined;
  if (!target || target.name === cleanName) return state;

  const folders = state.folders.slice();
  folders[idx] = { ...target, name: cleanName };
  return { ...state, folders };
}

export function reduceDeleteFolder(state: ProjectState, folderId: string): ProjectState {
  const targetFolder = state.folders.find((f) => f.id === folderId);
  if (!targetFolder) return state;

  const deletedIds = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of state.folders) {
      if (f.parentId !== null && deletedIds.has(f.parentId) && !deletedIds.has(f.id)) {
        deletedIds.add(f.id);
        expanded = true;
      }
    }
  }

  const fallbackParentId =
    targetFolder.parentId !== null &&
    !deletedIds.has(targetFolder.parentId) &&
    state.folders.some((f) => f.id === targetFolder.parentId)
      ? targetFolder.parentId
      : null;

  const folders = state.folders.filter((f) => !deletedIds.has(f.id));
  const assets = state.assets.map((a) =>
    a.folderId !== null && deletedIds.has(a.folderId) ? { ...a, folderId: fallbackParentId } : a
  );
  return { ...state, folders, assets };
}

export function reduceMoveFolder(
  state: ProjectState,
  folderId: string,
  targetParentId: string | null
): ProjectState {
  const idx = state.folders.findIndex((f) => f.id === folderId);
  const target = idx >= 0 ? state.folders[idx] : undefined;
  if (!target) return state;
  if (target.parentId === targetParentId) return state;
  if (targetParentId === folderId) return state;
  if (targetParentId !== null && !state.folders.some((f) => f.id === targetParentId)) {
    return state;
  }
  if (isFolderDescendant(state.folders, folderId, targetParentId)) {
    return state;
  }

  const folders = state.folders.slice();
  folders[idx] = { ...target, parentId: targetParentId };
  return { ...state, folders };
}

export function reduceSetFolderColor(
  state: ProjectState,
  folderId: string,
  color: FolderColorId
): ProjectState {
  if (!VALID_FOLDER_COLORS.has(color)) return state;
  const idx = state.folders.findIndex((f) => f.id === folderId);
  const target = idx >= 0 ? state.folders[idx] : undefined;
  if (!target) return state;
  const nextColor = color === 'none' ? undefined : color;
  if (target.color === nextColor) return state;

  const folders = state.folders.slice();
  if (nextColor) {
    folders[idx] = { ...target, color: nextColor };
  } else {
    const { color: _c, ...rest } = target;
    void _c;
    folders[idx] = rest;
  }
  return { ...state, folders };
}
