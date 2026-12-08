import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND } from '../../src/contracts';
import { formatSrtTimestamp, generateSrtFromSegments } from '../../src/shared';
import { detectSilentRangesFromPeaks } from '../../src/systems/audio-engine';
import { CommandHistory, createEmptyProject, reduceEditorCommand } from '../../src/systems/core';

function makeAVAsset(id: string, durationSec: number): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: durationSec * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'H264',
    isVfr: false,
    fileSizeBytes: 2048,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 8F: AI Captions, .SRT Export & Smart Silence Stripper', () => {
  it('strips silent ranges across linked Video+Audio with zero A/V drift and 1-step Undo', () => {
    const asset = makeAVAsset('talk', 10);
    let p = createEmptyProject({ projectName: 'SilenceTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;
    const a1 = p.tracks.find((t) => t.kind === 'audio')!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'v-main',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 10 * TICKS_PER_SECOND,
      sourceInTicks: 0,
      linkedClipId: 'a-main',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'a-main',
      assetId: asset.id,
      trackId: a1.id,
      timelineStartTicks: 0,
      durationTicks: 10 * TICKS_PER_SECOND,
      sourceInTicks: 0,
      linkedClipId: 'v-main',
    });

    // 100 peaks (10/s): speech [0..3s], silence [3..5s], speech [5..10s]
    const peaks = new Float32Array(100);
    for (let i = 0; i < 30; i++) peaks[i] = 0.6;
    for (let i = 50; i < 100; i++) peaks[i] = 0.6;
    const aClip = p.tracks.find((t) => t.id === a1.id)!.clips[0]!;
    const detected = detectSilentRangesFromPeaks({
      peaks,
      assetDurationTicks: asset.durationTicks,
      clip: aClip,
      options: { minSilenceMs: 450, thresholdDb: -34, paddingMs: 100 },
      fps: FPS_24,
    });
    expect(detected.ranges).toHaveLength(1);
    expect(detected.totalRemovedTicks).toBeGreaterThan(1.5 * TICKS_PER_SECOND);

    const history = new CommandHistory(p);
    history.execute({
      type: 'stripSilenceRanges',
      ranges: [{ startTicks: 3 * TICKS_PER_SECOND, endTicks: 5 * TICKS_PER_SECOND }],
      idPrefix: 's',
    });

    const vClips = history.state.tracks.find((t) => t.id === v1.id)!.clips;
    const aClips = history.state.tracks.find((t) => t.id === a1.id)!.clips;
    expect(vClips).toHaveLength(2);
    expect(aClips).toHaveLength(2);
    // Exact A/V sync on both segments
    expect(vClips[0]!.durationTicks).toBe(3 * TICKS_PER_SECOND);
    expect(aClips[0]!.durationTicks).toBe(3 * TICKS_PER_SECOND);
    expect(vClips[1]!.timelineStartTicks).toBe(3 * TICKS_PER_SECOND);
    expect(aClips[1]!.timelineStartTicks).toBe(3 * TICKS_PER_SECOND);
    expect(vClips[1]!.sourceInTicks).toBe(5 * TICKS_PER_SECOND);
    expect(aClips[1]!.sourceInTicks).toBe(5 * TICKS_PER_SECOND);
    expect(vClips[1]!.linkedClipId).toBe(aClips[1]!.id);

    history.undo();
    expect(history.state.tracks.find((t) => t.id === v1.id)!.clips).toHaveLength(1);
  });

  it('formats .SRT timestamps and batch-creates subtitle title clips in 1 Undo/Redo step', () => {
    expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(65.25 * TICKS_PER_SECOND)).toBe('00:01:05,250');

    const segs = [
      { startTicks: 0, endTicks: 2 * TICKS_PER_SECOND, text: 'Hello world' },
      { startTicks: 2 * TICKS_PER_SECOND, endTicks: 4.5 * TICKS_PER_SECOND, text: 'Second line' },
    ];
    const srt = generateSrtFromSegments(segs);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,000\nHello world');
    expect(srt).toContain('2\n00:00:02,000 --> 00:00:04,500\nSecond line');

    const p = createEmptyProject({ projectName: 'SubTest' });
    const history = new CommandHistory(p);
    history.execute({
      type: 'createTitleClipsBatch',
      items: segs.map((s, i) => ({
        clipId: `sub-${i}`,
        startTicks: s.startTicks,
        durationTicks: s.endTicks - s.startTicks,
        text: s.text,
      })),
      newTrackName: 'SUBTITLES',
    });

    expect(history.state.tracks[0]!.clips).toHaveLength(2);
    expect(history.state.tracks[0]!.clips[1]!.title?.text).toBe('Second line');

    history.undo();
    expect(history.state.tracks[0]!.clips).toHaveLength(0);
    history.redo();
    expect(history.state.tracks[0]!.clips).toHaveLength(2);
  });
});
