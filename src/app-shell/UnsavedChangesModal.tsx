import React, { useState } from 'react';
import { useEditorStore } from '../shared';
import styles from './CacheSettingsModal.module.css';
import { saveProjectToDisk } from './projectFileActions';
import { useUnsavedGuardStore } from './unsavedGuard';

export function UnsavedChangesModal(): React.ReactElement | null {
  const projectName = useEditorStore((s) => s.project.projectName);
  const pendingAction = useUnsavedGuardStore((s) => s.pendingAction);
  const noticeMessage = useUnsavedGuardStore((s) => s.noticeMessage);
  const setPendingAction = useUnsavedGuardStore((s) => s.setPendingAction);
  const setNoticeMessage = useUnsavedGuardStore((s) => s.setNoticeMessage);
  const [saving, setSaving] = useState(false);

  if (noticeMessage) {
    return (
      <div data-yedp-modal="true" className={styles.backdrop} onPointerDown={() => setNoticeMessage(null)}>
        <div className={styles.modal} style={{ width: 420 }} onPointerDown={(e) => e.stopPropagation()}>
          <div className={styles.header}>
            <span>Notice</span>
            <button type="button" className={styles.closeBtn} onClick={() => setNoticeMessage(null)}>
              ×
            </button>
          </div>
          <div className={styles.body}>
            <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5, color: '#cfd3dc' }}>
              {noticeMessage}
            </div>
          </div>
          <div className={styles.footer}>
            <div style={{ flex: 1 }} />
            <button type="button" className={styles.primaryBtn} onClick={() => setNoticeMessage(null)}>
              OK
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!pendingAction) return null;

  const handleSaveAndContinue = async (): Promise<void> => {
    setSaving(true);
    try {
      const ok = await saveProjectToDisk(false);
      if (ok) {
        const action = pendingAction;
        setPendingAction(null);
        await action();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDiscardAndContinue = (): void => {
    const action = pendingAction;
    setPendingAction(null);
    void window.yedpBridge?.project.clearAutosave().catch(() => {});
    void action();
  };

  return (
    <div data-yedp-modal="true" className={styles.backdrop} onPointerDown={() => !saving && setPendingAction(null)}>
      <div className={styles.modal} style={{ width: 430 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <span>Unsaved Changes</span>
          <button
            type="button"
            className={styles.closeBtn}
            disabled={saving}
            onClick={() => setPendingAction(null)}
          >
            ×
          </button>
        </div>
        <div className={styles.body}>
          <div style={{ lineHeight: 1.5, color: '#cfd3dc' }}>
            Save changes to <strong>{projectName}</strong> before continuing? Unsaved edits will be lost
            if you choose Don&apos;t Save.
          </div>
        </div>
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.btn}
            disabled={saving}
            onClick={() => setPendingAction(null)}
          >
            Cancel
          </button>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className={styles.btn}
            disabled={saving}
            onClick={handleDiscardAndContinue}
          >
            Don&apos;t Save
          </button>
          <button
            type="button"
            className={styles.primaryBtn}
            disabled={saving}
            onClick={() => void handleSaveAndContinue()}
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
