import { describe, expect, it } from 'vitest';
import { buildExportFilterPlan } from '../../electron/workers/exportFilterBuilder';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  reduceEditorCommand,
} from '../../src/systems/core';
import {
  dedupeLinkedClips,
  resolveSelectionIds,
} from '../../src/systems/timeline-ui/timelineLinkHelpers';
import {
  computeWaveformSliceRange,
  samplePeakColumn,
} from '../../src/systems/timeline-ui/waveformPeakCache';

function makeVideoAsset(id: string, totalFrames = 96, hasAudio = true): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `D:\\Media\\${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(totalFrames, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio,
    audioChannels: hasAudio ? 2 : 0,
    sampleRateHz: hasAudio ? 48000 : 0,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 12_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 6D — Linked V/A Spawning, Single-Audio Routing & Waveform Math', () => {
  it('spawns linked V1<->A1, V2<->A2, and auto-creates AUDIO 03 for V3 in one Undo step', () => {
    let base = createEmptyProject();
    base = reduceEditorCommand(base, {
      type: 'importAsset',
      asset: makeVideoAsset('vid-1', 72, true),
    });
    base = reduceEditorCommand(base, {
      type: 'addTrack',
      trackId: 'track-v3',
      name: 'VIDEO 03',
      kind: 'video',
    });

    const history = new CommandHistory(base);

    // Drop onto VIDEO 01 -> spawns on VIDEO 01 (muted) & AUDIO 01 (unmuted)
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks: framesToTicks(10, FPS_24),
      items: [{ clipId: 'c-v1', assetId: 'vid-1' }],
    });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    const a1 = history.state.tracks.find((t) => t.id === 'track-a1')!;
    expect(v1.clips).toHaveLength(1);
    expect(a1.clips).toHaveLength(1);

    const vc1 = v1.clips[0]!;
    const ac1 = a1.clips[0]!;
    expect(vc1.linkedClipId).toBe(ac1.id);
    expect(ac1.linkedClipId).toBe(vc1.id);
    expect(vc1.timelineStartTicks).toBe(ac1.timelineStartTicks);
    expect(vc1.durationTicks).toBe(ac1.durationTicks);
    expect(vc1.sourceInTicks).toBe(ac1.sourceInTicks);
    expect(vc1.params.audio.muted).toBe(true);
    expect(ac1.params.audio.muted).toBe(false);

    // Drop onto VIDEO 03 -> auto-creates AUDIO 03
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v3',
      startTicks: 0,
      items: [{ clipId: 'c-v3', assetId: 'vid-1' }],
    });

    const a3 = history.state.tracks.find((t) => t.name === 'AUDIO 03');
    expect(a3).toBeDefined();
    expect(a3!.clips).toHaveLength(1);
    expect(a3!.clips[0]!.linkedClipId).toBe('c-v3');

    // Single Undo removes V3+A3 placement
    history.undo();
    expect(history.state.tracks.find((t) => t.name === 'AUDIO 03')).toBeUndefined();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(1);

    // Second Undo removes V1+A1 placement
    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(0);
    expect(history.state.tracks.find((t) => t.id === 'track-a1')!.clips).toHaveLength(0);
  });

  it('routes export audio strictly from the linked Audio-track clip and preserves legacy unlinked video clips', () => {
    let state = createEmptyProject();
    state = reduceEditorCommand(state, {
      type: 'importAsset',
      asset: makeVideoAsset('vid-a', 72, true),
    });
    state = reduceEditorCommand(state, {
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks: 0,
      items: [{ clipId: 'cv1', assetId: 'vid-a' }],
    });

    // Export should have exactly 1 audio source (no amix double-audio!)
    const linkedPlan = buildExportFilterPlan({
      jobId: 'exp-linked',
      project: state,
      outputPath: 'D:\\Out\\Linked.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });
    expect(linkedPlan.hasVideoOut).toBe(true);
    expect(linkedPlan.hasAudioOut).toBe(true);
    expect(linkedPlan.filterScript).toContain('[aclip_0]');
    expect(linkedPlan.filterScript).not.toContain('[aclip_1]');
    expect(linkedPlan.filterScript).toContain('amix=inputs=2:');

    // Unlink & delete the audio clip (J-cut / L-cut): audio is genuinely muted
    const audioClipId = state.tracks.find((t) => t.id === 'track-a1')!.clips[0]!.id;
    state = reduceEditorCommand(state, {
      type: 'deleteClip',
      clipId: audioClipId,
      deleteLinked: false,
    });
    const mutedPlan = buildExportFilterPlan({
      jobId: 'exp-muted',
      project: state,
      outputPath: 'D:\\Out\\Muted.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });
    expect(mutedPlan.hasAudioOut).toBe(false);

    // Backward compatibility: legacy unlinked video clip with muted=false still plays/exports audio
    let legacy = createEmptyProject();
    legacy = reduceEditorCommand(legacy, {
      type: 'importAsset',
      asset: makeVideoAsset('vid-legacy', 48, true),
    });
    legacy = reduceEditorCommand(legacy, {
      type: 'placeClip',
      clipId: 'legacy-v1',
      assetId: 'vid-legacy',
      trackId: 'track-v1',
      timelineStartTicks: 0,
    });
    const legacyPlan = buildExportFilterPlan({
      jobId: 'exp-legacy',
      project: legacy,
      outputPath: 'D:\\Out\\Legacy.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });
    expect(legacyPlan.hasAudioOut).toBe(true);
  });

  it('computes link-aware selection/dedup and exact waveform trim-slice indices', () => {
    const vClip = { id: 'v1', linkedClipId: 'a1' };
    const aClip = { id: 'a1', linkedClipId: 'v1' };

    expect(resolveSelectionIds(vClip, true, false)).toEqual(['v1', 'a1']);
    expect(resolveSelectionIds(vClip, true, true)).toEqual(['v1']); // Alt+Click
    expect(resolveSelectionIds(vClip, false, false)).toEqual(['v1']); // Link OFF

    expect(dedupeLinkedClips([vClip, aClip], true)).toEqual([vClip]);
    expect(dedupeLinkedClips([vClip, aClip], false)).toEqual([vClip, aClip]);

    const assetDur = framesToTicks(100, FPS_24);
    const slice = computeWaveformSliceRange(
      1000,
      assetDur,
      framesToTicks(25, FPS_24),
      framesToTicks(50, FPS_24)
    );
    expect(slice.startIdx).toBeCloseTo(250, 5);
    expect(slice.endIdx).toBeCloseTo(750, 5);

    const peaks = new Float32Array([0.1, 0.4, 0.9, 0.2, 0.5]);
    expect(samplePeakColumn(peaks, 0, 1.9)).toBeCloseTo(0.4, 5);
    expect(samplePeakColumn(peaks, 2, 3.5)).toBeCloseTo(0.9, 5);
  });
});
