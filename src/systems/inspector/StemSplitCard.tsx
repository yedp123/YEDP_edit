import React, { useEffect, useState } from 'react';
import { TimelineClip } from '../../contracts';
import {
  cancelClipStemSplit,
  cancelStemModelInstall,
  getCachedStemModelStatus,
  getClipStemSplitError,
  getClipStemSplitJob,
  getStemModelInstallProgress,
  installStemModel,
  refreshStemModelStatus,
  startClipStemSplit,
  subscribeStemSplitState,
} from '../../shared';
import styles from './InspectorPanel.module.css';

interface StemSplitCardProps {
  readonly clip: TimelineClip;
  readonly compact?: boolean;
}

export function StemSplitCard({
  clip,
  compact = false,
}: StemSplitCardProps): React.ReactElement {
  const [, setTick] = useState(0);

  useEffect(() => {
    void refreshStemModelStatus();
    return subscribeStemSplitState(() => setTick((t) => t + 1));
  }, [clip.id]);

  const status = getCachedStemModelStatus();
  const installProg = getStemModelInstallProgress();
  const job = getClipStemSplitJob(clip.id);
  const error = getClipStemSplitError(clip.id);

  if (installProg) {
    return (
      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 11, color: '#93c5fd', marginBottom: 4 }}>
          {installProg.stage} ({installProg.percent}%)
        </div>
        <div style={{ height: 4, background: '#262932', borderRadius: 2, overflow: 'hidden', marginBottom: 6 }}>
          <div style={{ width: `${installProg.percent}%`, height: '100%', background: '#3b82f6' }} />
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={cancelStemModelInstall}>
          Cancel Download
        </button>
      </div>
    );
  }

  if (job) {
    return (
      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 11, color: '#93c5fd', marginBottom: 4 }}>
          {job.stage} ({job.percent}%)
        </div>
        <div style={{ height: 4, background: '#262932', borderRadius: 2, overflow: 'hidden', marginBottom: 6 }}>
          <div style={{ width: `${job.percent}%`, height: '100%', background: '#8b5cf6' }} />
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={() => cancelClipStemSplit(clip.id)}>
          Cancel Stem Split
        </button>
      </div>
    );
  }

  return (
    <div style={{ marginTop: compact ? 6 : 8 }}>
      {status && !status.installed ? (
        <button
          type="button"
          className={styles.secondaryBtn}
          style={{ width: '100%' }}
          onClick={() => void installStemModel()}
          title="Download UVR-MDX-NET Vocal Separation ONNX Model (~66 MB)"
        >
          ⬇ Install AI Stem Splitter (~66 MB)
        </button>
      ) : (
        <button
          type="button"
          className={styles.primaryBtn}
          style={{ width: '100%', marginTop: 0 }}
          onClick={() => void startClipStemSplit(clip, true)}
          title="Separate Voice onto AUDIO 01 and Background Music/Ambience onto AUDIO 02"
        >
          🎙 Split Voice &amp; Background
        </button>
      )}
      {error && (
        <div style={{ fontSize: 10, color: '#f87171', marginTop: 4 }}>
          {error}
        </div>
      )}
    </div>
  );
}
