import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_GRADE, TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import { findAssetById, findClipLocation } from '../core';
import {
  findPreviousVideoClip,
  isMatchableVideoClip,
  resolveReferenceTarget,
  runBatchShotMatch,
  runSingleShotMatch,
} from './shotMatchActions';
import styles from './ShotMatcherPanel.module.css';
import { AnalysisMetrics, RoiMode, SampleWindowMode } from './types';

interface ShotMatcherPanelProps {
  readonly clip: TimelineClip;
}

export function ShotMatcherPanel({ clip }: ShotMatcherPanelProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const [sampleMode, setSampleMode] = useState<SampleWindowMode>('last-3s');
  const [roiMode, setRoiMode] = useState<RoiMode>('full');
  const [isMatching, setIsMatching] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [lastMetrics, setLastMetrics] = useState<AnalysisMetrics | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const videoAssets = useMemo(
    () => project.assets.filter((a) => !a.isOffline && (a.hasVideo || a.kind === 'image')),
    [project.assets]
  );
  const videoClips = useMemo(
    () =>
      project.tracks
        .filter((t) => t.kind === 'video')
        .flatMap((t) => t.clips)
        .filter(isMatchableVideoClip),
    [project.tracks]
  );
  const prevClip = useMemo(() => findPreviousVideoClip(project, clip), [project, clip]);
  const { grade, shotMatch } = clip.params;

  const resolvedRef = useMemo(
    () => resolveReferenceTarget(project, clip, prevClip, videoAssets),
    [project, clip, prevClip, videoAssets]
  );

  const pickerValue = shotMatch.referenceClipId
    ? `clip:${shotMatch.referenceClipId}`
    : shotMatch.referenceAssetId
      ? `asset:${shotMatch.referenceAssetId}`
      : prevClip
        ? `clip:${prevClip.id}`
        : resolvedRef.asset
          ? `asset:${resolvedRef.asset.id}`
          : '';

  const handleSelectReference = (val: string): void => {
    if (val.startsWith('clip:')) {
      const refClipId = val.slice(5);
      const loc = findClipLocation(project, refClipId);
      dispatch({
        type: 'updateClipParams',
        clipId: clip.id,
        params: {
          shotMatch: { referenceClipId: refClipId, referenceAssetId: loc?.clip.assetId ?? null },
        },
      });
    } else if (val.startsWith('asset:')) {
      dispatch({
        type: 'updateClipParams',
        clipId: clip.id,
        params: {
          shotMatch: { referenceClipId: null, referenceAssetId: val.slice(6) || null },
        },
      });
    }
  };

  const handleUsePrevious = (): void => {
    if (!prevClip) return;
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { shotMatch: { referenceClipId: prevClip.id, referenceAssetId: prevClip.assetId } },
    });
  };

  const handleAutoMatchSingle = async (): Promise<void> => {
    if (!resolvedRef.asset || isMatching || !isMatchableVideoClip(clip)) return;
    const targetAsset = findAssetById(project, clip.assetId);
    if (!targetAsset) return;

    setIsMatching(true);
    setErrorMsg(null);
    try {
      const res = await runSingleShotMatch({
        refAsset: resolvedRef.asset,
        refClip: resolvedRef.refClip,
        targetAsset,
        targetClip: clip,
        sampleMode,
        roiMode,
        proxyEnabled,
      });
      if (!mountedRef.current) return;
      setLastMetrics(res.metrics);
      dispatch({
        type: 'updateClipParams',
        clipId: clip.id,
        params: {
          grade: res.grade,
          shotMatch: {
            referenceAssetId: resolvedRef.asset.id,
            referenceClipId: resolvedRef.refClip?.id ?? null,
            matchScore: res.metrics.matchScore,
          },
        },
      });
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'Shot match failed.');
      }
    } finally {
      if (mountedRef.current) setIsMatching(false);
    }
  };

  const selectedVideoClips = useMemo(() => {
    const out: TimelineClip[] = [];
    for (const id of selectedClipIds) {
      const loc = findClipLocation(project, id);
      if (loc && loc.track.kind === 'video' && isMatchableVideoClip(loc.clip)) {
        out.push(loc.clip);
      }
    }
    if (out.length > 0) return out;
    return isMatchableVideoClip(clip) ? [clip] : [];
  }, [project, selectedClipIds, clip]);

  const handleBatchMatch = async (): Promise<void> => {
    if (!resolvedRef.asset || isMatching || selectedVideoClips.length === 0) return;
    const targets = selectedVideoClips.filter((c) => c.id !== resolvedRef.refClip?.id);
    const list = targets.length > 0 ? targets : selectedVideoClips;

    setIsMatching(true);
    setErrorMsg(null);
    setBatchProgress({ done: 0, total: list.length });
    try {
      const { updates, activeMetrics } = await runBatchShotMatch({
        project,
        refAsset: resolvedRef.asset,
        refClip: resolvedRef.refClip,
        targets: list,
        activeClipId: clip.id,
        sampleMode,
        roiMode,
        proxyEnabled,
        onProgress: (done, total) => {
          if (mountedRef.current) setBatchProgress({ done, total });
        },
      });
      if (!mountedRef.current) return;
      if (activeMetrics) setLastMetrics(activeMetrics);
      if (updates.length > 0) {
        dispatch({ type: 'batchUpdateClipParams', updates });
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(err instanceof Error ? err.message : 'Batch match failed.');
      }
    } finally {
      if (mountedRef.current) {
        setIsMatching(false);
        setBatchProgress(null);
      }
    }
  };

  return (
    <>
      <CollapsibleSection
        title="Reference Shot"
        rightSlot={
          shotMatch.matchScore !== null ? (
            <span className={styles.scoreBadge}>{shotMatch.matchScore}% Matched</span>
          ) : undefined
        }
      >
        <div className={styles.matchCard}>
          <strong>Target: {clip.name}</strong>
          <p>
            Ref: {resolvedRef.refClip ? `Clip "${resolvedRef.refClip.name}"` : resolvedRef.asset?.name ?? 'None'}
          </p>
          <div className={styles.row}>
            <span>Reference</span>
            <select
              className={styles.select}
              value={pickerValue}
              onChange={(e) => handleSelectReference(e.target.value)}
            >
              <optgroup label="Timeline Clips">
                {videoClips
                  .filter((c) => c.id !== clip.id)
                  .map((c) => (
                    <option key={c.id} value={`clip:${c.id}`}>
                      Clip: {c.name}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Project Assets">
                {videoAssets.map((a) => (
                  <option key={a.id} value={`asset:${a.id}`}>
                    Asset: {a.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={!prevClip || isMatching}
            onClick={handleUsePrevious}
          >
            Use Previous Clip as Reference
          </button>
        </div>
      </CollapsibleSection>

      <CollapsibleSection title="Sampling & Match">
        <div className={styles.row}>
          <span>Sample</span>
          <select
            className={styles.select}
            value={sampleMode}
            onChange={(e) => setSampleMode(e.target.value as SampleWindowMode)}
          >
            <option value="last-frame">Last frame</option>
            <option value="last-3s">Last 3 seconds</option>
            <option value="full-clip">Full clip</option>
          </select>
        </div>
        <div className={styles.row}>
          <span>Focus</span>
          <select
            className={styles.select}
            value={roiMode}
            onChange={(e) => setRoiMode(e.target.value as RoiMode)}
          >
            <option value="full">Full frame</option>
            <option value="subject">Preserve subject</option>
            <option value="background">Match background</option>
          </select>
        </div>

        <ParamSlider
          label="Strength"
          value={grade.strength}
          min={0}
          max={100}
          step={1}
          defaultValue={DEFAULT_GRADE.strength}
          formatValue={(v) => `${v}%`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) =>
            previewCommand({ type: 'updateClipParams', clipId: clip.id, params: { grade: { strength: v } } })
          }
          onCommit={commitTransaction}
          onReset={(v) =>
            dispatch({ type: 'updateClipParams', clipId: clip.id, params: { grade: { strength: v } } })
          }
        />

        <button
          type="button"
          className={styles.primaryBtn}
          disabled={!resolvedRef.asset || isMatching || !isMatchableVideoClip(clip)}
          onClick={() => void handleAutoMatchSingle()}
        >
          {isMatching && !batchProgress ? 'Matching…' : 'Auto Match Shot'}
        </button>

        {errorMsg && <p className={styles.hint}>{errorMsg}</p>}

        {lastMetrics && (
          <div className={styles.metricsStrip}>
            <span>EV: <strong>{lastMetrics.exposureDiffEv > 0 ? `+${lastMetrics.exposureDiffEv}` : lastMetrics.exposureDiffEv}</strong></span>
            <span>Contrast: <strong>{lastMetrics.contrastDiffPct > 0 ? `+${lastMetrics.contrastDiffPct}%` : `${lastMetrics.contrastDiffPct}%`}</strong></span>
            <span>Temp: <strong>{lastMetrics.tempDiffK > 0 ? `+${lastMetrics.tempDiffK}K` : `${lastMetrics.tempDiffK}K`}</strong></span>
            <span>Balance: <strong>{lastMetrics.balanceLabel}</strong></span>
          </div>
        )}
      </CollapsibleSection>

      <CollapsibleSection title="Batch Match" subtitle={`${selectedVideoClips.length} selected`}>
        <p className={styles.hint}>
          Shift/Ctrl-click clips on the timeline, pick 1 Master Reference above, and match as one Undoable batch.
        </p>
        <button
          type="button"
          className={styles.primaryBtn}
          disabled={!resolvedRef.asset || isMatching || selectedVideoClips.length === 0}
          onClick={() => void handleBatchMatch()}
        >
          {batchProgress
            ? `Matching ${batchProgress.done}/${batchProgress.total}…`
            : `Match Selected Clips (${selectedVideoClips.length})`}
        </button>
        {batchProgress && (
          <div className={styles.progressWrap}>
            <div className={styles.progressTrack}>
              <div
                className={styles.progressFill}
                style={{ width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}
      </CollapsibleSection>
    </>
  );
}
