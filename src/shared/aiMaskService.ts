import {
  AiMaskModelStatus,
  JobProgressEvent,
  MediaAsset,
  TimelineClip,
  computeClipSourceSpanTicks,
} from '../contracts';
import { useEditorStore } from './editorStore';

export interface AiMaskJobProgress {
  readonly jobId: string;
  readonly clipId: string;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

export interface AiMaskInstallProgress {
  readonly jobId: string;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

const activeJobsByClip = new Map<string, AiMaskJobProgress>();
const errorsByClip = new Map<string, string>();
let cachedStatus: AiMaskModelStatus | null = null;
let installProgress: AiMaskInstallProgress | null = null;
let progressUnsub: (() => void) | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function ensureProgressListener(): void {
  if (progressUnsub || !window.yedpBridge) return;
  progressUnsub = window.yedpBridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.kind !== 'ai-mask') return;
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

export function subscribeAiMaskState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getClipAiMaskJob(clipId: string): AiMaskJobProgress | null {
  return activeJobsByClip.get(clipId) ?? null;
}

export function getClipAiMaskError(clipId: string): string | null {
  return errorsByClip.get(clipId) ?? null;
}

export function getCachedAiMaskModelStatus(): AiMaskModelStatus | null {
  return cachedStatus;
}

export function getAiMaskInstallProgress(): AiMaskInstallProgress | null {
  return installProgress;
}

export async function refreshAiMaskModelStatus(): Promise<AiMaskModelStatus | null> {
  const bridge = window.yedpBridge;
  if (!bridge) return null;
  try {
    cachedStatus = await bridge.aiMask.getStatus();
    notify();
    return cachedStatus;
  } catch {
    return null;
  }
}

export async function installAiMaskModel(): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge || installProgress) return;
  ensureProgressListener();
  const jobId = `aimask-install-${Date.now()}`;
  installProgress = { jobId, stage: 'Starting download...', percent: 1 };
  notify();
  try {
    cachedStatus = await bridge.aiMask.install(jobId);
  } finally {
    installProgress = null;
    notify();
  }
}

export function cancelAiMaskInstall(): void {
  if (!installProgress || !window.yedpBridge) return;
  void window.yedpBridge.media.cancelJob(installProgress.jobId);
}

export function startClipAiMask(
  clip: TimelineClip,
  asset: MediaAsset,
  projectFilePath: string | null
): void {
  const bridge = window.yedpBridge;
  if (!bridge || asset.isOffline || asset.filePath.startsWith('mock://')) return;
  if (activeJobsByClip.has(clip.id)) return;

  ensureProgressListener();
  errorsByClip.delete(clip.id);
  const jobId = `aimask-${clip.id}-${Date.now()}`;
  const sourceInTicks = clip.sourceInTicks;
  const sourceOutTicks =
    sourceInTicks + Math.max(1, computeClipSourceSpanTicks(clip, clip.durationTicks));

  activeJobsByClip.set(clip.id, {
    jobId,
    clipId: clip.id,
    stage: 'Queued...',
    percent: 1,
  });
  notify();

  void (async () => {
    try {
      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const res = await bridge.aiMask.generateMatte({
        jobId,
        clipId: clip.id,
        inputPath: asset.filePath,
        sourceInTicks,
        sourceOutTicks,
        cacheRoot,
        projectFilePath,
      });

      useEditorStore.getState().dispatch({
        type: 'updateClipParams',
        clipId: clip.id,
        params: {
          mask: {
            aiMattePath: res.mattePath,
            aiMatteEnabled: true,
            aiMatteSourceInTicks: res.sourceInTicks,
          },
        },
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

export function cancelClipAiMask(clipId: string): void {
  const job = activeJobsByClip.get(clipId);
  if (!job || !window.yedpBridge) return;
  void window.yedpBridge.media.cancelJob(job.jobId);
}
