import React, { useEffect, useState } from 'react';
import { ProjectFolder } from '../../contracts';
import {
  extractDroppedFilePaths,
  importMediaPaths,
  isInternalAssetDrag,
  isInternalFolderDrag,
  parseDraggedAssetIds,
  parseDraggedFolderId,
} from '../../shared';
import { EditorCommand, isFolderDescendant } from '../core';
import { ROOT_DROP_KEY } from './FolderTreeRows';

export function useProjectAssetsImportDrop(opts: {
  readonly projectFilePath: string | null;
  readonly folders: readonly ProjectFolder[];
  readonly selectedFolderId: string | null;
  readonly draggingFolderId: string | null;
  readonly setDraggingFolderId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly dispatch: (cmd: EditorCommand) => void;
  readonly selectAsset: (id: string | null) => void;
  readonly setSelectedAssetIds: React.Dispatch<React.SetStateAction<readonly string[]>>;
  readonly setAnchorAssetId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}): {
  readonly isDragOver: boolean;
  readonly setIsDragOver: React.Dispatch<React.SetStateAction<boolean>>;
  readonly dropTargetId: string | null;
  readonly setDropTargetId: React.Dispatch<React.SetStateAction<string | null>>;
  readonly statusMsg: string | null;
  readonly handleImportClick: () => Promise<void>;
  readonly handlePanelDrop: (e: React.DragEvent<HTMLElement>) => Promise<void>;
  readonly handleFolderDragOver: (e: React.DragEvent<HTMLDivElement>, targetKey: string) => void;
  readonly handleFolderDrop: (
    e: React.DragEvent<HTMLDivElement>,
    targetFolderId: string | null
  ) => Promise<void>;
} {
  const {
    projectFilePath, folders, selectedFolderId, draggingFolderId, setDraggingFolderId,
    dispatch, selectAsset, setSelectedAssetIds, setAnchorAssetId, setExpanded,
  } = opts;

  const [isDragOver, setIsDragOver] = useState(false);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    const bridge = window.yedpBridge;
    if (!bridge) return;
    return bridge.media.onJobProgress((ev) => {
      setStatusMsg(ev.percent >= 100 ? null : `${ev.stage} (${ev.percent}%)`);
    });
  }, []);

  const runImport = async (paths: readonly string[], folderId: string | null): Promise<void> => {
    if (paths.length === 0) return;
    setStatusMsg(`Importing ${paths.length} file(s)...`);
    try {
      const added = await importMediaPaths({ filePaths: paths, folderId, projectFilePath, dispatch });
      if (folderId !== null) setExpanded((prev) => ({ ...prev, root: true, [folderId]: true }));
      if (added.length > 0) {
        const addedIds = added.map((a) => a.id);
        setSelectedAssetIds(addedIds);
        setAnchorAssetId(addedIds[0] ?? null);
        selectAsset(addedIds[0] ?? null);
      }
      setStatusMsg(null);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportClick = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    if (!bridge) return;
    const paths = await bridge.media.openImportDialog();
    await runImport(paths, selectedFolderId);
  };

  const handlePanelDrop = async (e: React.DragEvent<HTMLElement>): Promise<void> => {
    e.preventDefault();
    setIsDragOver(false);
    setDropTargetId(null);
    if (isInternalAssetDrag(e.dataTransfer) || isInternalFolderDrag(e.dataTransfer)) return;
    const paths = extractDroppedFilePaths(e.dataTransfer);
    await runImport(paths, selectedFolderId);
  };

  const isValidFolderMoveTarget = (folderId: string, targetFolderId: string | null): boolean => {
    const dragged = folders.find((f) => f.id === folderId);
    if (!dragged || dragged.parentId === targetFolderId) return false;
    return !isFolderDescendant(folders, folderId, targetFolderId);
  };

  const handleFolderDragOver = (e: React.DragEvent<HTMLDivElement>, targetKey: string): void => {
    const targetFolderId = targetKey === ROOT_DROP_KEY ? null : targetKey;
    if (isInternalFolderDrag(e.dataTransfer) || draggingFolderId) {
      e.stopPropagation();
      if (draggingFolderId && !isValidFolderMoveTarget(draggingFolderId, targetFolderId)) {
        e.dataTransfer.dropEffect = 'none';
        if (dropTargetId === targetKey) setDropTargetId(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropTargetId(targetKey);
      setIsDragOver(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = isInternalAssetDrag(e.dataTransfer) ? 'move' : 'copy';
    setDropTargetId(targetKey);
    setIsDragOver(false);
  };

  const handleFolderDrop = async (
    e: React.DragEvent<HTMLDivElement>,
    targetFolderId: string | null
  ): Promise<void> => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetId(null);
    setIsDragOver(false);

    if (isInternalFolderDrag(e.dataTransfer) || draggingFolderId) {
      const folderId = parseDraggedFolderId(e.dataTransfer) ?? draggingFolderId;
      setDraggingFolderId(null);
      if (folderId && isValidFolderMoveTarget(folderId, targetFolderId)) {
        dispatch({ type: 'moveFolder', folderId, targetParentId: targetFolderId });
        setExpanded((prev) => ({
          ...prev,
          root: true,
          ...(targetFolderId !== null ? { [targetFolderId]: true } : {}),
        }));
      }
      return;
    }

    if (isInternalAssetDrag(e.dataTransfer)) {
      const assetIds = parseDraggedAssetIds(e.dataTransfer);
      for (const assetId of assetIds) {
        dispatch({ type: 'moveAssetToFolder', assetId, folderId: targetFolderId });
      }
      setExpanded((prev) => ({
        ...prev,
        root: true,
        ...(targetFolderId !== null ? { [targetFolderId]: true } : {}),
      }));
      return;
    }

    const paths = extractDroppedFilePaths(e.dataTransfer);
    await runImport(paths, targetFolderId);
  };

  return {
    isDragOver, setIsDragOver, dropTargetId, setDropTargetId, statusMsg,
    handleImportClick, handlePanelDrop, handleFolderDragOver, handleFolderDrop,
  };
}
