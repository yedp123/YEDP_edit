import React, { useEffect, useState } from 'react';
import { TimelineClip } from '../../contracts';
import {
  cancelAiMaskInstall,
  cancelClipAiMask,
  getAiMaskInstallProgress,
  getCachedAiMaskModelStatus,
  getClipAiMaskError,
  getClipAiMaskJob,
  installAiMaskModel,
  refreshAiMaskModelStatus,
  startClipAiMask,
  subscribeAiMaskState,
  useEditorStore,
} from '../../shared';
import { findAssetById } from '../core';
import styles from './AiMaskCard.module.css';

interface AiMaskCardProps {
  readonly clip: TimelineClip;
}

export function AiMaskCard({ clip }: AiMaskCardProps): React.ReactElement | null {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [, setTick] = useState(0);
  useEffect(() => {
    void refreshAiMaskModelStatus();
    return subscribeAiMaskState(() => setTick((t) => t + 1));
  }, []);

  const asset = findAssetById(project, clip.assetId);
  if (!asset || !asset.hasVideo || asset.kind !== 'video') {
    return null;
  }

  const status = getCachedAiMaskModelStatus();
  const installJob = getAiMaskInstallProgress();
  const job = getClipAiMaskJob(clip.id);
  const error = getClipAiMaskError(clip.id);
  const isMock = asset.isOffline || asset.filePath.startsWith('mock://');
  const hasMatte = Boolean(clip.params.mask.aiMattePath);
  const matteEnabled = Boolean(clip.params.mask.aiMatteEnabled);

  const toggleMatte = (enabled: boolean): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { mask: { aiMatteEnabled: enabled } },
    });
  };

  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span>AI Isolate Subject</span>
        {hasMatte && (
          <span className={styles.badge}>
            {matteEnabled ? (clip.params.mask.invert ? 'Background' : 'Subject') : 'Bypassed'}
          </span>
        )}
      </div>

      {status && !status.installed ? (
        installJob ? (
          <div className={styles.progressWrap}>
            <div className={styles.progressHead}>
              <span>
                {installJob.stage} {installJob.detail ? `(${installJob.detail})` : ''}
              </span>
              <button
                type="button"
                className={styles.cancelBtn}
                onClick={cancelAiMaskInstall}
              >
                Cancel
              </button>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${installJob.percent}%` }} />
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={styles.btn}
            onClick={() => void installAiMaskModel()}
          >
            Download AI Matting Model (RVM ~15 MB)
          </button>
        )
      ) : (
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
            disabled={Boolean(job) || isMock}
            onClick={() => startClipAiMask(clip, asset, projectFilePath)}
            title="Run Robust Video Matting (RVM) to isolate subject alpha matte"
          >
            {hasMatte ? 'Regenerate Subject Matte' : 'Generate Subject Matte'}
          </button>
        </div>
      )}

      {job && (
        <div className={styles.progressWrap}>
          <div className={styles.progressHead}>
            <span>
              {job.stage} {job.detail ? `(${job.detail})` : ''} ({job.percent}%)
            </span>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={() => cancelClipAiMask(clip.id)}
            >
              Cancel
            </button>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${job.percent}%` }} />
          </div>
        </div>
      )}

      {hasMatte && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={matteEnabled}
            onChange={(e) => toggleMatte(e.target.checked)}
          />
          <span>Enable AI Subject Matte</span>
        </label>
      )}

      {isMock && <div className={styles.hint}>Import real video media to run AI Auto-Mask.</div>}
      {error && <div className={styles.error}>{error}</div>}
    </div>
  );
}
