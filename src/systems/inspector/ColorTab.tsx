import React, { useEffect, useRef, useState } from 'react';
import { TITLE_SYNTHETIC_ASSET_ID, TimelineClip } from '../../contracts';
import { useEditorStore } from '../../shared';
import { computeAutoBalanceGrade } from '../color-grade';
import { findAssetById } from '../core';
import { sampleClipFrames } from '../shot-matcher';
import { GradeClipboardSection } from './GradeClipboardSection';
import { GradeControlsSection } from './GradeControlsSection';
import { VideoScopeCard } from './VideoScopeCard';
import styles from './InspectorPanel.module.css';

interface TabProps {
  readonly clip: TimelineClip;
}

export function ColorTab({ clip }: TabProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const dispatch = useEditorStore((s) => s.dispatch);
  const [isBalancing, setIsBalancing] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isSynthetic =
    Boolean(clip.title) ||
    Boolean(clip.isAdjustment) ||
    clip.assetId === TITLE_SYNTHETIC_ASSET_ID;

  const handleAutoBalance = async (): Promise<void> => {
    if (isBalancing || isSynthetic) return;
    const asset = findAssetById(project, clip.assetId);
    if (!asset || asset.isOffline) return;

    setIsBalancing(true);
    try {
      const frames = await sampleClipFrames(asset, {
        windowMode: 'full-clip',
        isReference: false,
        clip,
        proxyEnabled,
      });
      if (!mountedRef.current || frames.length === 0) return;
      const totalBytes = frames.reduce((acc, f) => acc + f.data.length, 0);
      const merged = new Uint8ClampedArray(totalBytes);
      let offset = 0;
      for (const f of frames) {
        merged.set(f.data, offset);
        offset += f.data.length;
      }
      const gradePatch = computeAutoBalanceGrade(merged);
      if (Object.keys(gradePatch).length > 0) {
        dispatch({
          type: 'updateClipParams',
          clipId: clip.id,
          params: { grade: gradePatch },
        });
      }
    } catch {
      // Offline or undecodable media skipped cleanly
    } finally {
      if (mountedRef.current) setIsBalancing(false);
    }
  };

  return (
    <>
      <VideoScopeCard />
      <GradeClipboardSection clip={clip} />
      <GradeControlsSection clip={clip} />
      <div className={styles.section}>
        <div className={styles.sectionHead}>Auto</div>
        <button
          type="button"
          className={styles.primaryBtn}
          disabled={isBalancing || isSynthetic}
          onClick={() => void handleAutoBalance()}
        >
          {isBalancing ? 'Analyzing Frame…' : 'Auto Balance'}
        </button>
      </div>
    </>
  );
}
