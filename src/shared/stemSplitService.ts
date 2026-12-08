import {
  JobProgressEvent,
  MediaAsset,
  MediaProbeResult,
  StemModelStatus,
  TimelineClip,
} from '../contracts';
import { findAssetById, findClipLocation } from '../systems/core';
import { useEditorStore } from './editorStore';

export interface StemSplitJobProgress {
  readonly jobId: string;
  readonly clipId: string;
  readonly stage: string;
  readonly percent: number;
  readonly detail?: string;
}

const activeJobsByClip = new Map<string, StemSplitJobProgress>();
const errorsByClip = new Map<string, string>();
let cachedStatus: StemModelStatus | null = null;
let installProgress: { jobId: string; stage: string; percent: number; detail?: string } | null = null;
let progressUnsub: (() => void) | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function ensureProgressListener(): void {
  if (progressUnsub || !window.yedpBridge) return;
  progressUnsub = window.yedpBridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.kind !== 'stem-split') return;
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

export function subscribeStemSplitState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getClipStemSplitJob(clipId: string): StemSplitJobProgress | null {
  return activeJobsByClip.get(clipId) ?? null;
}

export function getClipStemSplitError(clipId: string): string | null {
  return errorsByClip.get(clipId) ?? null;
}

export function getCachedStemModelStatus(): StemModelStatus | null {
  return cachedStatus;
}

export function getStemModelInstallProgress(): {
  jobId: string;
  stage: string;
  percent: number;
  detail?: string;
} | null {
  return installProgress;
}

export async function refreshStemModelStatus(): Promise<StemModelStatus | null> {
  const bridge = window.yedpBridge;
  if (!bridge?.stemSplit) return null;
  try {
    cachedStatus = await bridge.stemSplit.getStatus();
    notify();
    return cachedStatus;
  } catch {
    return null;
  }
}

export async function installStemModel(): Promise<boolean> {
  const bridge = window.yedpBridge;
  if (!bridge?.stemSplit || installProgress) return false;
  ensureProgressListener();
  const jobId = `stem-install-${Date.now()}`;
  installProgress = { jobId, stage: 'Downloading UVR Vocal Model...', percent: 1 };
  notify();
  try {
    cachedStatus = await bridge.stemSplit.install(jobId);
    return cachedStatus.installed;
  } catch {
    return false;
  } finally {
    installProgress = null;
    notify();
  }
}

export function cancelStemModelInstall(): void {
  if (!installProgress || !window.yedpBridge) return;
  void window.yedpBridge.media.cancelJob(installProgress.jobId);
}

export function cancelClipStemSplit(clipId: string): void {
  const job = activeJobsByClip.get(clipId);
  if (!job || !window.yedpBridge) return;
  void window.yedpBridge.media.cancelJob(job.jobId);
}

function probeToMediaAsset(id: string, probe: MediaProbeResult): MediaAsset {
  return {
    id,
    name: probe.name,
    filePath: probe.filePath,
    folderId: null,
    kind: 'audio',
    durationTicks: probe.durationTicks,
    width: 0,
    height: 0,
    fps: null,
    hasVideo: false,
    hasAudio: true,
    audioChannels: probe.audioChannels || 2,
    sampleRateHz: probe.sampleRateHz || 48000,
    codec: probe.codec || 'pcm_s16le',
    isVfr: false,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    fileSizeBytes: probe.fileSizeBytes,
  };
}

export async function startClipStemSplit(
  clip: TimelineClip,
  autoInstallIfMissing = false
): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge?.stemSplit || activeJobsByClip.has(clip.id)) return;

  const store = useEditorStore.getState();
  const asset = findAssetById(store.project, clip.assetId);
  const linkedLoc = clip.linkedClipId ? findClipLocation(store.project, clip.linkedClipId) : null;
  const sourceAsset =
    asset && asset.hasAudio
      ? asset
      : linkedLoc
        ? findAssetById(store.project, linkedLoc.clip.assetId)
        : null;
  if (!sourceAsset || sourceAsset.isOffline || sourceAsset.filePath.startsWith('mock://')) {
    return;
  }

  const partnerAsset = linkedLoc ? findAssetById(store.project, linkedLoc.clip.assetId) : null;
  const isAlreadyStemWav =
    /_[a-f0-9]{8,}_(?:Voice|Background)\.wav$/i.test(sourceAsset.filePath) ||
    Boolean(partnerAsset && /_[a-f0-9]{8,}_(?:Voice|Background)\.wav$/i.test(partnerAsset.filePath));
  if (isAlreadyStemWav) {
    errorsByClip.set(clip.id, 'This clip is already separated into audio stems.');
    notify();
    return;
  }

  ensureProgressListener();
  errorsByClip.delete(clip.id);

  let status = cachedStatus ?? (await refreshStemModelStatus());
  if (!status?.installed) {
    if (!autoInstallIfMissing) {
      errorsByClip.set(clip.id, 'Please install the AI Vocal Stem model first.');
      notify();
      return;
    }
    const ok = await installStemModel();
    if (!ok) {
      errorsByClip.set(clip.id, 'Vocal model installation cancelled or failed.');
      notify();
      return;
    }
    status = cachedStatus;
  }

  const jobId = `stem-${clip.id}-${Date.now()}`;
  activeJobsByClip.set(clip.id, {
    jobId,
    clipId: clip.id,
    stage: 'Preparing AI Stem Split...',
    percent: 2,
  });
  notify();

  try {
    const projectFilePath = useEditorStore.getState().projectFilePath;
    const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
    const res = await bridge.stemSplit.splitClip({
      jobId,
      clipId: clip.id,
      clipName: clip.name,
      inputPath: sourceAsset.filePath,
      projectFilePath,
      cacheRoot,
    });

    const ts = Date.now();
    const voiceAsset = probeToMediaAsset(`asset-voice-${ts}`, res.voiceProbe);
    const bgAsset = probeToMediaAsset(`asset-bg-${ts}`, res.backgroundProbe);

    useEditorStore.getState().dispatch({
      type: 'applyStemSplit',
      clipId: clip.id,
      stemsFolderId: `folder-stems-${ts}`,
      voiceAsset,
      backgroundAsset: bgAsset,
      backgroundClipId: `clip-bg-${ts}`,
      voiceClipId: `clip-voice-${ts}`,
      newAudioTrackId: `track-stems-${ts}`,
    });

    // Extract waveforms in background so both stems display crisp peaks
    for (const stAsset of [voiceAsset, bgAsset]) {
      void bridge.media
        .extractWaveform({
          jobId: `wf-${stAsset.id}`,
          assetId: stAsset.id,
          filePath: stAsset.filePath,
          cacheRoot,
        })
        .then((wf) => {
          useEditorStore.getState().dispatchSilentMetadata({
            type: 'relinkAsset',
            assetId: stAsset.id,
            filePath: stAsset.filePath,
            waveformPath: wf.waveformPath,
          });
        })
        .catch(() => undefined);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/cancel/i.test(msg)) {
      errorsByClip.set(clip.id, msg);
    }
  } finally {
    activeJobsByClip.delete(clip.id);
    notify();
  }
}
