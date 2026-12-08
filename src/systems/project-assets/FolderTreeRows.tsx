import React from 'react';
import { MediaAsset, ProjectFolder } from '../../contracts';
import { AssetPosterThumb } from './AssetPosterThumb';
import styles from './ProjectAssetsPanel.module.css';

export const ROOT_DROP_KEY = '__root__';

export interface FolderTreeRowsProps {
  readonly projectName: string;
  readonly projectFilePath: string | null;
  readonly folders: readonly ProjectFolder[];
  readonly filteredAssets: readonly MediaAsset[];
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly query: string;
  readonly selectedFolderId: string | null;
  readonly selectedAssetIds: readonly string[];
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
  const rootAssets = props.filteredAssets.filter((a) => a.folderId === null);
  const selectedSet = new Set(props.selectedAssetIds);

  const renderAssetRow = (asset: MediaAsset): React.ReactElement => (
    <div
      key={asset.id}
      draggable={!asset.isOffline && props.editingAssetId !== asset.id}
      onDragStart={(e) => props.onAssetDragStart(e, asset)}
      onClick={(e) => props.onAssetClick(e, asset.id)}
      onDoubleClick={() => props.onAssetDoubleClick(asset.id)}
      onContextMenu={(e) => props.onAssetContextMenu(e, asset)}
      className={`${styles.file} ${selectedSet.has(asset.id) ? styles.fileActive : ''} ${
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
          {props.folders.map((folder) => {
            const isOpen = Boolean(props.expanded[folder.id] || props.query.length > 0);
            const folderAssets = props.filteredAssets.filter((a) => a.folderId === folder.id);
            return (
              <div key={folder.id}>
                <div
                  className={`${styles.folder} ${
                    props.selectedFolderId === folder.id ? styles.folderActive : ''
                  } ${props.dropTargetId === folder.id ? styles.folderDropActive : ''}`}
                  onClick={() => props.onSelectAndToggleFolder(folder.id)}
                  onDragOver={(e) => props.onFolderDragOver(e, folder.id)}
                  onDragLeave={() => props.onFolderDragLeave(folder.id)}
                  onDrop={(e) => props.onFolderDrop(e, folder.id)}
                >
                  <span className={styles.arrow}>{isOpen ? '▼' : '▶'}</span>
                  <span className={styles.folderIco}>▰</span>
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

                {isOpen && <div className={styles.children}>{folderAssets.map(renderAssetRow)}</div>}
              </div>
            );
          })}
          {rootAssets.map(renderAssetRow)}
        </div>
      )}
    </div>
  );
}
