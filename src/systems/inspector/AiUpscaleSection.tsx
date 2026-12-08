import React, { useEffect, useState } from 'react';
import { TimelineClip, UpscaleMode } from '../../contracts';
import {
  cancelClipUpscale,
  getCachedUpscalerStatus,
  getClipUpscaleError,
  getClipUpscaleJob,
  getUpscalerInstallProgress,
  installUpscalerBinary,
  refreshUpscalerStatus,
  startClipUpscale,
  subscribeUpscaleState,
  useEditorStore,
} from '../../shared';
import { findAssetById } from '../core';
import styles from './AiUpscaleSection.module.css';

interface AiUpscaleSectionProps {
  readonly clip: TimelineClip;
}

export function AiUpscaleSection({ clip }: AiUpscaleSectionProps): React.ReactElement | null {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [, setTick] = useState(0);
  useEffect(() => {
    void refreshUpscalerStatus();
    return subscribeUpscaleState(() => setTick((t) => t + 1));
  }, []);

  const originalAssetId = clip.originalAssetId ?? clip.assetId;
  const origAsset = findAssetById(project, originalAssetId);
  const currentAsset = findAssetById(project, clip.assetId);
  if (!origAsset || !origAsset.hasVideo || origAsset.kind !== 'video') {
    return null;
  }

  const status = getCachedUpscalerStatus();
  const installJob = getUpscalerInstallProgress();
  const job = getClipUpscaleJob(clip.id);
  const error = getClipUpscaleError(clip.id);
  const variants = (clip.upscaledVariants ?? []).filter(
    (v) => v.mode === '2x-fast' || v.mode === '2x-hq' || v.mode === '4x-hq'
  );
  const isMock = origAsset.isOffline || origAsset.filePath.startsWith('mock://');

  const triggerUpscale = (mode: UpscaleMode): void => {
    startClipUpscale(clip, origAsset, mode, projectFilePath);
  };

  const swapToAsset = (targetAssetId: string): void => {
    if (clip.assetId === targetAssetId) return;
    dispatch({
      type: 'swapClipAssetVariant',
      clipId: clip.id,
      targetAssetId,
    });
  };

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <span>AI Upscale Clip</span>
        {currentAsset && (
          <span className={styles.badge}>
            {currentAsset.width}×{currentAsset.height}
          </span>
        )}
      </div>

      {status && !status.installed ? (
        installJob ? (
          <div className={styles.progressWrap}>
            <div className={styles.progressHead}>
              <span>{installJob.stage}</span>
              <span>{installJob.percent}%</span>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${installJob.percent}%` }} />
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={styles.btn}
            onClick={() => void installUpscalerBinary()}
          >
            Download Free AI Upscaler (NCNN-Vulkan)
          </button>
        )
      ) : (
        <div className={styles.modeRow}>
          <button
            type="button"
            className={styles.btn}
            disabled={Boolean(job) || isMock}
            onClick={() => triggerUpscale('2x-fast')}
            title="Fast video-consistent 2x AI upscale (realesr-animevideov3)"
          >
            2x Fast
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={Boolean(job) || isMock}
            onClick={() => triggerUpscale('2x-hq')}
            title="High-detail 2x AI upscale (realesrgan-x4plus + Lanczos)"
          >
            2x HQ
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={Boolean(job) || isMock}
            onClick={() => triggerUpscale('4x-hq')}
            title="4x AI upscale (realesr-animevideov3)"
          >
            4x
          </button>
        </div>
      )}

      {job && (
        <div className={styles.progressWrap}>
          <div className={styles.progressHead}>
            <span>
              {job.stage} {job.detail ? `(${job.detail})` : ''}
            </span>
            <button
              type="button"
              className={styles.cancelBtn}
              onClick={() => cancelClipUpscale(clip.id)}
            >
              Cancel
            </button>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${job.percent}%` }} />
          </div>
        </div>
      )}

      {variants.length > 0 && (
        <div className={styles.variantRow}>
          <button
            type="button"
            className={`${styles.btn} ${clip.assetId === originalAssetId ? styles.btnActive : ''}`}
            onClick={() => swapToAsset(originalAssetId)}
          >
            Original
          </button>
          {variants.map((v) => (
            <button
              key={v.assetId}
              type="button"
              className={`${styles.btn} ${clip.assetId === v.assetId ? styles.btnActive : ''}`}
              onClick={() => swapToAsset(v.assetId)}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      {isMock && <div className={styles.hint}>Import real video media to run AI Upscale.</div>}
      {error && <div className={styles.error}>{error}</div>}
    </div>
  );
}
