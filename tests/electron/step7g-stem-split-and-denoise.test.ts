import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRANSFORM,
  MediaAsset,
  TICKS_PER_SECOND,
} from '../../src/contracts';
import { VOICE_PRESETS } from '../../src/systems/audio-engine';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  serializeProject,
} from '../../src/systems/core';
import { separateStereoStemsWithRunner } from '../../electron/workers/stemSplitWorker';

function makeMockAudioAsset(id: string, name: string, filePath: string): MediaAsset {
  return {
    id,
    name,
    filePath,
    folderId: null,
    kind: 'audio',
    durationTicks: 8 * TICKS_PER_SECOND,
    width: 0,
    height: 0,
    fps: null,
    hasVideo: false,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'pcm_s16le',
    isVfr: false,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    fileSizeBytes: 128000,
  };
}

describe('Step 7G — Zero-Reverb Presets, Bluestein STFT/ISTFT & Atomic Stem Split', () => {
  it('enforces roomAir = 0 across all default Voice Presets and Free Scale X/Y default', () => {
    for (const preset of VOICE_PRESETS) {
      expect(preset.patch.roomAir).toBe(0);
    }
    expect(DEFAULT_TRANSFORM.uniformScale).toBe(false);
  });

  it('reconstructs stereo audio accurately through non-power-of-2 Bluestein STFT/ISTFT overlap-add', async () => {
    // Use nFft = 1536 (3 * 512, non-power-of-2 like 7680 = 15 * 512) so Bluestein path is exercised fast
    const nFft = 1536;
    const dimF = nFft / 2 + 1;
    const dimT = 8;
    const len = 12000;
    const mixL = new Float32Array(len);
    const mixR = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      mixL[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
      mixR[i] = 0.4 * Math.cos((2 * Math.PI * 660 * i) / 44100);
    }

    const { voiceL, voiceR, bgL, bgR } = await separateStereoStemsWithRunner({
      mixL,
      mixR,
      nFft,
      dimF,
      dimT,
      compensate: 1.0,
      runModel: (chunk) => chunk, // Identity mask -> 100% vocals, ~0% background
    });

    let maxErrL = 0;
    let maxErrR = 0;
    let maxBg = 0;
    // Check interior samples away from boundary ramp
    for (let i = 1024; i < len - 1024; i++) {
      maxErrL = Math.max(maxErrL, Math.abs(voiceL[i]! - mixL[i]!));
      maxErrR = Math.max(maxErrR, Math.abs(voiceR[i]! - mixR[i]!));
      maxBg = Math.max(maxBg, Math.abs(bgL[i]!), Math.abs(bgR[i]!));
    }
    expect(maxErrL).toBeLessThan(1e-3);
    expect(maxErrR).toBeLessThan(1e-3);
    expect(maxBg).toBeLessThan(1e-3);
  });

  it('aborts stem separation immediately when cancelled', async () => {
    const mix = new Float32Array(4096);
    let calls = 0;
    await expect(
      separateStereoStemsWithRunner({
        mixL: mix,
        mixR: mix,
        nFft: 1024,
        dimF: 513,
        dimT: 4,
        isCancelled: () => calls >= 1,
        runModel: (chunk) => {
          calls++;
          return chunk;
        },
      })
    ).rejects.toThrow(/cancel/i);
  });

  it('places synchronized Voice on AUDIO 01 (preserving V1 link) and Background on AUDIO 02 in 1 Undo step', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'Stem Split Test' }));
    const vidAsset: MediaAsset = {
      ...makeMockAudioAsset('vid-1', 'interview.mp4', 'C:/media/interview.mp4'),
      kind: 'video',
      hasVideo: true,
      width: 1920,
      height: 1080,
      fps: { num: 24, den: 1 },
    };
    history.execute({ type: 'importAsset', asset: vidAsset });
    history.execute({
      type: 'placeClip',
      clipId: 'v-clip',
      assetId: 'vid-1',
      trackId: 'track-v1',
      timelineStartTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      linkedClipId: 'a-clip',
    });
    history.execute({
      type: 'placeClip',
      clipId: 'a-clip',
      assetId: 'vid-1',
      trackId: 'track-a1',
      timelineStartTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      linkedClipId: 'v-clip',
    });

    const beforeSplitSnap = history.state;
    const voiceStem = makeMockAudioAsset('stem-v', 'interview_Voice.wav', 'C:/stems/interview_Voice.wav');
    const bgStem = makeMockAudioAsset('stem-bg', 'interview_Background.wav', 'C:/stems/interview_Background.wav');

    history.execute({
      type: 'applyStemSplit',
      clipId: 'a-clip',
      stemsFolderId: 'folder-stems',
      voiceAsset: voiceStem,
      backgroundAsset: bgStem,
      backgroundClipId: 'bg-clip',
    });

    const after = history.state;
    const stemsFolder = after.folders.find((f) => f.name === 'Audio Stems');
    expect(stemsFolder).toBeDefined();
    expect(after.assets.find((a) => a.id === 'stem-v')?.folderId).toBe(stemsFolder?.id);
    expect(after.assets.find((a) => a.id === 'stem-bg')?.folderId).toBe(stemsFolder?.id);

    const a1 = after.tracks.find((t) => t.id === 'track-a1')!;
    const a2 = after.tracks.find((t) => t.id === 'track-a2')!;
    expect(a1.clips[0]?.assetId).toBe('stem-v');
    expect(a1.clips[0]?.linkedClipId).toBe('v-clip');
    expect(a2.clips[0]?.id).toBe('bg-clip');
    expect(a2.clips[0]?.assetId).toBe('stem-bg');
    expect(a2.clips[0]?.timelineStartTicks).toBe(2 * TICKS_PER_SECOND);
    expect(a2.clips[0]?.sourceInTicks).toBe(1 * TICKS_PER_SECOND);
    expect(a2.clips[0]?.durationTicks).toBe(4 * TICKS_PER_SECOND);

    // Valid .yedp.json serialization & single-step Undo!
    expect(deserializeProject(serializeProject(after)).tracks.find((t) => t.id === 'track-a2')?.clips).toHaveLength(1);
    history.undo();
    expect(history.state).toEqual(beforeSplitSnap);
  });
});
