import React from 'react';
import { AutosaveSnapshot } from '../contracts';
import styles from './CacheSettingsModal.module.css';

interface AutosaveRecoveryModalProps {
  readonly snapshot: AutosaveSnapshot | null;
  readonly onRestore: () => void;
  readonly onDiscard: () => void;
}

export function AutosaveRecoveryModal({
  snapshot,
  onRestore,
  onDiscard,
}: AutosaveRecoveryModalProps): React.ReactElement | null {
  if (!snapshot) return null;

  const savedTime = new Date(snapshot.savedAtIso).toLocaleString();

  return (
    <div data-yedp-modal="true" className={styles.backdrop}>
      <div className={styles.modal} style={{ width: 440 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <span>Recover Unsaved Session</span>
          <button type="button" className={styles.closeBtn} onClick={onDiscard}>
            ×
          </button>
        </div>
        <div className={styles.body}>
          <div style={{ lineHeight: 1.5, color: '#cfd3dc' }}>
            An unsaved recovery snapshot was found for{' '}
            <strong>{snapshot.projectName}</strong> (saved {savedTime}).
            <br />
            Would you like to restore your previous editing session?
          </div>
        </div>
        <div className={styles.footer}>
          <button type="button" className={styles.btn} onClick={onDiscard}>
            Discard
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" className={styles.primaryBtn} onClick={onRestore}>
            Restore Unsaved Session
          </button>
        </div>
      </div>
    </div>
  );
}
