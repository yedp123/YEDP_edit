import { FolderColorId, ProjectFolder } from '../../contracts';

export interface FolderColorSwatch {
  readonly id: Exclude<FolderColorId, 'none'>;
  readonly label: string;
  readonly folderAccent: string;
  readonly folderBg: string;
  readonly folderHoverBg: string;
  readonly mediaBar: string;
  readonly mediaBg: string;
  readonly mediaHoverBg: string;
}

export const FOLDER_COLOR_SWATCHES: readonly FolderColorSwatch[] = [
  {
    id: 'red',
    label: 'Red',
    folderAccent: '#c95b5b',
    folderBg: 'rgba(201, 91, 91, 0.16)',
    folderHoverBg: 'rgba(201, 91, 91, 0.23)',
    mediaBar: '#8c4343',
    mediaBg: 'rgba(140, 67, 67, 0.10)',
    mediaHoverBg: 'rgba(140, 67, 67, 0.16)',
  },
  {
    id: 'orange',
    label: 'Orange',
    folderAccent: '#cc804b',
    folderBg: 'rgba(204, 128, 75, 0.16)',
    folderHoverBg: 'rgba(204, 128, 75, 0.23)',
    mediaBar: '#8f5936',
    mediaBg: 'rgba(143, 89, 54, 0.10)',
    mediaHoverBg: 'rgba(143, 89, 54, 0.16)',
  },
  {
    id: 'yellow',
    label: 'Yellow',
    folderAccent: '#c4a84f',
    folderBg: 'rgba(196, 168, 79, 0.15)',
    folderHoverBg: 'rgba(196, 168, 79, 0.22)',
    mediaBar: '#8a7638',
    mediaBg: 'rgba(138, 118, 56, 0.10)',
    mediaHoverBg: 'rgba(138, 118, 56, 0.16)',
  },
  {
    id: 'green',
    label: 'Green',
    folderAccent: '#5ea872',
    folderBg: 'rgba(94, 168, 114, 0.16)',
    folderHoverBg: 'rgba(94, 168, 114, 0.23)',
    mediaBar: '#417550',
    mediaBg: 'rgba(65, 117, 80, 0.10)',
    mediaHoverBg: 'rgba(65, 117, 80, 0.16)',
  },
  {
    id: 'teal',
    label: 'Teal',
    folderAccent: '#52a3a8',
    folderBg: 'rgba(82, 163, 168, 0.16)',
    folderHoverBg: 'rgba(82, 163, 168, 0.23)',
    mediaBar: '#397275',
    mediaBg: 'rgba(57, 114, 117, 0.10)',
    mediaHoverBg: 'rgba(57, 114, 117, 0.16)',
  },
  {
    id: 'blue',
    label: 'Blue',
    folderAccent: '#5b84c9',
    folderBg: 'rgba(91, 132, 201, 0.16)',
    folderHoverBg: 'rgba(91, 132, 201, 0.23)',
    mediaBar: '#405d8f',
    mediaBg: 'rgba(64, 93, 143, 0.10)',
    mediaHoverBg: 'rgba(64, 93, 143, 0.16)',
  },
  {
    id: 'purple',
    label: 'Purple',
    folderAccent: '#8e6bc4',
    folderBg: 'rgba(142, 107, 196, 0.16)',
    folderHoverBg: 'rgba(142, 107, 196, 0.23)',
    mediaBar: '#634b8a',
    mediaBg: 'rgba(99, 75, 138, 0.10)',
    mediaHoverBg: 'rgba(99, 75, 138, 0.16)',
  },
  {
    id: 'rose',
    label: 'Rose',
    folderAccent: '#bf6595',
    folderBg: 'rgba(191, 101, 149, 0.16)',
    folderHoverBg: 'rgba(191, 101, 149, 0.23)',
    mediaBar: '#854768',
    mediaBg: 'rgba(133, 71, 104, 0.10)',
    mediaHoverBg: 'rgba(133, 71, 104, 0.16)',
  },
];

const SWATCH_BY_ID = new Map<FolderColorId, FolderColorSwatch>(
  FOLDER_COLOR_SWATCHES.map((s) => [s.id, s])
);

export function getFolderSwatch(color: FolderColorId | undefined): FolderColorSwatch | null {
  if (!color || color === 'none') return null;
  return SWATCH_BY_ID.get(color) ?? null;
}

/**
 * Photoshop-style group color inheritance:
 * If `folderId` has its own non-'none' color, return it; otherwise walk `parentId`
 * upward until an ancestor folder has a color (cycle-guarded).
 */
export function resolveEffectiveFolderColor(
  folders: readonly ProjectFolder[],
  folderId: string | null
): FolderColorId {
  if (!folderId) return 'none';
  const byId = new Map(folders.map((f) => [f.id, f]));
  let cursor: string | null = folderId;
  const visited = new Set<string>();
  while (cursor !== null) {
    if (visited.has(cursor)) break;
    visited.add(cursor);
    const f = byId.get(cursor);
    if (!f) break;
    if (f.color && f.color !== 'none') return f.color;
    cursor = f.parentId;
  }
  return 'none';
}
