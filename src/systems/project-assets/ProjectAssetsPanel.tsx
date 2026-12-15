import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectFolder } from '../../contracts';
import {
  isInternalAssetDrag,
  isInternalFolderDrag,
  isTextEditingTarget,
  useEditorStore,
} from '../../shared';
import { AssetContextMenu } from './AssetContextMenu';
import { FolderContextMenu } from './FolderContextMenu';
import { FolderTreeRows } from './FolderTreeRows';
import {
  PendingAssetReplacement,
  commitAssetReplacement,
  prepareAssetReplacement,
} from './mediaImportService';
import {
  AssetSortMode,
  computeVisibleAssetIds,
  filterAssetsByQuery,
} from './projectAssetsHelpers';
import { ProjectAssetsHeader } from './ProjectAssetsHeader';
import styles from './ProjectAssetsPanel.module.css';
import { RemoveAssetsModal } from './RemoveAssetsModal';
import { ReplaceFootageModal } from './ReplaceFootageModal';
import { useProjectAssetDeletion } from './useProjectAssetDeletion';
import { useProjectAssetTreeActions } from './useProjectAssetTreeActions';
import { useProjectAssetsImportDrop } from './useProjectAssetsImportDrop';

export function ProjectAssetsPanel(): React.ReactElement {
  const projectName = useEditorStore((s) => s.project.projectName);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const folders = useEditorStore((s) => s.project.folders);
  const assets = useEditorStore((s) => s.project.assets);
  const tracks = useEditorStore((s) => s.project.tracks);
  const selectAsset = useEditorStore((s) => s.selectAsset);
  const openAssetPreview = useEditorStore((s) => s.openAssetPreview);
  const revealAssetRequest = useEditorStore((s) => s.revealAssetRequest);
  const dispatch = useEditorStore((s) => s.dispatch);

  const panelRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    root: true,
    'folder-shots': true,
    'folder-audio': true,
  });
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedAssetIds, setSelectedAssetIds] = useState<readonly string[]>([]);
  const [anchorAssetId, setAnchorAssetId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<AssetSortMode>('added');
  const [pendingReplace, setPendingReplace] = useState<PendingAssetReplacement | null>(null);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [folderMenu, setFolderMenu] = useState<{
    readonly x: number;
    readonly y: number;
    readonly folder: ProjectFolder;
  } | null>(null);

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
    folders,
    selectedFolderId,
    draggingFolderId,
    setDraggingFolderId,
    dispatch,
    selectAsset,
    setSelectedAssetIds,
    setAnchorAssetId,
    setExpanded,
  });

  const query = search.trim().toLowerCase();
  const filteredAssets = useMemo(() => filterAssetsByQuery(assets, query), [assets, query]);

  const visibleAssetIds = useMemo(
    () => computeVisibleAssetIds({ folders, filteredAssets, expanded, query, sortMode }),
    [expanded, filteredAssets, folders, query, sortMode]
  );

  useEffect(() => {
    if (!revealAssetRequest) return;
    const target = assets.find((a) => a.id === revealAssetRequest.assetId);
    if (!target) return;
    const expandPatch: Record<string, boolean> = { root: true };
    let cur = target.folderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      expandPatch[cur] = true;
      cur = folders.find((f) => f.id === cur)?.parentId ?? null;
    }
    setExpanded((prev) => ({ ...prev, ...expandPatch }));
    if (search.trim()) setSearch('');
    setSelectedAssetIds([target.id]);
    setAnchorAssetId(target.id);
    selectAsset(target.id);
    requestAnimationFrame(() => {
      const row = panelRef.current?.querySelector(`[data-asset-id="${target.id}"]`);
      if (row && typeof (row as HTMLElement).scrollIntoView === 'function') {
        (row as HTMLElement).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }, [revealAssetRequest, assets, folders, search, selectAsset]);

  const startReplaceAsset = (asset: (typeof assets)[number]): void => {
    void prepareAssetReplacement({ asset, projectFilePath, dispatch }).then((pending) => {
      if (pending) setPendingReplace(pending);
    });
  };

  const {
    editingFolderId, setEditingFolderId, editingAssetId, setEditingAssetId,
    draftName, setDraftName, handleCreateFolder, handleFolderDragStart,
    handleDeleteFolder, handleAssetClick, handleAssetDragStart,
    startRenameFolder, startRenameAsset, commitRenameFolder, commitRenameAsset,
  } = useProjectAssetTreeActions({
    folders, selectedFolderId, setSelectedFolderId, selectedAssetIds, setSelectedAssetIds,
    anchorAssetId, setAnchorAssetId, visibleAssetIds, setExpanded, setDraggingFolderId,
    selectAsset, dispatch,
  });

  return (
    <aside
      ref={panelRef}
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
        if (!isInternalAssetDrag(e.dataTransfer) && !isInternalFolderDrag(e.dataTransfer)) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => void handlePanelDrop(e)}
    >
      <ProjectAssetsHeader
        selectedCount={selectedAssetIds.length}
        search={search}
        sortMode={sortMode}
        onImportClick={() => void handleImportClick()}
        onCreateFolder={() => handleCreateFolder()}
        onRemoveSelected={() => requestRemoveAssets(selectedAssetIds)}
        onSearchChange={setSearch}
        onSortChange={setSortMode}
      />

      <FolderTreeRows
        projectName={projectName}
        projectFilePath={projectFilePath}
        folders={folders}
        filteredAssets={filteredAssets}
        expanded={expanded}
        query={query}
        sortMode={sortMode}
        selectedFolderId={selectedFolderId}
        selectedAssetIds={selectedAssetIds}
        draggingFolderId={draggingFolderId}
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
        onFolderDragStart={handleFolderDragStart}
        onFolderDragEnd={() => {
          setDraggingFolderId(null);
          setDropTargetId(null);
        }}
        onFolderContextMenu={(e, folder) => {
          e.preventDefault();
          e.stopPropagation();
          setSelectedFolderId(folder.id);
          setFolderMenu({ x: e.clientX, y: e.clientY, folder });
        }}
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
        onRelinkAsset={startReplaceAsset}
      />

      {contextMenu && (
        <AssetContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          asset={contextMenu.asset}
          selectedCount={selectedAssetIds.includes(contextMenu.asset.id) ? selectedAssetIds.length : 1}
          onClose={() => setContextMenu(null)}
          onOpenSource={(id) => openAssetPreview(id)}
          onReplaceFootage={startReplaceAsset}
          onRename={(asset) => startRenameAsset(asset)}
          onReveal={(filePath) => void window.yedpBridge?.exportMedia.revealInFolder(filePath)}
          onRemove={() => {
            const ids = selectedAssetIds.includes(contextMenu.asset.id)
              ? selectedAssetIds
              : [contextMenu.asset.id];
            requestRemoveAssets(ids);
          }}
        />
      )}

      {folderMenu && (
        <FolderContextMenu
          x={folderMenu.x}
          y={folderMenu.y}
          folder={folderMenu.folder}
          onClose={() => setFolderMenu(null)}
          onSetColor={(folderId, color) => dispatch({ type: 'setFolderColor', folderId, color })}
          onCreateSubfolder={(parentId) => handleCreateFolder(parentId)}
          onMoveToRoot={(folderId) =>
            dispatch({ type: 'moveFolder', folderId, targetParentId: null })
          }
          onRename={startRenameFolder}
          onDelete={handleDeleteFolder}
        />
      )}

      <RemoveAssetsModal
        assetCount={pendingRemoveIds.length}
        clipCount={pendingClipCount}
        onCancel={cancelRemove}
        onConfirm={() => executeRemoveAssets(pendingRemoveIds)}
      />

      {pendingReplace && (
        <ReplaceFootageModal
          asset={pendingReplace.asset}
          newFileName={pendingReplace.probe.name}
          impact={pendingReplace.impact}
          onCancel={() => setPendingReplace(null)}
          onConfirmReplaceOnly={() => {
            const p = pendingReplace;
            setPendingReplace(null);
            void commitAssetReplacement({
              ...p,
              projectFilePath,
              dispatch,
              recalculateAi: false,
            });
          }}
          onConfirmRecalculate={() => {
            const p = pendingReplace;
            setPendingReplace(null);
            void commitAssetReplacement({
              ...p,
              projectFilePath,
              dispatch,
              recalculateAi: true,
            });
          }}
        />
      )}

      {statusMsg && <div className={styles.statusBar}>{statusMsg}</div>}
    </aside>
  );
}
