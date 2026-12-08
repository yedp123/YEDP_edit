import React from 'react';
import styles from './ProjectAssetsOverlays.module.css';

interface RemoveAssetsModalProps {
  readonly assetCount: number;
  readonly clipCount: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function RemoveAssetsModal({
  assetCount,
  clipCount,
  onCancel,
  onConfirm,
}: RemoveAssetsModalProps): React.ReactElement | null {
  if (assetCount === 0) return null;

  return (
    <div data-yedp-modal="true" className={styles.modalBackdrop} onPointerDown={onCancel}>
      <div className={styles.modalCard} onPointerDown={(e) => e.stopPropagation()}>
        <div className={styles.modalHeader}>
          <span>Remove from Project</span>
          <button type="button" className={styles.iconBtn} onClick={onCancel}>
            ×
          </button>
        </div>
        <div className={styles.modalBody}>
          <p>
            <strong>{assetCount}</strong> selected asset{assetCount > 1 ? 's are' : ' is'} used by{' '}
            <strong>{clipCount}</strong> clip{clipCount > 1 ? 's' : ''} on the timeline.
          </p>
          <p className={styles.modalHint}>
            Removing from the project will also delete those timeline clips (Undoable with Ctrl+Z).
            Original files on your drive will <strong>NOT</strong> be deleted or modified.
          </p>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalBtn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={styles.modalDangerBtn} onClick={onConfirm}>
            Remove from Project
          </button>
        </div>
      </div>
    </div>
  );
}
