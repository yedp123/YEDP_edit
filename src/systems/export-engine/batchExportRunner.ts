import { ExportCodec, ExportProgressEvent, ExportResult, ProjectState, Ticks } from '../../contracts';
import { extractSubtitleSegmentsFromProject, generateSrtFromSegments } from '../../shared';
import { runSingleExportJob } from './singleExportRunner';

export type BatchPresetId =
  | '4k-h264'
  | '1080p-h264'
  | 'vertical-916'
  | 'prores'
  | 'wav'
  | 'srt';

export interface BatchPresetSpec {
  readonly id: BatchPresetId;
  readonly label: string;
  readonly suffix: string;
  readonly ext: string;
  readonly width: number;
  readonly height: number;
  readonly codec: ExportCodec | 'srt';
  readonly crf: number;
}

export const BATCH_EXPORT_PRESETS: readonly BatchPresetSpec[] = [
  { id: '4k-h264', label: '4K Master H.264', suffix: '_4K', ext: '.mp4', width: 3840, height: 2160, codec: 'h264', crf: 16 },
  { id: '1080p-h264', label: '1080p H.264', suffix: '_1080p', ext: '.mp4', width: 1920, height: 1080, codec: 'h264', crf: 18 },
  { id: 'vertical-916', label: '9:16 Vertical H.264', suffix: '_9x16', ext: '.mp4', width: 1080, height: 1920, codec: 'h264', crf: 18 },
  { id: 'prores', label: 'ProRes 422 Master', suffix: '_ProRes', ext: '.mov', width: 1920, height: 1080, codec: 'prores', crf: 16 },
  { id: 'wav', label: 'WAV Audio Mixdown (48kHz)', suffix: '_Audio', ext: '.wav', width: 1920, height: 1080, codec: 'wav', crf: 18 },
  { id: 'srt', label: '.SRT Captions', suffix: '_Captions', ext: '.srt', width: 0, height: 0, codec: 'srt', crf: 0 },
];

export type BatchItemStatus = 'queued' | 'running' | 'done' | 'cancelled' | 'error';

export interface BatchQueueItem {
  readonly id: string;
  readonly presetId: BatchPresetId;
  readonly label: string;
  readonly outputPath: string;
  readonly status: BatchItemStatus;
  readonly percent: number;
  readonly stage: string;
  readonly error?: string;
}

export function deriveBatchOutputPath(basePath: string, presetId: BatchPresetId): string {
  const spec = BATCH_EXPORT_PRESETS.find((p) => p.id === presetId) ?? BATCH_EXPORT_PRESETS[1]!;
  const clean = basePath.replace(/\.[^.\\/]+$/, '');
  return `${clean}${spec.suffix}${spec.ext}`;
}

export type BatchItemExecutor = (opts: {
  readonly item: BatchQueueItem;
  readonly jobId: string;
  readonly onProgress: (ev: ExportProgressEvent) => void;
  readonly isCancelled: () => boolean;
}) => Promise<ExportResult>;

export async function runBatchExportQueue(opts: {
  readonly items: readonly BatchQueueItem[];
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly rangeStartTicks?: Ticks;
  readonly rangeEndTicks?: Ticks;
  readonly onUpdateItem: (itemId: string, patch: Partial<BatchQueueItem>) => void;
  readonly onActiveJobChange?: (jobId: string | null, itemId: string | null) => void;
  readonly isAllCancelled: () => boolean;
  readonly isItemCancelled: (itemId: string) => boolean;
  readonly executor?: BatchItemExecutor;
}): Promise<void> {
  const {
    items,
    project,
    projectFilePath,
    rangeStartTicks,
    rangeEndTicks,
    onUpdateItem,
    onActiveJobChange,
    isAllCancelled,
    isItemCancelled,
  } = opts;

  const defaultExecutor: BatchItemExecutor = async ({ item, jobId, onProgress, isCancelled }) => {
    const spec = BATCH_EXPORT_PRESETS.find((p) => p.id === item.presetId)!;
    if (spec.codec === 'srt') {
      const segs = extractSubtitleSegmentsFromProject(project);
      const srtText = generateSrtFromSegments(segs);
      const bridge = window.yedpBridge;
      if (!bridge) return { ok: false, error: 'Electron bridge unavailable.' };
      const ok = await bridge.project.writeTextFile(item.outputPath, srtText);
      return ok ? { ok: true, outputPath: item.outputPath } : { ok: false, error: 'Failed to write SRT.' };
    }
    return await runSingleExportJob({
      jobId,
      project,
      projectFilePath,
      outputPath: item.outputPath,
      width: spec.width,
      height: spec.height,
      fps: project.sequence.fps,
      codec: spec.codec,
      crf: spec.crf,
      audioBitrate: 320,
      rangeStartTicks,
      rangeEndTicks,
      onProgress,
      isCancelled,
    });
  };

  const exec = opts.executor ?? defaultExecutor;

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (isAllCancelled() || isItemCancelled(item.id)) {
      onUpdateItem(item.id, { status: 'cancelled', stage: 'Cancelled' });
      continue;
    }

    const jobId = `batch-${item.id}-${Date.now()}-${i}`;
    onActiveJobChange?.(jobId, item.id);
    onUpdateItem(item.id, { status: 'running', percent: 1, stage: 'Starting...' });

    try {
      const res = await exec({
        item,
        jobId,
        onProgress: (ev) => {
          onUpdateItem(item.id, { percent: ev.percent, stage: ev.stage });
        },
        isCancelled: () => isAllCancelled() || isItemCancelled(item.id),
      });

      if (res.ok) {
        onUpdateItem(item.id, { status: 'done', percent: 100, stage: 'Completed' });
      } else if (res.cancelled || isAllCancelled() || isItemCancelled(item.id)) {
        onUpdateItem(item.id, { status: 'cancelled', stage: 'Cancelled' });
      } else {
        onUpdateItem(item.id, { status: 'error', stage: 'Failed', error: res.error ?? 'Export failed.' });
      }
    } catch (err) {
      onUpdateItem(item.id, {
        status: 'error',
        stage: 'Failed',
        error: err instanceof Error ? err.message : 'Export error.',
      });
    } finally {
      onActiveJobChange?.(null, null);
    }
  }
}
