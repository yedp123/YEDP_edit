import React, { useEffect, useRef } from 'react';
import { MediaAsset } from '../../contracts';
import styles from './ProjectAssetsOverlays.module.css';

interface AssetContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly asset: MediaAsset;
  readonly selectedCount: number;
  readonly onClose: () => void;
  readonly onOpenSource: (assetId: string) => void;
  readonly onReplaceFootage: (asset: MediaAsset) => void;
  readonly onRename: (asset: MediaAsset) => void;
  readonly onReveal: (filePath: string) => void;
  readonly onRemove: () => void;
}

export function AssetContextMenu({
  x,
  y,
  asset,
  selectedCount,
  onClose,
  onOpenSource,
  onReplaceFootage,
  onRename,
  onReveal,
  onRemove,
}: AssetContextMenuProps): React.ReactElement {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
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

  const left = Math.min(x, window.innerWidth - 210);
  const top = Math.min(y, window.innerHeight - 160);

  return (
    <div
      ref={menuRef}
      className={styles.contextMenu}
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        onClick={() => {
          onOpenSource(asset.id);
          onClose();
        }}
      >
        Open in Source Preview
      </button>
      <button
        type="button"
        disabled={!window.yedpBridge}
        onClick={() => {
          onReplaceFootage(asset);
          onClose();
        }}
      >
        Replace Footage...
      </button>
      <button
        type="button"
        onClick={() => {
          onRename(asset);
          onClose();
        }}
      >
        Rename Asset
      </button>
      <button
        type="button"
        disabled={!window.yedpBridge}
        onClick={() => {
          onReveal(asset.filePath);
          onClose();
        }}
      >
        Reveal in Explorer
      </button>
      <div className={styles.contextDivider} />
      <button
        type="button"
        className={styles.contextDanger}
        onClick={() => {
          onRemove();
          onClose();
        }}
      >
        Remove from Project{selectedCount > 1 ? ` (${selectedCount})` : ''}
      </button>
    </div>
  );
}
