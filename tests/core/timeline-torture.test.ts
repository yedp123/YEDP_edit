import { describe, expect, it } from 'vitest';
import {
  FPS_23_976,
  FPS_24,
  MediaAsset,
  ProjectState,
  RationalFps,
  framesToTicks,
  ticksPerFrame,
} from '../../src/contracts';
import {
  EditorCommand,
  createEmptyProject,
  findClipLocation,
  reduceEditorCommand,
} from '../../src/systems/core';

function makeVideoAsset(id: string, fps: RationalFps, totalFrames: number): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(totalFrames, fps),
    width: 1920,
    height: 1080,
    fps,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 10_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

function assertButtJoinedZeroGapZeroOverlap(state: ProjectState, trackId: string): void {
  const track = state.tracks.find((t) => t.id === trackId);
  expect(track).toBeDefined();
  if (!track) return;

  const tpf = ticksPerFrame(state.sequence.fps);
  expect(track.clips.length).toBeGreaterThan(0);
  expect(track.clips[0]?.timelineStartTicks).toBe(0);

  for (let i = 0; i < track.clips.length; i++) {
    const clip = track.clips[i];
    expect(clip).toBeDefined();
    if (!clip) continue;

    expect(Number.isSafeInteger(clip.timelineStartTicks)).toBe(true);
    expect(Number.isSafeInteger(clip.durationTicks)).toBe(true);
    expect(Number.isSafeInteger(clip.sourceInTicks)).toBe(true);
    expect(clip.durationTicks).toBeGreaterThanOrEqual(tpf);
    expect(clip.timelineStartTicks % tpf).toBe(0);
    expect(clip.durationTicks % tpf).toBe(0);
    expect(clip.sourceInTicks % tpf).toBe(0);

    if (i > 0) {
      const prev = track.clips[i - 1];
      expect(prev).toBeDefined();
      if (prev) {
        const prevEnd = prev.timelineStartTicks + prev.durationTicks;
        // Exact integer equality: zero 1-tick gaps and zero overlaps!
        expect(prevEnd).toBe(clip.timelineStartTicks);
      }
    }
  }
}

