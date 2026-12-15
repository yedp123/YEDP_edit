import React, { useEffect, useState } from 'react';
import { CacheInfo } from '../contracts';
import {
  clearThumbnailSpriteCache,
  setCacheGenerationSuspended,
  useEditorStore,
} from '../shared';
import {
  audioPlaybackSync,
  decoderPool,
  transportClock,
  webAudioRamPlayer,
} from '../systems/playback-engine';
import { clearWaveformPeakCache } from '../systems/timeline-ui';
import styles from './CacheSettingsModal.module.css';

const GB = 1024 * 1024 * 1024;
const SIZE_OPTIONS: readonly { readonly label: string; readonly bytes: number }[] = [
  { label: '1 GB', bytes: 1 * GB },
  { label: '2 GB', bytes: 2 * GB },
  { label: '5 GB (Default)', bytes: 5 * GB },
  { label: '10 GB', bytes: 10 * GB },
  { label: '25 GB', bytes: 25 * GB },
  { label: '50 GB', bytes: 50 * GB },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < GB) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / GB).toFixed(2)} GB`;
}

interface CacheSettingsModalProps {
  readonly onClose: () => void;
}

export function CacheSettingsModal({ onClose }: CacheSettingsModalProps): React.ReactElement {
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const dispatchSilentMetadata = useEditorStore((s) => s.dispatchSilentMetadata);

  const [info, setInfo] = useState<CacheInfo | null>(null);
  const [notice, setNotice] = useState<string>('');
  const [isPurging, setIsPurging] = useState(false);
  const bridge = window.yedpBridge;

  useEffect(() => {
    if (!bridge) return;
    void bridge.cache.getInfo(projectFilePath).then(setInfo);
    return () => {
      setCacheGenerationSuspended(false);
    };
  }, [bridge, projectFilePath]);

  const handleClose = (): void => {
    if (isPurging) return;
    setCacheGenerationSuspended(false);
    onClose();
  };

  const handleBrowseFolder = async (): Promise<void> => {
    if (!bridge || isPurging) return;
    const chosen = await bridge.cache.chooseDirectory();
    if (!chosen) return;
    const updated = await bridge.cache.updateSettings({ customCacheDir: chosen }, projectFilePath);
    setInfo(updated);
    setNotice('Updated cache directory.');
  };

  const handleResetFolder = async (): Promise<void> => {
    if (!bridge || isPurging) return;
    const updated = await bridge.cache.updateSettings({ customCacheDir: null }, projectFilePath);
    setInfo(updated);
    setNotice('Reverted to default cache folder.');
  };

  const handleMaxSizeChange = async (bytes: number): Promise<void> => {
    if (!bridge || isPurging) return;
    const updated = await bridge.cache.updateSettings({ maxSizeBytes: bytes }, projectFilePath);
    setInfo(updated);
    setNotice('Cache size limit saved.');
  };

  const handleAutoProxyToggle = async (checked: boolean): Promise<void> => {
    if (!bridge || isPurging) return;
    const updated = await bridge.cache.updateSettings(
      { autoProxyOnImport: checked },
      projectFilePath
    );
    setInfo(updated);
  };

  const handlePurge = async (): Promise<void> => {
    if (!bridge || isPurging) return;
    setIsPurging(true);
    setNotice('Purging cached media...');
    setCacheGenerationSuspended(true);
    try {
      transportClock.pause();
      decoderPool.dispose();
      audioPlaybackSync.dispose();
      webAudioRamPlayer.clearCache();
      clearThumbnailSpriteCache();
      clearWaveformPeakCache();

      const res = await bridge.cache.purge(projectFilePath);
      dispatchSilentMetadata({
        type: 'clearProjectCachePaths',
        cacheRoot: res.info.activeCacheRoot,
      });
      setInfo(res.info);
      setNotice(`Purged ${formatBytes(res.freedBytes)} of cache. AI_Media/ files preserved.`);
    } catch (err) {
      setCacheGenerationSuspended(false);
      setNotice(err instanceof Error ? err.message : 'Cache purge failed.');
    } finally {
      setIsPurging(false);
    }
  };

  const pct =
    info && info.maxSizeBytes > 0
      ? Math.min(100, Math.round((info.usedBytes / info.maxSizeBytes) * 100))
      : 0;

  return (
    <div data-yedp-modal="true" className={styles.backdrop} onPointerDown={handleClose}>
      <div className={styles.modal} onPointerDown={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <span>Media Cache &amp; Proxy Settings</span>
          <button
            type="button"
            className={styles.closeBtn}
            disabled={isPurging}
            onClick={handleClose}
            title="Close"
          >
            ×
          </button>
        </div>

        <div className={styles.body}>
          <div className={styles.field}>
            <span className={styles.label}>Cache Folder Location</span>
            <div className={styles.pathRow}>
              <div className={styles.pathBox} title={info?.activeCacheRoot ?? ''}>
                {info?.activeCacheRoot ?? 'Loading...'}
              </div>
              <button
                type="button"
                className={styles.btn}
                disabled={isPurging}
                onClick={() => void handleBrowseFolder()}
              >
                Browse...
              </button>
              {info?.customCacheDir && (
                <button
                  type="button"
                  className={styles.btn}
                  disabled={isPurging}
                  onClick={() => void handleResetFolder()}
                >
                  Default
                </button>
              )}
            </div>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>Maximum Cache Disk Size (Auto-Prunes Oldest Files)</span>
            <select
              className={styles.select}
              disabled={isPurging}
              value={info?.maxSizeBytes ?? 5 * GB}
              onChange={(e) => void handleMaxSizeChange(Number(e.target.value))}
            >
              {SIZE_OPTIONS.map((opt) => (
                <option key={opt.bytes} value={opt.bytes}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              disabled={isPurging}
              checked={info?.autoProxyOnImport ?? true}
              onChange={(e) => void handleAutoProxyToggle(e.target.checked)}
            />
            <span>Automatically pre-cache 720p scrub proxies &amp; RAM audio on media import</span>
          </label>

          <div className={styles.field}>
            <span className={styles.label}>Current Cache Usage</span>
            <div className={styles.meterTrack}>
              <div className={styles.meterFill} style={{ width: `${pct}%` }} />
            </div>
            <div className={styles.usageMeta}>
              <span>
                {info ? `${formatBytes(info.usedBytes)} / ${formatBytes(info.maxSizeBytes)}` : '—'}
              </span>
              <span>{info ? `${info.fileCount} cached file(s)` : ''}</span>
            </div>
            <div className={styles.notice} style={{ marginTop: 4 }}>
              Only regenerable proxies, thumbnails, waveforms &amp; RAM audio are purged. Project AI_Media/ renders are preserved.
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <span className={styles.notice}>{notice}</span>
          <div className={styles.pathRow}>
            <button
              type="button"
              disabled={isPurging}
              className={`${styles.btn} ${styles.dangerBtn}`}
              onClick={() => void handlePurge()}
            >
              {isPurging ? 'Purging...' : 'Purge Cache'}
            </button>
            <button type="button" disabled={isPurging} className={styles.btn} onClick={handleClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
