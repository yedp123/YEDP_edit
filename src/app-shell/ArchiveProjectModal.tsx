import React, { useEffect, useRef, useState } from 'react';
import {
  ArchiveAnalysisResult,
  ArchiveFormat,
  ArchiveProjectResult,
} from '../contracts';
import { useEditorStore } from '../shared';
import styles from './ArchiveProjectModal.module.css';

interface ArchiveProjectModalProps {
  readonly onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ArchiveProjectModal({ onClose }: ArchiveProjectModalProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const bridge = window.yedpBridge;

  const cleanTitle = project.projectName.replace(/(\.yedp)?\.json$/i, '').trim() || 'Project';
  const [archiveName, setArchiveName] = useState(`${cleanTitle} Archive`);
  const [destDir, setDestDir] = useState('');
  const [format, setFormat] = useState<ArchiveFormat>('folder');
  const [includeUnusedAssets, setIncludeUnusedAssets] = useState(true);
  const [includeCache, setIncludeCache] = useState(true);

  const [analysis, setAnalysis] = useState<ArchiveAnalysisResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ArchiveProjectResult | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void bridge.project
      .analyzeArchive({
        project,
        projectFilePath,
        options: { includeUnusedAssets, includeCache },
      })
      .then((res) => {
        if (!cancelled) setAnalysis(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [bridge, project, projectFilePath, includeUnusedAssets, includeCache]);

  useEffect(() => {
    if (!bridge) return;
    return bridge.media.onJobProgress((ev) => {
      if (ev.kind === 'archive' && ev.jobId === activeJobIdRef.current) {
        setProgressPct(ev.percent);
        setProgressStage(ev.stage);
      }
    });
  }, [bridge]);

  const handleBrowse = async (): Promise<void> => {
    if (!bridge || isRunning) return;
    const chosen = await bridge.project.chooseArchiveDir();
    if (chosen) {
      setDestDir(chosen);
      setError(null);
    }
  };

  const handleStart = async (): Promise<void> => {
    if (!bridge || !destDir || !archiveName.trim() || isRunning) return;
    const jobId = `archive_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeJobIdRef.current = jobId;
    setIsRunning(true);
    setError(null);
    setResult(null);
    setProgressPct(1);
    setProgressStage('Starting archive...');

    try {
      const res = await bridge.project.archiveProject({
        jobId,
        project,
        projectFilePath,
        options: {
          archiveName: archiveName.trim(),
          destinationParentDir: destDir,
          format,
          includeUnusedAssets,
          includeCache,
        },
      });
      setResult(res);
      setProgressPct(100);
      setProgressStage('Archive complete');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      activeJobIdRef.current = null;
      setIsRunning(false);
    }
  };

  const handleCancelJob = (): void => {
    if (bridge && activeJobIdRef.current) {
      void bridge.media.cancelJob(activeJobIdRef.current);
      setProgressStage('Cancelling...');
    }
  };

  return (
    <div className={styles.backdrop} onClick={() => !isRunning && onClose()}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h3>Archive Project (Collect Media &amp; Cache)</h3>
          <button
            type="button"
            className={styles.closeBtn}
            disabled={isRunning}
            onClick={onClose}
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Archive Name</span>
            <input
              type="text"
              className={styles.textInput}
              value={archiveName}
              disabled={isRunning}
              onChange={(e) => setArchiveName(e.target.value)}
            />
          </div>

          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Destination Folder</span>
            <div className={styles.inputRow}>
              <input
                type="text"
                className={styles.textInput}
                value={destDir}
                readOnly
                placeholder="Choose destination folder..."
              />
              <button type="button" className={styles.secondaryBtn} disabled={isRunning} onClick={handleBrowse}>
                Browse...
              </button>
            </div>
          </div>

          <div className={styles.fieldRow}>
            <span className={styles.fieldLabel}>Package Format</span>
            <div className={styles.formatGroup}>
              <button
                type="button"
                disabled={isRunning}
                className={`${styles.formatBtn} ${format === 'folder' ? styles.formatBtnActive : ''}`}
                onClick={() => setFormat('folder')}
              >
                Folder Bundle (Recommended)
              </button>
              <button
                type="button"
                disabled={isRunning}
                className={`${styles.formatBtn} ${format === 'zip' ? styles.formatBtnActive : ''}`}
                onClick={() => setFormat('zip')}
              >
                ZIP Archive (.zip)
              </button>
            </div>
          </div>

          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={includeUnusedAssets}
              disabled={isRunning}
              onChange={(e) => setIncludeUnusedAssets(e.target.checked)}
            />
            <span>Include unused Project Bin assets</span>
          </label>

          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={includeCache}
              disabled={isRunning}
              onChange={(e) => setIncludeCache(e.target.checked)}
            />
            <span>Include Media Cache (proxies, waveforms, thumbnails, audio WAVs)</span>
          </label>

          {analysis && (
            <div className={styles.summaryBox}>
              <div className={styles.summaryLine}>
                <span>Source Media ({analysis.mediaFiles} files)</span>
                <span>{formatBytes(analysis.mediaBytes)}</span>
              </div>
              <div className={styles.summaryLine}>
                <span>AI Media &amp; LUTs ({analysis.aiFiles} files)</span>
                <span>{formatBytes(analysis.aiBytes)}</span>
              </div>
              <div className={styles.summaryLine}>
                <span>Media Cache ({analysis.cacheFiles} files)</span>
                <span>{formatBytes(analysis.cacheBytes)}</span>
              </div>
              <div className={styles.summaryTotal}>
                <span>Total Archive Size</span>
                <span>{formatBytes(analysis.totalBytes)}</span>
              </div>
            </div>
          )}

          {analysis && analysis.missingFiles.length > 0 && (
            <div className={styles.warningBox}>
              <strong>{analysis.missingFiles.length} missing/offline file(s) will be skipped:</strong>
              {analysis.missingFiles.slice(0, 5).map((p) => (
                <div key={p}>{p}</div>
              ))}
            </div>
          )}

          {(isRunning || result) && (
            <div className={styles.progressWrap}>
              <div className={styles.summaryLine}>
                <span>{progressStage}</span>
                <span>{progressPct}%</span>
              </div>
              <div className={styles.progressTrack}>
                <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}

          {error && <div className={styles.errorBox}>{error}</div>}
          {result && (
            <div className={styles.summaryBox}>
              <strong>Archive created ({result.copiedFiles} files)</strong>
              <span>{result.outputPath}</span>
            </div>
          )}
        </div>

        <div className={styles.footer}>
          {result ? (
            <>
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => void bridge?.exportMedia.revealInFolder(result.outputPath)}
              >
                Reveal in Explorer
              </button>
              <button type="button" className={styles.primaryBtn} onClick={onClose}>
                Done
              </button>
            </>
          ) : isRunning ? (
            <button type="button" className={styles.secondaryBtn} onClick={handleCancelJob}>
              Cancel
            </button>
          ) : (
            <>
              <button type="button" className={styles.secondaryBtn} onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className={styles.primaryBtn}
                disabled={!bridge || !destDir || !archiveName.trim()}
                onClick={() => void handleStart()}
              >
                Create Archive
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
