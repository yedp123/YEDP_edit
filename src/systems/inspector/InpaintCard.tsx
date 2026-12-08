import React, { useEffect, useState } from 'react';
import { ClipMaskLayer, TimelineClip } from '../../contracts';
import {
  cancelClipInpaint,
  getCachedInpaintModelStatus,
  getClipInpaintError,
  getClipInpaintJob,
  getInpaintInstallProgress,
  installInpaintModel,
  refreshInpaintModelStatus,
  startClipInpaintClean,
  subscribeInpaintState,
  useEditorStore,
} from '../../shared';
import styles from './InspectorPanel.module.css';

interface InpaintCardProps {
  readonly clip: TimelineClip;
  readonly activeMask: ClipMaskLayer | null;
}

export function InpaintCard({ clip, activeMask }: InpaintCardProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  const [, setTick] = useState(0);

  useEffect(() => {
    void refreshInpaintModelStatus();
    return subscribeInpaintState(() => setTick((t) => t + 1));
  }, []);

  if (clip.title || clip.isAdjustment) return null;

  const status = getCachedInpaintModelStatus();
  const installJob = getInpaintInstallProgress();
  const clipJob = getClipInpaintJob(clip.id);
  const err = getClipInpaintError(clip.id);

  const cleanVariant = (clip.upscaledVariants ?? []).find((v) => v.mode === 'inpaint-clean');
  const isCleanActive = cleanVariant ? clip.assetId === cleanVariant.assetId : false;
  const origAssetId = clip.originalAssetId ?? clip.assetId;
  const maskReady =
    activeMask &&
    activeMask.shape !== 'none' &&
    (activeMask.shape === 'rectangle' ||
      activeMask.shape === 'ellipse' ||
      (activeMask.closed !== false && activeMask.points.length >= 3));

  const toggleVariant = (toClean: boolean): void => {
    if (!cleanVariant) return;
    dispatch({
      type: 'swapClipAssetVariant',
      clipId: clip.id,
      targetAssetId: toClean ? cleanVariant.assetId : origAssetId,
      ...(toClean ? { sourceInTicks: 0 } : {}),
      ...(activeMask
        ? { maskToggle: { maskId: activeMask.id, enabled: !toClean } }
        : {}),
    });
  };

  return (
    <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <div className={styles.row} style={{ marginBottom: 6 }}>
        <span>AI Region Cleanup (LaMa)</span>
        {cleanVariant && (
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className={!isCleanActive ? styles.primaryBtn : styles.secondaryBtn}
              style={{ marginTop: 0, padding: '2px 7px', fontSize: 10 }}
              onClick={() => toggleVariant(false)}
            >
              Original
            </button>
            <button
              type="button"
              className={isCleanActive ? styles.primaryBtn : styles.secondaryBtn}
              style={{ marginTop: 0, padding: '2px 7px', fontSize: 10 }}
              onClick={() => toggleVariant(true)}
            >
              Cleaned
            </button>
          </div>
        )}
      </div>

      {!status?.installed ? (
        <button
          type="button"
          className={styles.secondaryBtn}
          style={{ width: '100%' }}
          disabled={Boolean(installJob)}
          onClick={() => void installInpaintModel()}
        >
          {installJob
            ? `Downloading LaMa Model (${installJob.percent}%)...`
            : '⬇ Download LaMa AI Model (~200MB)'}
        </button>
      ) : clipJob ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontSize: 11, color: '#93c5fd' }}>
            {clipJob.stage} ({clipJob.percent}%)
          </div>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => cancelClipInpaint(clip.id)}
          >
            Cancel Cleanup
          </button>
        </div>
      ) : (
        <button
          type="button"
          className={styles.primaryBtn}
          style={{ width: '100%', marginTop: 0 }}
          disabled={!maskReady}
          title={
            maskReady
              ? 'Erase watermark, blemish, or object inside active mask'
              : 'Add and close a mask shape first'
          }
          onClick={() => {
            if (activeMask) void startClipInpaintClean(clip, activeMask);
          }}
        >
          ✨ Clean / Erase Masked Region
        </button>
      )}

      {err && <div style={{ marginTop: 4, fontSize: 10, color: '#f87171' }}>{err}</div>}
    </div>
  );
}
