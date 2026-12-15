import React, { useState } from 'react';
import { MediaAsset, ProjectFolder } from '../../contracts';
import {
  YEDP_ASSETS_MIME,
  YEDP_ASSET_SINGLE_MIME,
  YEDP_FOLDER_MIME,
  computeRangeSelection,
} from '../../shared';
import { EditorCommand } from '../core';
import { resolveDraggedSelection } from './projectAssetsHelpers';

export function useProjectAssetTreeActions(opts: {
  readonly folders: readonly ProjectFolder[];
  readonly selectedFolderId: string | null;
  readonly setSelectedFolderId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly selectedAssetIds: readonly string[];
  readonly setSelectedAssetIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  readonly anchorAssetId: string | null;
  readonly setAnchorAssetId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly visibleAssetIds: readonly string[];
  readonly setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  readonly setDraggingFolderId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly selectAsset: (id: string | null) => void;
  readonly dispatch: (cmd: EditorCommand) => void;
}) {
  const {
    folders, selectedFolderId, setSelectedFolderId, selectedAssetIds, setSelectedAssetIds,
    anchorAssetId, setAnchorAssetId, visibleAssetIds, setExpanded, setDraggingFolderId,
    selectAsset, dispatch,
  } = opts;

  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const handleCreateFolder = (parentOverride?: string | null): void => {
    const parentId = parentOverride !== undefined ? parentOverride : selectedFolderId;
    const id = `folder-${Date.now()}`;
    dispatch({
      type: 'createFolder',
      folderId: id,
      name: `New Folder ${folders.length + 1}`,
      parentId,
    });
    setExpanded((prev) => ({
      ...prev,
      root: true,
      ...(parentId ? { [parentId]: true } : {}),
      [id]: true,
    }));
    setSelectedFolderId(id);
  };

  const handleFolderDragStart = (e: React.DragEvent<HTMLDivElement>, folder: ProjectFolder): void => {
    e.stopPropagation();
    setDraggingFolderId(folder.id);
    e.dataTransfer.setData(YEDP_FOLDER_MIME, folder.id);
    e.dataTransfer.effectAllowed = 'move';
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

  const startRenameAsset = (asset: MediaAsset): void => {
    setEditingFolderId(null);
    setEditingAssetId(asset.id);
    setDraftName(asset.name);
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

  return {
    editingFolderId, setEditingFolderId, editingAssetId, setEditingAssetId,
    draftName, setDraftName, handleCreateFolder, handleFolderDragStart,
    handleDeleteFolder, handleAssetClick, handleAssetDragStart,
    startRenameFolder, startRenameAsset, commitRenameFolder, commitRenameAsset,
  };
}
