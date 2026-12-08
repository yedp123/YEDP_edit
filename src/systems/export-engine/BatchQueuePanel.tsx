import React, { useRef, useState } from 'react';
import { ProjectState, Ticks } from '../../contracts';
import {
  BATCH_EXPORT_PRESETS,
  BatchPresetId,
  BatchQueueItem,
  deriveBatchOutputPath,
  runBatchExportQueue,
} from './batchExportRunner';
import styles from './ExportModal.module.css';

interface BatchQueuePanelProps {
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly rangeStartTicks?: Ticks;
  readonly rangeEndTicks?: Ticks;
  readonly timelineDuration: Ticks;
  readonly isRunning: boolean;
  readonly onRunningChange: (running: boolean) => void;
  readonly onClose: () => void;
}

export function BatchQueuePanel({
  project,
  projectFilePath,
  rangeStartTicks,
  rangeEndTicks,
  timelineDuration,
  isRunning,
  onRunningChange,
  onClose,
}: BatchQueuePanelProps): React.ReactElement {
  const bridge = window.yedpBridge;
  const [selectedPresets, setSelectedPresets] = useState<Set<BatchPresetId>>(
    () => new Set<BatchPresetId>(['1080p-h264', 'wav'])
  );
  const [basePath, setBasePath] = useState('');
  const [items, setItems] = useState<BatchQueueItem[]>([]);

  const allCancelledRef = useRef(false);
  const cancelledItemsRef = useRef(new Set<string>());
  const activeJobRef = useRef<{ jobId: string | null; itemId: string | null }>({
    jobId: null,
    itemId: null,
  });

  const togglePreset = (id: BatchPresetId): void => {
    setSelectedPresets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBrowseBase = async (): Promise<string | null> => {
    if (!bridge) return null;
    const safeBase = project.projectName.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Export';
    const picked = await bridge.exportMedia.chooseOutputPath(safeBase, 'h264');
    if (picked) setBasePath(picked);
    return picked;
  };

  const handleStartBatch = async (): Promise<void> => {
    if (!bridge || isRunning || selectedPresets.size === 0) return;
    let targetBase = basePath;
    if (!targetBase) {
      const picked = await handleBrowseBase();
      if (!picked) return;
      targetBase = picked;
    }

    const queue: BatchQueueItem[] = BATCH_EXPORT_PRESETS.filter((p) =>
      selectedPresets.has(p.id)
    ).map((p, idx) => ({
      id: `q-${idx}-${p.id}`,
      presetId: p.id,
      label: p.label,
      outputPath: deriveBatchOutputPath(targetBase, p.id),
      status: 'queued',
      percent: 0,
      stage: 'Queued',
    }));

    allCancelledRef.current = false;
    cancelledItemsRef.current.clear();
    setItems(queue);
    onRunningChange(true);

    try {
      await runBatchExportQueue({
        items: queue,
        project,
        projectFilePath,
        rangeStartTicks,
        rangeEndTicks,
        onUpdateItem: (itemId, patch) => {
          setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, ...patch } : it)));
        },
        onActiveJobChange: (jobId, itemId) => {
          activeJobRef.current = { jobId, itemId };
        },
        isAllCancelled: () => allCancelledRef.current,
        isItemCancelled: (itemId) => cancelledItemsRef.current.has(itemId),
      });
    } finally {
      onRunningChange(false);
    }
  };

  const cancelSingleItem = (itemId: string): void => {
    cancelledItemsRef.current.add(itemId);
    if (activeJobRef.current.itemId === itemId && activeJobRef.current.jobId) {
      void bridge?.exportMedia.cancelExport(activeJobRef.current.jobId);
    }
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId && (it.status === 'queued' || it.status === 'running')
          ? { ...it, status: 'cancelled', stage: 'Cancelling...' }
          : it
      )
    );
  };

  const cancelAll = (): void => {
    allCancelledRef.current = true;
    if (activeJobRef.current.jobId) {
      void bridge?.exportMedia.cancelExport(activeJobRef.current.jobId);
    }
  };

  return (
    <>
      <div className={styles.body}>
        <div className={styles.label}>Select Deliverables to Queue</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          {BATCH_EXPORT_PRESETS.map((p) => (
            <label
              key={p.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                padding: '5px 8px',
                borderRadius: 4,
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.08)',
                cursor: isRunning ? 'default' : 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={selectedPresets.has(p.id)}
                disabled={isRunning}
                onChange={() => togglePreset(p.id)}
              />
              <span>{p.label}</span>
            </label>
          ))}
        </div>

        <div className={styles.row} style={{ marginTop: 8 }}>
          <input
            type="text"
            className={styles.input}
            style={{ flex: 1 }}
            readOnly
            value={basePath}
            placeholder="Choose base output path (e.g. C:\Exports\MyEdit.mp4)"
          />
          <button
            type="button"
            className={styles.btn}
            disabled={!bridge || isRunning}
            onClick={() => void handleBrowseBase()}
          >
            Browse...
          </button>
        </div>

        {items.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {items.map((it) => (
              <div key={it.id} className={styles.progressCard} style={{ padding: 8 }}>
                <div className={styles.progressMeta} style={{ marginBottom: 4 }}>
                  <span>
                    <strong>{it.label}</strong> — {it.stage}
                  </span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span>{it.percent}%</span>
                    {(it.status === 'queued' || it.status === 'running') && (
                      <button
                        type="button"
                        className={styles.btn}
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={() => cancelSingleItem(it.id)}
                      >
                        Cancel
                      </button>
                    )}
                    {it.status === 'done' && (
                      <button
                        type="button"
                        className={styles.btn}
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={() => void bridge?.exportMedia.revealInFolder(it.outputPath)}
                      >
                        Reveal
                      </button>
                    )}
                  </div>
                </div>
                <div className={styles.meterTrack}>
                  <div className={styles.meterFill} style={{ width: `${it.percent}%` }} />
                </div>
                {it.error && <div style={{ fontSize: 10, color: '#f87171', marginTop: 2 }}>{it.error}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.footer}>
        <span className={styles.label}>Sequential queue — zero temp-file collisions</span>
        <div className={styles.row}>
          {isRunning ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.dangerBtn}`}
              onClick={cancelAll}
            >
              Cancel All
            </button>
          ) : (
            <>
              <button type="button" className={styles.btn} onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.primaryBtn}`}
                disabled={!bridge || timelineDuration <= 0 || selectedPresets.size === 0}
                onClick={() => void handleStartBatch()}
              >
                Start Batch Export ({selectedPresets.size})
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
