import { TimelineClip } from '../../contracts';
import { useEditorStore } from '../../shared';
import { findAssetById } from '../core';
import {
  AutoDuckOptions,
  DEFAULT_AUTO_DUCK_OPTIONS,
  DialogueActivitySpan,
  buildAutoDuckVolumeKeyframes,
  detectDialogueActivitySpans,
} from './autoDuckMath';

export async function autoDuckClipUnderDialogue(
  targetClip: TimelineClip,
  options: AutoDuckOptions = DEFAULT_AUTO_DUCK_OPTIONS
): Promise<{ ok: boolean; keyframeCount: number; reason?: string }> {
  const store = useEditorStore.getState();
  const { project, projectFilePath, dispatch } = store;

  const dialogueTrack = project.tracks.find((t) => t.kind === 'audio');
  if (!dialogueTrack) {
    return { ok: false, keyframeCount: 0, reason: 'No dialogue track (AUDIO 01) found.' };
  }

  const targetStart = targetClip.timelineStartTicks;
  const targetEnd = targetStart + targetClip.durationTicks;
  const overlappingDialogue = dialogueTrack.clips.filter(
    (c) =>
      c.id !== targetClip.id &&
      !c.params.audio.muted &&
      c.timelineStartTicks < targetEnd &&
      c.timelineStartTicks + c.durationTicks > targetStart
  );

  if (overlappingDialogue.length === 0) {
    return {
      ok: false,
      keyframeCount: 0,
      reason: `No overlapping clips found on "${dialogueTrack.name}".`,
    };
  }

  const bridge = window.yedpBridge;
  let cacheRoot = '';
  if (bridge) {
    const info = await bridge.cache.getInfo(projectFilePath);
    cacheRoot = info.activeCacheRoot;
  }

  const allSpans: DialogueActivitySpan[] = [];
  for (const dClip of overlappingDialogue) {
    const asset = findAssetById(project, dClip.assetId);
    if (!asset || asset.isOffline || !asset.hasAudio) continue;
    let peaks: readonly number[] | null = null;
    if (bridge && cacheRoot) {
      try {
        const res = await bridge.media.extractWaveform({
          jobId: `duck-wf-${asset.id}-${Date.now()}`,
          assetId: asset.id,
          filePath: asset.filePath,
          cacheRoot,
        });
        peaks = res.peaks;
      } catch {
        peaks = null;
      }
    }
    if (!peaks || peaks.length === 0) {
      allSpans.push({
        startTicks: dClip.timelineStartTicks,
        endTicks: dClip.timelineStartTicks + dClip.durationTicks,
      });
    } else {
      allSpans.push(
        ...detectDialogueActivitySpans(
          peaks,
          asset.durationTicks,
          dClip,
          options.sensitivity,
          project.sequence.fps
        )
      );
    }
  }

  if (allSpans.length === 0) {
    return { ok: false, keyframeCount: 0, reason: 'No dialogue speech detected above threshold.' };
  }

  const keyframes = buildAutoDuckVolumeKeyframes({
    targetClip,
    baseVolumeDb: targetClip.params.audio.volumeDb,
    spans: allSpans,
    options,
    fps: project.sequence.fps,
  });

  if (keyframes.length === 0) {
    return { ok: false, keyframeCount: 0, reason: 'No ducking keyframes needed.' };
  }

  dispatch({
    type: 'setPropertyKeyframes',
    clipId: targetClip.id,
    property: 'audio.volumeDb',
    keyframes,
  });

  return { ok: true, keyframeCount: keyframes.length };
}
