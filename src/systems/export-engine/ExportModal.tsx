import React, { useEffect, useRef, useState } from 'react';
import { ExportCodec, ExportProgressEvent, GpuEncoderStatus, formatTimecode } from '../../contracts';
import { useEditorStore } from '../../shared';
import { getTimelineDurationTicks } from '../core';
import styles from './ExportModal.module.css';
import {
  FPS_PRESETS,
  RESOLUTION_PRESETS,
  ResolutionPresetId,
  formatEta,
  replaceOutputExtension,
} from './exportPresets';
import { ExportSettingsFields } from './ExportSettingsFields';
import { BatchQueuePanel } from './BatchQueuePanel';
import { runSingleExportJob } from './singleExportRunner';

interface ExportModalProps {
  readonly onClose: () => void;
}

export function ExportModal({ onClose }: ExportModalProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const bridge = window.yedpBridge;

  const [gpu, setGpu] = useState<GpuEncoderStatus | null>(null);
  const [resPreset, setResPreset] = useState<ResolutionPresetId>('1080p');
  const [customW, setCustomW] = useState(project.sequence.width);
  const [customH, setCustomH] = useState(project.sequence.height);
  const [fpsIdx, setFpsIdx] = useState(0);
  const [codec, setCodec] = useState<ExportCodec>('h264');
  const [crf, setCrf] = useState(18);
  const [audioBitrate, setAudioBitrate] = useState<192 | 320>(320);
  const inPointTicks = project.sequence.inPointTicks ?? null;
  const outPointTicks = project.sequence.outPointTicks ?? null;
  const hasInOutRange =
    inPointTicks !== null && outPointTicks !== null && outPointTicks > inPointTicks;
  const [exportRange, setExportRange] = useState<'full' | 'inout'>(
    hasInOutRange ? 'inout' : 'full'
  );
  const [outputPath, setOutputPath] = useState('');

  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [batchRunning, setBatchRunning] = useState(false);
  const [progress, setProgress] = useState<ExportProgressEvent | null>(null);
  const [finishedPath, setFinishedPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelFlagRef = useRef(false);

  const isExporting = activeJobId !== null || batchRunning;
  const timelineDuration = getTimelineDurationTicks(project);

  useEffect(() => {
    if (!bridge) return;
    void bridge.exportMedia.getGpuStatus().then(setGpu);
    return bridge.exportMedia.onProgress((ev) => setProgress(ev));
  }, [bridge]);

  const handleCodecChange = (nextCodec: ExportCodec): void => {
    setCodec(nextCodec);
    if (outputPath) setOutputPath(replaceOutputExtension(outputPath, nextCodec));
  };

  const handleChooseOutput = async (): Promise<string | null> => {
    if (!bridge) return null;
    const safeBase = project.projectName.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Export';
    const chosen = await bridge.exportMedia.chooseOutputPath(safeBase, codec);
    if (chosen) setOutputPath(chosen);
    return chosen;
  };

  const handleStartExport = async (): Promise<void> => {
    if (!bridge || isExporting) return;
    setErrorMsg(null);
    setFinishedPath(null);

    let targetPath = outputPath;
    if (!targetPath) {
      const picked = await handleChooseOutput();
      if (!picked) return;
      targetPath = picked;
    }

    const presetObj = RESOLUTION_PRESETS.find((r) => r.id === resPreset) ?? RESOLUTION_PRESETS[0]!;
    const width = resPreset === 'custom' ? customW : presetObj.width;
    const height = resPreset === 'custom' ? customH : presetObj.height;
    const fps = FPS_PRESETS[fpsIdx]?.fps ?? project.sequence.fps;
    const jobId = `export-${Date.now()}`;
    cancelFlagRef.current = false;
    setActiveJobId(jobId);
    setProgress({
      jobId,
      stage: 'Preparing export...',
      percent: 1,
      currentFrame: 0,
      totalFrames: 1,
      etaSeconds: null,
    });

    const rangeStartTicks =
      exportRange === 'inout' && hasInOutRange ? inPointTicks : undefined;
    const rangeEndTicks =
      exportRange === 'inout' && hasInOutRange ? outPointTicks : undefined;

    try {
      const res = await runSingleExportJob({
        jobId,
        project,
        projectFilePath,
        outputPath: targetPath,
        width,
        height,
        fps,
        codec,
        crf,
        audioBitrate,
        rangeStartTicks,
        rangeEndTicks,
        onProgress: setProgress,
        isCancelled: () => cancelFlagRef.current,
      });

      if (res.ok && res.outputPath) {
        setFinishedPath(res.outputPath);
      } else if (res.cancelled) {
        setProgress(null);
        setErrorMsg('Export cancelled. Partial files cleaned up.');
      } else {
        setErrorMsg(res.error ?? 'Export failed.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed unexpectedly.');
    } finally {
      setActiveJobId(null);
    }
  };

  return (
    <div data-yedp-modal="true" className={styles.backdrop} onPointerDown={() => !isExporting && onClose()}>
      <div className={styles.modal} onPointerDown={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <div className={styles.row}>
            <span>Export Sequence</span>
            <button
              type="button"
              className={`${styles.btn} ${mode === 'single' ? styles.primaryBtn : ''}`}
              disabled={isExporting}
              onClick={() => setMode('single')}
            >
              Single
            </button>
            <button
              type="button"
              className={`${styles.btn} ${mode === 'batch' ? styles.primaryBtn : ''}`}
              disabled={isExporting}
              onClick={() => setMode('batch')}
            >
              Batch Queue
            </button>
          </div>
          <div className={styles.row}>
            {gpu && (
              <span className={styles.gpuBadge}>
                {gpu.hasNvenc ? `NVENC GPU • ${gpu.gpuName}` : `CPU x264 • ${gpu.gpuName}`}
              </span>
            )}
            <button
              type="button"
              className={styles.closeBtn}
              disabled={isExporting}
              onClick={onClose}
              title="Close"
            >
              ×
            </button>
          </div>
        </div>

        {mode === 'batch' ? (
          <BatchQueuePanel
            project={project}
            projectFilePath={projectFilePath}
            rangeStartTicks={exportRange === 'inout' && hasInOutRange ? inPointTicks : undefined}
            rangeEndTicks={exportRange === 'inout' && hasInOutRange ? outPointTicks : undefined}
            timelineDuration={timelineDuration}
            isRunning={batchRunning}
            onRunningChange={setBatchRunning}
            onClose={onClose}
          />
        ) : (
          <>
            <div className={styles.body}>
          <ExportSettingsFields
            isExporting={isExporting}
            codec={codec}
            fpsIdx={fpsIdx}
            resPreset={resPreset}
            customW={customW}
            customH={customH}
            crf={crf}
            audioBitrate={audioBitrate}
            exportRange={exportRange}
            hasInOutRange={hasInOutRange}
            inOutLabel={
              hasInOutRange
                ? `${formatTimecode(inPointTicks, project.sequence.fps)} – ${formatTimecode(outPointTicks, project.sequence.fps)}`
                : ''
            }
            outputPath={outputPath}
            canBrowse={Boolean(bridge)}
            onCodecChange={handleCodecChange}
            onFpsIdxChange={setFpsIdx}
            onResPresetChange={setResPreset}
            onCustomWChange={setCustomW}
            onCustomHChange={setCustomH}
            onCrfChange={setCrf}
            onAudioBitrateChange={setAudioBitrate}
            onExportRangeChange={setExportRange}
            onBrowseOutput={() => void handleChooseOutput()}
          />

          {progress && (isExporting || finishedPath) && (
            <div className={styles.progressCard}>
              <div className={styles.meterTrack}>
                <div className={styles.meterFill} style={{ width: `${progress.percent}%` }} />
              </div>
              <div className={styles.progressMeta}>
                <span>
                  {progress.stage} • {progress.percent}% (Frame {progress.currentFrame} /{' '}
                  {progress.totalFrames})
                </span>
                <span>{formatEta(progress.etaSeconds)}</span>
              </div>
            </div>
          )}

          {errorMsg && <div className={styles.errorBox}>{errorMsg}</div>}

          {finishedPath && (
            <div className={styles.successBox}>
              <span>Export saved cleanly.</span>
              <button
                type="button"
                className={styles.btn}
                onClick={() => void bridge?.exportMedia.revealInFolder(finishedPath)}
              >
                Reveal in Explorer
              </button>
            </div>
          )}
        </div>

        <div className={styles.footer}>
          <span className={styles.label}>Full-resolution original media (bypasses scrub proxies)</span>
          <div className={styles.row}>
            {isExporting ? (
              <button
                type="button"
                className={`${styles.btn} ${styles.dangerBtn}`}
                onClick={() => {
                  cancelFlagRef.current = true;
                  if (activeJobId) void bridge?.exportMedia.cancelExport(activeJobId);
                }}
              >
                Cancel Export
              </button>
            ) : (
              <>
                <button type="button" className={styles.btn} onClick={onClose}>
                  Close
                </button>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.primaryBtn}`}
                  disabled={!bridge || timelineDuration <= 0}
                  onClick={() => void handleStartExport()}
                >
                  Start Export
                </button>
              </>
            )}
          </div>
        </div>
          </>
        )}
      </div>
    </div>
  );
}
