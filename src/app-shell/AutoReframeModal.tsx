import React, { useState } from 'react';
import { useEditorStore } from '../shared';
import { AUTO_REFRAME_PRESETS, AutoReframePreset, buildAutoReframeUpdates } from '../systems/shot-matcher';
import modalStyles from './CacheSettingsModal.module.css';
import styles from './SequenceSettingsModal.module.css';

interface AutoReframeModalProps {
  readonly onClose: () => void;
}

export function AutoReframeModal({ onClose }: AutoReframeModalProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [presetId, setPresetId] = useState<AutoReframePreset['id']>('9:16');
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedPreset =
    AUTO_REFRAME_PRESETS.find((p) => p.id === presetId) ?? AUTO_REFRAME_PRESETS[0]!;

  const handleApply = async (): Promise<void> => {
    if (running) return;
    setRunning(true);
    setErrorMsg(null);
    setProgressText('Analyzing clips...');
    try {
      const clipUpdates = await buildAutoReframeUpdates({
        project,
        targetWidth: selectedPreset.width,
        targetHeight: selectedPreset.height,
        proxyEnabled,
        onProgress: (done, total) => {
          setProgressText(`Analyzing clip ${Math.min(done + 1, Math.max(1, total))} of ${total}...`);
        },
      });
      dispatch({
        type: 'autoReframeSequence',
        width: selectedPreset.width,
        height: selectedPreset.height,
        clipUpdates,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Auto-reframe failed.');
      setRunning(false);
    }
  };

  return (
    <div
      data-yedp-modal="true"
      className={modalStyles.backdrop}
      onPointerDown={() => !running && onClose()}
    >
      <div className={modalStyles.modal} onPointerDown={(e) => e.stopPropagation()}>
        <div className={modalStyles.header}>
          <span>Smart Auto-Reframe Sequence</span>
          <button
            type="button"
            className={modalStyles.closeBtn}
            disabled={running}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className={modalStyles.body}>
          <div className={modalStyles.hint}>
            Current sequence: {project.sequence.width}×{project.sequence.height}. Converts video clips
            to Fill, tracks subject centroids with dead-zone smoothing, and scales Titles safely in
            1 Undoable step.
          </div>

          <div className={styles.field}>
            <label htmlFor="reframe-preset">Target Aspect Ratio</label>
            <select
              id="reframe-preset"
              className={styles.select}
              value={presetId}
              disabled={running}
              onChange={(e) => setPresetId(e.target.value as AutoReframePreset['id'])}
            >
              {AUTO_REFRAME_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {running && (
            <div className={modalStyles.hint} style={{ color: '#93c5fd' }}>
              {progressText || 'Reframing...'}
            </div>
          )}
          {errorMsg && (
            <div className={modalStyles.hint} style={{ color: '#f87171' }}>
              {errorMsg}
            </div>
          )}
        </div>

        <div className={modalStyles.footer}>
          <button type="button" className={modalStyles.btn} disabled={running} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`${modalStyles.btn} ${modalStyles.primaryBtn}`}
            disabled={running}
            onClick={() => void handleApply()}
          >
            {running ? 'Reframing...' : 'Auto-Reframe Sequence'}
          </button>
        </div>
      </div>
    </div>
  );
}
