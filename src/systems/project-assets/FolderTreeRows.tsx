import React from 'react';
import { MediaAsset, ProjectFolder } from '../../contracts';
import { AssetPosterThumb } from './AssetPosterThumb';
import { getFolderSwatch, resolveEffectiveFolderColor } from './folderColorPalette';
import { AssetSortMode, sortAssets, sortFolders } from './projectAssetsHelpers';
import styles from './ProjectAssetsPanel.module.css';

export const ROOT_DROP_KEY = '__root__';

export interface FolderTreeRowsProps {
  readonly projectName: string;
  readonly projectFilePath: string | null;
  readonly folders: readonly ProjectFolder[];
  readonly filteredAssets: readonly MediaAsset[];
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly query: string;
  readonly sortMode: AssetSortMode;
  readonly selectedFolderId: string | null;
  readonly selectedAssetIds: readonly string[];
  readonly draggingFolderId: string | null;
  readonly dropTargetId: string | null;
  readonly editingFolderId: string | null;
  readonly editingAssetId: string | null;
  readonly draftName: string;
  readonly onSelectAndToggleRoot: () => void;
  readonly onSelectAndToggleFolder: (folderId: string) => void;
  readonly onStartRenameFolder: (folder: ProjectFolder) => void;
  readonly onDraftNameChange: (name: string) => void;
  readonly onCommitRenameFolder: (folderId: string) => void;
  readonly onCancelRenameFolder: () => void;
  readonly onDeleteFolder: (folderId: string) => void;
  readonly onFolderDragStart: (e: React.DragEvent<HTMLDivElement>, folder: ProjectFolder) => void;
  readonly onFolderDragEnd: () => void;
  readonly onFolderContextMenu: (e: React.MouseEvent<HTMLDivElement>, folder: ProjectFolder) => void;
  readonly onFolderDragOver: (e: React.DragEvent<HTMLDivElement>, targetKey: string) => void;
  readonly onFolderDragLeave: (targetKey: string) => void;
  readonly onFolderDrop: (e: React.DragEvent<HTMLDivElement>, folderId: string | null) => void;
  readonly onAssetClick: (e: React.MouseEvent<HTMLDivElement>, assetId: string) => void;
  readonly onAssetDoubleClick: (assetId: string) => void;
  readonly onAssetContextMenu: (e: React.MouseEvent<HTMLDivElement>, asset: MediaAsset) => void;
  readonly onCommitRenameAsset: (assetId: string) => void;
  readonly onCancelRenameAsset: () => void;
  readonly onAssetDragStart: (e: React.DragEvent<HTMLDivElement>, asset: MediaAsset) => void;
  readonly onRelinkAsset: (asset: MediaAsset) => void;
}

