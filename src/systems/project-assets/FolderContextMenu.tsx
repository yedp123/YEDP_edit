import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FolderColorId, ProjectFolder } from '../../contracts';
import { FOLDER_COLOR_SWATCHES } from './folderColorPalette';
import styles from './ProjectAssetsOverlays.module.css';

interface FolderContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly folder: ProjectFolder;
  readonly onClose: () => void;
  readonly onSetColor: (folderId: string, color: FolderColorId) => void;
  readonly onCreateSubfolder: (parentId: string) => void;
  readonly onMoveToRoot: (folderId: string) => void;
  readonly onRename: (folder: ProjectFolder) => void;
  readonly onDelete: (folderId: string) => void;
}

export function FolderContextMenu({
  x,
  y,
  folder,
  onClose,
  onSetColor,
  onCreateSubfolder,
  onMoveToRoot,
  onRename,
  onDelete,
}: FolderContextMenuProps): React.ReactElement {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    });
  }, [x, y, folder.id]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const activeColor: FolderColorId = folder.color ?? 'none';

  return (
    <div
      ref={menuRef}
      className={styles.contextMenu}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className={styles.colorRow} title="Folder Color Label">
        <button
          type="button"
          className={`${styles.colorDot} ${activeColor === 'none' ? styles.colorDotActive : ''}`}
          style={{ background: '#2e323b', color: '#9ca3af' }}
          title="No Color"
          onClick={() => {
            onSetColor(folder.id, 'none');
            onClose();
          }}
        >
          ×
        </button>
        {FOLDER_COLOR_SWATCHES.map((sw) => (
          <button
            key={sw.id}
            type="button"
            className={`${styles.colorDot} ${activeColor === sw.id ? styles.colorDotActive : ''}`}
            style={{ background: sw.folderAccent }}
            title={sw.label}
            onClick={() => {
              onSetColor(folder.id, sw.id);
              onClose();
            }}
          />
        ))}
      </div>
      <div className={styles.contextDivider} />
      <button
        type="button"
        onClick={() => {
          onCreateSubfolder(folder.id);
          onClose();
        }}
      >
        New Subfolder
      </button>
      {folder.parentId !== null && (
        <button
          type="button"
          onClick={() => {
            onMoveToRoot(folder.id);
            onClose();
          }}
        >
          Move to Project Root
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onRename(folder);
          onClose();
        }}
      >
        Rename Folder
      </button>
      <div className={styles.contextDivider} />
      <button
        type="button"
        className={styles.contextDanger}
        onClick={() => {
          onDelete(folder.id);
          onClose();
        }}
      >
        Delete Folder
      </button>
    </div>
  );
}
