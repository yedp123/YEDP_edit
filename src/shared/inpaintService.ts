import {
  ClipMaskLayer,
  InpaintModelStatus,
  JobProgressEvent,
  MediaAsset,
  TimelineClip,
  computeClipSourceSpanTicks,
} from '../contracts';
import { useEditorStore } from './editorStore';

export interface InpaintJobProgress {
  readonly jobId: string;
  readonly percent: number;
  readonly stage: string;
  readonly detail?: string;
}

const listeners = new Set<() => void>();
let cachedStatus: InpaintModelStatus | null = null;
let installJob: InpaintJobProgress | null = null;
const clipJobs = new Map<string, InpaintJobProgress>();
const clipErrors = new Map<string, string>();
let unsubBridge: (() => void) | null = null;

function notify(): void {
  for (const fn of listeners) fn();
}

function ensureSubscribed(): void {
  if (unsubBridge || typeof window === 'undefined' || !window.yedpBridge) return;
  unsubBridge = window.yedpBridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.kind !== 'inpaint') return;
    if (installJob && installJob.jobId === ev.jobId) {
      installJob = { jobId: ev.jobId, percent: ev.percent, stage: ev.stage, detail: ev.detail };
      notify();
      return;
    }
    for (const [clipId, job] of clipJobs) {
      if (job.jobId === ev.jobId) {
        clipJobs.set(clipId, { jobId: ev.jobId, percent: ev.percent, stage: ev.stage, detail: ev.detail });
        notify();
        return;
      }
    }
  });
}

export function subscribeInpaintState(listener: () => void): () => void {
  ensureSubscribed();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCachedInpaintModelStatus(): InpaintModelStatus | null {
  return cachedStatus;
}

export function getInpaintInstallProgress(): InpaintJobProgress | null {
  return installJob;
}

export function getClipInpaintJob(clipId: string): InpaintJobProgress | null {
  return clipJobs.get(clipId) ?? null;
}

export function getClipInpaintError(clipId: string): string | null {
  return clipErrors.get(clipId) ?? null;
}

export async function refreshInpaintModelStatus(): Promise<InpaintModelStatus | null> {
  const bridge = window.yedpBridge;
  if (!bridge?.inpaint) return null;
  try {
    cachedStatus = await bridge.inpaint.getStatus();
    notify();
    return cachedStatus;
  } catch {
    return null;
  }
}

export async function installInpaintModel(): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge?.inpaint || installJob) return;
  ensureSubscribed();
  const jobId = `inpaint-inst-${Date.now()}`;
  installJob = { jobId, percent: 1, stage: 'Starting download...' };
  notify();
  try {
    cachedStatus = await bridge.inpaint.install(jobId);
  } finally {
    installJob = null;
    notify();
  }
}

export async function startClipInpaintClean(
  clip: TimelineClip,
  maskLayer: ClipMaskLayer
): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge?.inpaint || clipJobs.has(clip.id)) return;
  const state = useEditorStore.getState();
  const origAssetId = clip.originalAssetId ?? clip.assetId;
  const origAsset = state.project.assets.find((a) => a.id === origAssetId);
  if (!origAsset || origAsset.kind !== 'video') return;

  ensureSubscribed();
  clipErrors.delete(clip.id);
  const jobId = `inpaint-clip-${clip.id}-${Date.now()}`;
  clipJobs.set(clip.id, { jobId, percent: 2, stage: 'Preparing region cleanup...' });
  notify();

  try {
    const cacheRoot = await bridge.media.getDefaultCacheRoot(state.projectFilePath);
    const speed = clip.params.speed > 0 ? clip.params.speed : 1;
    const consumedTicks = Math.max(1, computeClipSourceSpanTicks(clip, clip.durationTicks));
    const sourceOutTicks = clip.sourceInTicks + consumedTicks;
    const res = await bridge.inpaint.cleanRegion({
      jobId,
      clipId: clip.id,
      clipName: clip.name,
      inputPath: origAsset.filePath,
      sourceInTicks: clip.sourceInTicks,
      sourceOutTicks,
      fps: state.project.sequence.fps,
      maskLayer,
      clipSpeed: speed,
      clipReversed: Boolean(clip.params.reversed),
      cacheRoot,
      projectFilePath: state.projectFilePath,
    });

    const cleanAssetId = `asset-inpaint-${clip.id}-${Date.now()}`;
    const cleanAsset: MediaAsset = {
      ...origAsset,
      id: cleanAssetId,
      name: `${origAsset.name} (Cleaned)`,
      filePath: res.outputPath,
      durationTicks: res.probe.durationTicks,
      width: res.probe.width || origAsset.width,
      height: res.probe.height || origAsset.height,
      fps: res.probe.fps ?? origAsset.fps,
      hasAudio: res.probe.hasAudio,
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
      thumbnailPath: null,
      isInternalVariant: true,
    };

    useEditorStore.getState().dispatch({
      type: 'swapClipAssetVariant',
      clipId: clip.id,
      targetAssetId: cleanAssetId,
      upscaledAsset: cleanAsset,
      variant: {
        mode: 'inpaint-clean',
        assetId: cleanAssetId,
        label: 'Cleaned',
      },
      sourceInTicks: 0,
      maskToggle: { maskId: maskLayer.id, enabled: false },
    });
  } catch (err) {
    clipErrors.set(clip.id, err instanceof Error ? err.message : 'Inpainting failed.');
  } finally {
    clipJobs.delete(clip.id);
    notify();
  }
}

export function cancelClipInpaint(clipId: string): void {
  const job = clipJobs.get(clipId);
  if (job && window.yedpBridge) {
    void window.yedpBridge.media.cancelJob(job.jobId);
  }
}
