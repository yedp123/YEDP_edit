import React from 'react';
import { MediaAsset, ticksToSeconds } from '../../contracts';
import { AssetReplacementImpact } from '../core';
import styles from './ProjectAssetsOverlays.module.css';

interface ReplaceFootageModalProps {
  readonly asset: MediaAsset;
  readonly newFileName: string;
  readonly impact: AssetReplacementImpact;
  readonly onCancel: () => void;
  readonly onConfirmReplaceOnly: () => void;
  readonly onConfirmRecalculate: () => void;
}

export function ReplaceFootageModal({
  asset,
  newFileName,
  impact,
  onCancel,
  onConfirmReplaceOnly,
  onConfirmRecalculate,
}: ReplaceFootageModalProps): React.ReactElement {
  const aiCount = impact.aiRecipes.length;

  return (
    <div data-yedp-modal="true" className={styles.modalBackdrop} onPointerDown={onCancel}>
      <div
        className={styles.modalCard}
        style={{ width: 430 }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHeader}>
          <span>Replace Footage — Impact Warning</span>
          <button type="button" className={styles.iconBtn} onClick={onCancel}>
            ×
          </button>
        </div>
        <div className={styles.modalBody}>
          <p>
            Replacing <strong>{asset.name}</strong> with <strong>{newFileName}</strong> will
            modify or clear the following timeline items:
          </p>
          <ul style={{ margin: '8px 0', paddingLeft: 18, fontSize: 11, color: '#fca5a5', lineHeight: 1.55 }}>
            {impact.shortenedClips.map((sc) => (
              <li key={sc.clipId}>
                Clip <strong>{sc.clipName}</strong> will be shortened from{' '}
                {ticksToSeconds(sc.oldDurationTicks).toFixed(2)}s to{' '}
                {ticksToSeconds(sc.newDurationTicks).toFixed(2)}s (new file is shorter)
              </li>
            ))}
            {impact.removedTransitions.length > 0 && (
              <li>
                <strong>{impact.removedTransitions.length}</strong> transition
                {impact.removedTransitions.length > 1 ? 's' : ''} will be deleted due to shortened
                clips ({impact.removedTransitions.map((t) => t.kind).join(', ')})
              </li>
            )}
            {impact.clampedTransitionsCount > 0 && (
              <li>
                <strong>{impact.clampedTransitionsCount}</strong> transition
                {impact.clampedTransitionsCount > 1 ? 's' : ''} will be shortened to fit
              </li>
            )}
            {impact.mutedAudioClipsCount > 0 && (
              <li>
                New file has no audio stream — <strong>{impact.mutedAudioClipsCount}</strong>{' '}
                linked audio clip{impact.mutedAudioClipsCount > 1 ? 's' : ''} will be muted
              </li>
            )}
            {impact.clearedAiLabels.map((lbl, i) => (
              <li key={`${lbl}-${i}`} style={{ color: '#fcd34d' }}>
                Cached/baked output cleared: <strong>{lbl}</strong>
              </li>
            ))}
          </ul>
          <p className={styles.modalHint}>
            Grades, transforms, masks, keyframes, and speed ramps are preserved. All changes are
            Undoable with Ctrl+Z.
          </p>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalBtn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={styles.modalDangerBtn} onClick={onConfirmReplaceOnly}>
            {aiCount > 0 ? 'Replace Only (Clear AI)' : 'Replace Footage'}
          </button>
          {aiCount > 0 && (
            <button
              type="button"
              className={styles.modalBtn}
              style={{
                background: '#2563eb',
                borderColor: '#3b82f6',
                color: '#fff',
                fontWeight: 600,
              }}
              onClick={onConfirmRecalculate}
            >
              Replace &amp; Recalculate AI ({aiCount})
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