export function FolderTreeRows(props: FolderTreeRowsProps): React.ReactElement {
  const folderIds = new Set(props.folders.map((f) => f.id));
  const rootAssets = sortAssets(
    props.filteredAssets.filter((a) => a.folderId === null || !folderIds.has(a.folderId)),
    props.sortMode
  );
  const selectedSet = new Set(props.selectedAssetIds);

  const childrenByParent = new Map<string | null, ProjectFolder[]>();
  for (const f of props.folders) {
    const parentKey = f.parentId !== null && folderIds.has(f.parentId) ? f.parentId : null;
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(f);
    childrenByParent.set(parentKey, list);
  }

  const visibleInQuery = new Set<string>();
  if (props.query.length > 0) {
    const hasMatch = (folder: ProjectFolder, seen: Set<string>): boolean => {
      if (seen.has(folder.id)) return false;
      seen.add(folder.id);
      const nameHit = folder.name.toLowerCase().includes(props.query);
      const assetHit = props.filteredAssets.some((a) => a.folderId === folder.id);
      const childHit = (childrenByParent.get(folder.id) ?? []).some((c) => hasMatch(c, seen));
      if (nameHit || assetHit || childHit) {
        visibleInQuery.add(folder.id);
        return true;
      }
      return false;
    };
    for (const top of childrenByParent.get(null) ?? []) hasMatch(top, new Set());
  }

  const renderAssetRow = (asset: MediaAsset, mediaColorSwatch: ReturnType<typeof getFolderSwatch>): React.ReactElement => {
    const isSel = selectedSet.has(asset.id);
    const assetStyle: React.CSSProperties | undefined =
      mediaColorSwatch && !isSel
        ? {
            backgroundColor: mediaColorSwatch.mediaBg,
            borderLeft: `2px solid ${mediaColorSwatch.mediaBar}`,
          }
        : mediaColorSwatch
          ? { borderLeft: `2px solid ${mediaColorSwatch.mediaBar}` }
          : undefined;

    return (
      <div
        key={asset.id}
        data-asset-id={asset.id}
        draggable={!asset.isOffline && props.editingAssetId !== asset.id}
        onDragStart={(e) => props.onAssetDragStart(e, asset)}
        onClick={(e) => props.onAssetClick(e, asset.id)}
        onDoubleClick={() => props.onAssetDoubleClick(asset.id)}
        onContextMenu={(e) => props.onAssetContextMenu(e, asset)}
        style={assetStyle}
        className={`${styles.file} ${isSel ? styles.fileActive : ''} ${
          asset.isOffline ? styles.fileOffline : ''
        }`}
        title={
          asset.isOffline
            ? `Missing: ${asset.filePath}`
            : 'Click / Ctrl+Click / Shift+Click to select • Hover thumbnail to scrub • Drag to timeline'
        }
      >
        <AssetPosterThumb asset={asset} projectFilePath={props.projectFilePath} />
        {props.editingAssetId === asset.id ? (
          <input
            className={styles.renameInput}
            value={props.draftName}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => props.onDraftNameChange(e.target.value)}
            onBlur={() => props.onCommitRenameAsset(asset.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') props.onCommitRenameAsset(asset.id);
              if (e.key === 'Escape') props.onCancelRenameAsset();
            }}
          />
        ) : (
          <span className={styles.name}>{asset.name}</span>
        )}
        {asset.isOffline && (
          <button
            type="button"
            className={styles.relinkBtn}
            onClick={(e) => {
              e.stopPropagation();
              props.onRelinkAsset(asset);
            }}
          >
            Relink...
          </button>
        )}
      </div>
    );
  };

  const renderFolderNode = (folder: ProjectFolder, visited: Set<string>): React.ReactNode => {
    if (visited.has(folder.id)) return null;
    if (props.query.length > 0 && !visibleInQuery.has(folder.id)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(folder.id);

    const isOpen = Boolean(props.expanded[folder.id] || props.query.length > 0);
    const subFolders = sortFolders(childrenByParent.get(folder.id) ?? [], props.sortMode);
    const folderAssets = sortAssets(
      props.filteredAssets.filter((a) => a.folderId === folder.id),
      props.sortMode
    );
    const effectiveColor = resolveEffectiveFolderColor(props.folders, folder.id);
    const swatch = getFolderSwatch(effectiveColor);
    const isSel = props.selectedFolderId === folder.id;
    const isDrop = props.dropTargetId === folder.id;

    const folderStyle: React.CSSProperties | undefined = swatch
      ? {
          ...(!isSel && !isDrop ? { backgroundColor: swatch.folderBg } : {}),
          borderLeft: `3px solid ${swatch.folderAccent}`,
        }
      : undefined;

    return (
      <div key={folder.id}>
        <div
          draggable={props.editingFolderId !== folder.id}
          onDragStart={(e) => props.onFolderDragStart(e, folder)}
          onDragEnd={props.onFolderDragEnd}
          onContextMenu={(e) => props.onFolderContextMenu(e, folder)}
          style={folderStyle}
          className={`${styles.folder} ${isSel ? styles.folderActive : ''} ${
            isDrop ? styles.folderDropActive : ''
          } ${props.draggingFolderId === folder.id ? styles.folderDragging : ''}`}
          onClick={() => props.onSelectAndToggleFolder(folder.id)}
          onDragOver={(e) => props.onFolderDragOver(e, folder.id)}
          onDragLeave={() => props.onFolderDragLeave(folder.id)}
          onDrop={(e) => props.onFolderDrop(e, folder.id)}
        >
          <span className={styles.arrow}>{isOpen ? '▼' : '▶'}</span>
          <span
            className={styles.folderIco}
            style={swatch ? { color: swatch.folderAccent } : undefined}
          >
            ▰
          </span>
          {props.editingFolderId === folder.id ? (
            <input
              className={styles.renameInput}
              value={props.draftName}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => props.onDraftNameChange(e.target.value)}
              onBlur={() => props.onCommitRenameFolder(folder.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') props.onCommitRenameFolder(folder.id);
                if (e.key === 'Escape') props.onCancelRenameFolder();
              }}
            />
          ) : (
            <span
              className={styles.name}
              onDoubleClick={(e) => {
                e.stopPropagation();
                props.onStartRenameFolder(folder);
              }}
            >
              {folder.name}
            </span>
          )}
          <button
            type="button"
            className={styles.rowBtn}
            title="Rename Folder"
            onClick={(e) => {
              e.stopPropagation();
              props.onStartRenameFolder(folder);
            }}
          >
            ✎
          </button>
          <button
            type="button"
            className={styles.rowBtn}
            title="Delete Folder"
            onClick={(e) => {
              e.stopPropagation();
              props.onDeleteFolder(folder.id);
            }}
          >
            ×
          </button>
        </div>

        {isOpen && (
          <div className={styles.children}>
            {subFolders.map((sub) => renderFolderNode(sub, nextVisited))}
            {folderAssets.map((a) => renderAssetRow(a, swatch))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={styles.tree}>
      <div
        className={`${styles.folder} ${
          props.selectedFolderId === null ? styles.folderActive : ''
        } ${props.dropTargetId === ROOT_DROP_KEY ? styles.folderDropActive : ''}`}
        onClick={props.onSelectAndToggleRoot}
        onDragOver={(e) => props.onFolderDragOver(e, ROOT_DROP_KEY)}
        onDragLeave={() => props.onFolderDragLeave(ROOT_DROP_KEY)}
        onDrop={(e) => props.onFolderDrop(e, null)}
      >
        <span className={styles.arrow}>{props.expanded.root ? '▼' : '▶'}</span>
        <span className={styles.folderIco}>▰</span>
        <span className={styles.name}>{props.projectName}</span>
      </div>

      {props.expanded.root && (
        <div className={styles.children}>
          {sortFolders(childrenByParent.get(null) ?? [], props.sortMode).map((top) =>
            renderFolderNode(top, new Set())
          )}
          {rootAssets.map((a) => renderAssetRow(a, null))}
        </div>
      )}
    </div>
  );
}