describe('Pure Data Core — 24-Step Sequential Split + Trim + Ripple Delete Torture Test', () => {
  it('creates default 1920x1080 @ 24fps project with 2 video + 2 audio tracks', () => {
    const project = createEmptyProject();
    expect(project.sequence.width).toBe(1920);
    expect(project.sequence.height).toBe(1080);
    expect(project.sequence.fps).toEqual(FPS_24);
    expect(project.tracks.map((t) => `${t.kind}:${t.name}`)).toEqual([
      'video:VIDEO 02',
      'video:VIDEO 01',
      'audio:AUDIO 01',
      'audio:AUDIO 02',
    ]);
  });

  it('executes 24 sequential splits + ripple trims + ripple deletes with ZERO 1-tick gaps or overlaps (24fps & 23.976fps)', () => {
    for (const fps of [FPS_24, FPS_23_976]) {
      let state = createEmptyProject({ sequence: { fps } });
      const f = (n: number) => framesToTicks(n, fps);

      state = reduceEditorCommand(state, {
        type: 'importAsset',
        asset: makeVideoAsset('master', fps, 2400),
      });
      state = reduceEditorCommand(state, {
        type: 'placeClip',
        clipId: 'c0',
        assetId: 'master',
        trackId: 'track-v1',
        timelineStartTicks: 0,
        sourceInTicks: f(100),
        durationTicks: f(1200),
      });

      // Operations 1..10: 10 sequential blade splits slicing the timeline into 11 touching clips
      const splitFrames = [100, 210, 320, 430, 540, 650, 760, 870, 980, 1090];
      let currentTailId = 'c0';
      splitFrames.forEach((splitFrame, idx) => {
        const nextId = `c${idx + 1}`;
        state = reduceEditorCommand(state, {
          type: 'splitClip',
          clipId: currentTailId,
          splitAtTicks: f(splitFrame) + 17, // sub-frame offset verifies exact frame snapping
          rightClipId: nextId,
        });
        currentTailId = nextId;
        assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');
      });
      expect(state.tracks.find((t) => t.id === 'track-v1')?.clips.length).toBe(11);

      // Operations 11..16: 6 ripple trims (in & out, shortening & extending)
      const trimOps: EditorCommand[] = [
        { type: 'trimClip', clipId: 'c1', edge: 'out', newBoundaryTicks: f(195), ripple: true },
        { type: 'trimClip', clipId: 'c2', edge: 'in', newBoundaryTicks: f(215), ripple: true },
        { type: 'trimClip', clipId: 'c4', edge: 'out', newBoundaryTicks: f(520), ripple: true },
        { type: 'trimClip', clipId: 'c5', edge: 'in', newBoundaryTicks: f(485), ripple: true },
        { type: 'trimClip', clipId: 'c7', edge: 'out', newBoundaryTicks: f(770), ripple: true },
        { type: 'trimClip', clipId: 'c9', edge: 'in', newBoundaryTicks: f(895), ripple: true },
      ];

      for (const cmd of trimOps) {
        state = reduceEditorCommand(state, cmd);
        assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');
      }

      // Operations 17..24: 8 sequential ripple deletes + mid-clip splits + ripple trims
      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c1' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c4' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c0' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      const midClip = state.tracks.find((t) => t.id === 'track-v1')?.clips[2];
      expect(midClip).toBeDefined();
      if (midClip) {
        state = reduceEditorCommand(state, {
          type: 'splitClip',
          clipId: midClip.id,
          splitAtTicks: midClip.timelineStartTicks + f(20),
          rightClipId: 'c_extra_1',
        });
      }
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      const extraStart = findClipLocation(state, 'c_extra_1')!.clip.timelineStartTicks;
      state = reduceEditorCommand(state, {
        type: 'trimClip',
        clipId: 'c_extra_1',
        edge: 'out',
        newBoundaryTicks: extraStart + f(15),
        ripple: true,
      });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c7' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c9' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');

      state = reduceEditorCommand(state, { type: 'rippleDeleteClip', clipId: 'c_extra_1' });
      assertButtJoinedZeroGapZeroOverlap(state, 'track-v1');
    }
  });

  it('clamps non-ripple trims against neighbors and resolves moveClip overwrites cleanly', () => {
    let s = createEmptyProject();
    const f = (n: number) => framesToTicks(n, FPS_24);

    s = reduceEditorCommand(s, { type: 'importAsset', asset: makeVideoAsset('shot', FPS_24, 600) });
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'left',
      assetId: 'shot',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(100),
    });
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'right',
      assetId: 'shot',
      trackId: 'track-v1',
      timelineStartTicks: f(120),
      sourceInTicks: f(120),
      durationTicks: f(100),
    });

    // Non-ripple trim out on `left` past `right` clamps cleanly onto `right.timelineStartTicks`
    s = reduceEditorCommand(s, {
      type: 'trimClip',
      clipId: 'left',
      edge: 'out',
      newBoundaryTicks: f(180),
      ripple: false,
    });
    const leftClip = findClipLocation(s, 'left')!.clip;
    const rightClip = findClipLocation(s, 'right')!.clip;
    expect(leftClip.timelineStartTicks + leftClip.durationTicks).toBe(rightClip.timelineStartTicks);

    // Moving an insert clip into the middle of `right` splits `right` with zero overlap
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'insert',
      assetId: 'shot',
      trackId: 'track-v2',
      timelineStartTicks: 0,
      durationTicks: f(20),
    });
    s = reduceEditorCommand(s, {
      type: 'moveClip',
      clipId: 'insert',
      targetTrackId: 'track-v1',
      timelineStartTicks: f(150),
      overwrite: true,
    });
    assertButtJoinedZeroGapZeroOverlap(s, 'track-v1');
  });
});
