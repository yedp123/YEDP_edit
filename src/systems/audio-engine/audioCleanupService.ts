import { ClipAudioParams, MediaAsset, TimelineClip } from '../../contracts';

const cleaningClipIds = new Set<string>();
const latestJobByClip = new Map<string, string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribeAudioCleanup(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isClipAudioCleaning(clipId: string): boolean {
  return cleaningClipIds.has(clipId);
}

/**
 * Triggers a non-blocking Tier 2 FFmpeg audio cleanup pass (`afftdn` + `loudnorm`)
 * into `<cacheRoot>/audio/clean_<hash>.wav` and invokes `onCleaned` with the new path.
 */
export function requestClipAudioCleanup(
  clip: TimelineClip,
  asset: MediaAsset | undefined,
  projectFilePath: string | null,
  nextAudio: ClipAudioParams,
  onCleaned: (clipId: string, cleanedCachePath: string | null) => void
): void {
  if (!nextAudio.noiseReductionEnabled && !nextAudio.normalizeVoiceEnabled) {
    latestJobByClip.delete(clip.id);
    if (cleaningClipIds.delete(clip.id)) notify();
    onCleaned(clip.id, null);
    return;
  }

  const bridge = window.yedpBridge;
  if (!bridge || !asset || !asset.hasAudio || asset.isOffline || asset.filePath.startsWith('mock://')) {
    return;
  }

  const jobId = `clean-${clip.id}-${Date.now()}`;
  latestJobByClip.set(clip.id, jobId);
  cleaningClipIds.add(clip.id);
  notify();

  void (async () => {
    try {
      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const res = await bridge.media.cleanAudio({
        jobId,
        clipId: clip.id,
        filePath: asset.filePath,
        cacheRoot,
        projectFilePath,
        noiseReductionEnabled: nextAudio.noiseReductionEnabled,
        normalizeVoiceEnabled: nextAudio.normalizeVoiceEnabled,
      });
      if (latestJobByClip.get(clip.id) === jobId) {
        onCleaned(clip.id, res.cleanedPath);
      }
    } catch {
      // Keep original audio if cleanup fails
    } finally {
      if (latestJobByClip.get(clip.id) === jobId) {
        cleaningClipIds.delete(clip.id);
        notify();
      }
    }
  })();
}
