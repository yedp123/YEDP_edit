import {
  ClipAssetVariant,
  JobProgressEvent,
  MediaAsset,
  TimelineClip,
  UpscaleMode,
  UpscalerStatus,
  computeClipSourceSpanTicks,
} from '../contracts';
import { useEditorStore } from './editorStore';

export interface UpscaleJobProgress {
  readonly jobId: string;
  readonly clipId: string;
  readonly mode: UpscaleMode;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

export interface UpscalerInstallProgress {
  readonly jobId: string;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

const MODE_LABELS: Record<UpscaleMode, string> = {
  '2x-fast': '2x Fast',
  '2x-hq': '2x HQ',
  '4x-hq': '4x',
};

const activeJobsByClip = new Map<string, UpscaleJobProgress>();
const errorsByClip = new Map<string, string>();
let cachedStatus: UpscalerStatus | null = null;
let installProgress: UpscalerInstallProgress | null = null;
let progressUnsub: (() => void) | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function ensureProgressListener(): void {
  if (progressUnsub || !window.yedpBridge) return;
  progressUnsub = window.yedpBridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.kind !== 'upscale') return;
    if (installProgress && installProgress.jobId === ev.jobId) {
      installProgress = {
        jobId: ev.jobId,
        stage: ev.stage,
        percent: ev.percent,
        detail: ev.detail,
      };
      notify();
      return;
    }
    for (const [clipId, job] of activeJobsByClip.entries()) {
      if (job.jobId === ev.jobId) {
        activeJobsByClip.set(clipId, {
          ...job,
          stage: ev.stage,
          percent: ev.percent,
          detail: ev.detail,
        });
        notify();
        break;
      }
    }
  });
}

export function subscribeUpscaleState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getClipUpscaleJob(clipId: string): UpscaleJobProgress | null {
  return activeJobsByClip.get(clipId) ?? null;
}

export function isClipUpscaling(clipId: string): boolean {
  return activeJobsByClip.has(clipId);
}

export function getClipUpscaleError(clipId: string): string | null {
  return errorsByClip.get(clipId) ?? null;
}

export function getCachedUpscalerStatus(): UpscalerStatus | null {
  return cachedStatus;
}

export function getUpscalerInstallProgress(): UpscalerInstallProgress | null {
  return installProgress;
}

export async function refreshUpscalerStatus(): Promise<UpscalerStatus | null> {
  const bridge = window.yedpBridge;
  if (!bridge) return null;
  try {
    cachedStatus = await bridge.upscale.getStatus();
    notify();
    return cachedStatus;
  } catch {
    return null;
  }
}

export async function installUpscalerBinary(): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge || installProgress) return;
  ensureProgressListener();
  const jobId = `upscale-install-${Date.now()}`;
  installProgress = { jobId, stage: 'Starting download...', percent: 1 };
  notify();
  try {
    cachedStatus = await bridge.upscale.install(jobId);
  } finally {
    installProgress = null;
    notify();
  }
}

export function startClipUpscale(
  clip: TimelineClip,
  origAsset: MediaAsset,
  mode: UpscaleMode,
  projectFilePath: string | null
): void {
  const bridge = window.yedpBridge;
  if (!bridge || origAsset.isOffline || origAsset.filePath.startsWith('mock://')) return;
  if (activeJobsByClip.has(clip.id)) return;

  ensureProgressListener();
  errorsByClip.delete(clip.id);
  const jobId = `upscale-${clip.id}-${Date.now()}`;
  activeJobsByClip.set(clip.id, {
    jobId,
    clipId: clip.id,
    mode,
    stage: 'Queued...',
    percent: 1,
  });
  notify();

  void (async () => {
    try {
      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const sourceSpanTicks = computeClipSourceSpanTicks(clip);
      const res = await bridge.upscale.upscaleClip({
        jobId,
        clipId: clip.id,
        clipName: clip.name,
        inputPath: origAsset.filePath,
        mode,
        projectFilePath,
        cacheRoot,
        sourceInTicks: clip.sourceInTicks,
        sourceOutTicks: clip.sourceInTicks + sourceSpanTicks,
      });

      const label = MODE_LABELS[mode];
      const upscaledAssetId = `${origAsset.id}__up_${mode}_${clip.sourceInTicks}_${sourceSpanTicks}`;
      const upscaledAsset: MediaAsset = {
        ...origAsset,
        id: upscaledAssetId,
        name: `${origAsset.name} (${label})`,
        filePath: res.outputPath,
        durationTicks: res.probe.durationTicks,
        width: res.probe.width,
        height: res.probe.height,
        fps: res.probe.fps,
        hasVideo: res.probe.hasVideo,
        hasAudio: res.probe.hasAudio,
        audioChannels: res.probe.audioChannels,
        sampleRateHz: res.probe.sampleRateHz,
        codec: res.probe.codec,
        isVfr: res.probe.isVfr,
        fileSizeBytes: res.probe.fileSizeBytes,
        isOffline: false,
        proxyPath: null,
        waveformPath: origAsset.waveformPath,
        cleanedAudioPath: origAsset.cleanedAudioPath,
        isInternalVariant: true,
      };
      const variant: ClipAssetVariant = {
        mode,
        assetId: upscaledAssetId,
        label,
      };

      useEditorStore.getState().dispatch({
        type: 'swapClipAssetVariant',
        clipId: clip.id,
        targetAssetId: upscaledAssetId,
        upscaledAsset,
        variant,
        sourceInTicks: res.newSourceInTicks,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancelled')) {
        errorsByClip.set(clip.id, msg);
      }
    } finally {
      activeJobsByClip.delete(clip.id);
      notify();
    }
  })();
}

export function cancelClipUpscale(clipId: string): void {
  const job = activeJobsByClip.get(clipId);
  if (!job) return;
  void window.yedpBridge?.media.cancelJob(job.jobId);
}
