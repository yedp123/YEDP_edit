import React, { useMemo, useState } from 'react';
import { MediaAsset, ProjectFolder } from '../../contracts';
import {
  YEDP_ASSETS_MIME,
  YEDP_ASSET_SINGLE_MIME,
  computeRangeSelection,
  isInternalAssetDrag,
  isTextEditingTarget,
  useEditorStore,
} from '../../shared';
import { AssetContextMenu } from './AssetContextMenu';
import { FolderTreeRows } from './FolderTreeRows';
import { relinkMissingAsset } from './mediaImportService';
import { computeVisibleAssetIds, resolveDraggedSelection } from './projectAssetsHelpers';
import styles from './ProjectAssetsPanel.module.css';
import { RemoveAssetsModal } from './RemoveAssetsModal';
import { useProjectAssetDeletion } from './useProjectAssetDeletion';
import { useProjectAssetsImportDrop } from './useProjectAssetsImportDrop';

export function ProjectAssetsPanel(): React.ReactElement {
  const projectName = useEditorStore((s) => s.project.projectName);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const folders = useEditorStore((s) => s.project.folders);
  const assets = useEditorStore((s) => s.project.assets);
  const tracks = useEditorStore((s) => s.project.tracks);
  const selectAsset = useEditorStore((s) => s.selectAsset);
  const openAssetPreview = useEditorStore((s) => s.openAssetPreview);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    root: true,
    'folder-shots': true,
    'folder-audio': true,
  });
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedAssetIds, setSelectedAssetIds] = useState<readonly string[]>([]);
  const [anchorAssetId, setAnchorAssetId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const {
    pendingRemoveIds,
    pendingClipCount,
    requestRemoveAssets,
    executeRemoveAssets,
    cancelRemove,
    contextMenu,
    setContextMenu,
  } = useProjectAssetDeletion({ tracks, dispatch, setSelectedAssetIds, selectAsset });

  const {
    isDragOver,
    setIsDragOver,
    dropTargetId,
    setDropTargetId,
    statusMsg,
    handleImportClick,
    handlePanelDrop,
    handleFolderDragOver,
    handleFolderDrop,
  } = useProjectAssetsImportDrop({
    projectFilePath,
    selectedFolderId,
    dispatch,
    selectAsset,
    setSelectedAssetIds,
    setAnchorAssetId,
    setExpanded,
  });

  const query = search.trim().toLowerCase();
  const filteredAssets = useMemo(() => {
    if (!query) return assets;
    return assets.filter((a) => {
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
  }, [assets, query]);

  const visibleAssetIds = useMemo(
    () => computeVisibleAssetIds({ folders, filteredAssets, expanded, query }),
    [expanded, filteredAssets, folders, query]
  );

  const handleCreateFolder = (): void => {
    const id = `folder-${Date.now()}`;
    dispatch({
      type: 'createFolder',
      folderId: id,
      name: `New Folder ${folders.length + 1}`,
      parentId: null,
    });
    setExpanded((prev) => ({ ...prev, root: true, [id]: true }));
    setSelectedFolderId(id);
  };

  const handleDeleteFolder = (folderId: string): void => {
    dispatch({ type: 'deleteFolder', folderId });
    if (selectedFolderId === folderId) setSelectedFolderId(null);
  };

  const handleAssetClick = (e: React.MouseEvent<HTMLDivElement>, assetId: string): void => {
    if (e.shiftKey) {
      const next = computeRangeSelection(visibleAssetIds, anchorAssetId, assetId);
      setSelectedAssetIds(next);
      selectAsset(assetId);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const exists = selectedAssetIds.includes(assetId);
      const next = exists
        ? selectedAssetIds.filter((id) => id !== assetId)
        : [...selectedAssetIds, assetId];
      setSelectedAssetIds(next);
      setAnchorAssetId(assetId);
      selectAsset(next[next.length - 1] ?? null);
      return;
    }
    setSelectedAssetIds([assetId]);
    setAnchorAssetId(assetId);
    selectAsset(assetId);
  };

  const handleAssetDragStart = (e: React.DragEvent<HTMLDivElement>, asset: MediaAsset): void => {
    const dragIds = resolveDraggedSelection(selectedAssetIds, visibleAssetIds, asset.id);
    if (!selectedAssetIds.includes(asset.id)) {
      setSelectedAssetIds(dragIds);
      setAnchorAssetId(asset.id);
      selectAsset(asset.id);
    }

    e.dataTransfer.setData(YEDP_ASSETS_MIME, JSON.stringify(dragIds));
    e.dataTransfer.setData(YEDP_ASSET_SINGLE_MIME, dragIds[0] ?? asset.id);
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const startRenameFolder = (folder: ProjectFolder): void => {
    setEditingAssetId(null);
    setEditingFolderId(folder.id);
    setDraftName(folder.name);
  };

  const commitRenameFolder = (folderId: string): void => {
    const trimmed = draftName.trim();
    if (trimmed) dispatch({ type: 'renameFolder', folderId, name: trimmed });
    setEditingFolderId(null);
  };

  const commitRenameAsset = (assetId: string): void => {
    const trimmed = draftName.trim();
    if (trimmed) dispatch({ type: 'renameAsset', assetId, name: trimmed });
    setEditingAssetId(null);
  };

  return (
    <aside
      tabIndex={-1}
      className={`${styles.panel} ${isDragOver ? styles.dropActive : ''}`}
      onKeyDown={(e) => {
        if (isTextEditingTarget(e.target)) return;
        if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAssetIds.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          requestRemoveAssets(selectedAssetIds);
        }
      }}
      onDragOver={(e) => {
        if (!isInternalAssetDrag(e.dataTransfer)) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => void handlePanelDrop(e)}
    >
      <div className={styles.header}>
        <span>Project</span>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.iconBtn}
            title="Import Media"
            onClick={() => void handleImportClick()}
          >
            ⇪
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Create Folder"
            onClick={handleCreateFolder}
          >
            ＋
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={selectedAssetIds.length === 0}
            title="Remove Selected from Project (Delete)"
            onClick={() => requestRemoveAssets(selectedAssetIds)}
          >
            🗑
          </button>
        </div>
      </div>

      <div className={styles.searchWrap}>
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Filter assets..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <FolderTreeRows
        projectName={projectName}
        projectFilePath={projectFilePath}
        folders={folders}
        filteredAssets={filteredAssets}
        expanded={expanded}
        query={query}
        selectedFolderId={selectedFolderId}
        selectedAssetIds={selectedAssetIds}
        dropTargetId={dropTargetId}
        editingFolderId={editingFolderId}
        editingAssetId={editingAssetId}
        draftName={draftName}
        onSelectAndToggleRoot={() => {
          setSelectedFolderId(null);
          setExpanded((prev) => ({ ...prev, root: !prev.root }));
        }}
        onSelectAndToggleFolder={(id) => {
          setSelectedFolderId(id);
          setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
        }}
        onStartRenameFolder={startRenameFolder}
        onDraftNameChange={setDraftName}
        onCommitRenameFolder={commitRenameFolder}
        onCancelRenameFolder={() => setEditingFolderId(null)}
        onDeleteFolder={handleDeleteFolder}
        onFolderDragOver={handleFolderDragOver}
        onFolderDragLeave={(key) => setDropTargetId((prev) => (prev === key ? null : prev))}
        onFolderDrop={(e, id) => void handleFolderDrop(e, id)}
        onAssetClick={handleAssetClick}
        onAssetDoubleClick={(id) => openAssetPreview(id)}
        onAssetContextMenu={(e, asset) => {
          e.preventDefault();
          if (!selectedAssetIds.includes(asset.id)) {
            setSelectedAssetIds([asset.id]);
            setAnchorAssetId(asset.id);
            selectAsset(asset.id);
          }
          setContextMenu({ x: e.clientX, y: e.clientY, asset });
        }}
        onCommitRenameAsset={commitRenameAsset}
        onCancelRenameAsset={() => setEditingAssetId(null)}
        onAssetDragStart={handleAssetDragStart}
        onRelinkAsset={(asset) => void relinkMissingAsset({ asset, projectFilePath, dispatch })}
      />

      {contextMenu && (
        <AssetContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          asset={contextMenu.asset}
          selectedCount={selectedAssetIds.includes(contextMenu.asset.id) ? selectedAssetIds.length : 1}
          onClose={() => setContextMenu(null)}
          onOpenSource={(id) => openAssetPreview(id)}
          onReplaceFootage={(asset) => void relinkMissingAsset({ asset, projectFilePath, dispatch })}
          onRename={(asset) => {
            setEditingFolderId(null);
            setEditingAssetId(asset.id);
            setDraftName(asset.name);
          }}
          onReveal={(filePath) => void window.yedpBridge?.exportMedia.revealInFolder(filePath)}
          onRemove={() => {
            const ids = selectedAssetIds.includes(contextMenu.asset.id)
              ? selectedAssetIds
              : [contextMenu.asset.id];
            requestRemoveAssets(ids);
          }}
        />
      )}

      <RemoveAssetsModal
        assetCount={pendingRemoveIds.length}
        clipCount={pendingClipCount}
        onCancel={cancelRemove}
        onConfirm={() => executeRemoveAssets(pendingRemoveIds)}
      />

      {statusMsg && <div className={styles.statusBar}>{statusMsg}</div>}
    </aside>
  );
}
