import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUDIO_PARAMS,
  DEFAULT_SEQUENCE_SETTINGS,
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  framesToTicks,
} from '../../src/contracts';
import {
  STUDIO_ROOM_DURATION_SEC,
  VOICE_PRESETS,
  applyVoicePreset,
  buildVoicePresetPatch,
  computeCompressorSettings,
  computeDeEsserSettings,
  computeRoomAirMix,
  detectActiveVoicePreset,
  generateStudioRoomImpulseData,
  getStudioRoomImpulseBuffer,
  resolveEffectiveAudioPath,
} from '../../src/systems/audio-engine';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';
import {
  FALLBACK_SPEECH_DENOISE_CHAIN,
  buildAudioCleanupFilterChain,
  buildAudioCleanupHash,
  resolveRnnoiseModelPath,
} from '../../electron/workers/audioCleanupWorker';

const VOICE_ASSET: MediaAsset = {
  id: 'voice-asset-1',
  name: 'ai_voiceover.wav',
  filePath: 'C:/media/ai_voiceover.wav',
  folderId: null,
  kind: 'audio',
  durationTicks: 6 * TICKS_PER_SECOND,
  width: 0,
  height: 0,
  fps: null,
  hasVideo: false,
  hasAudio: true,
  audioChannels: 2,
  sampleRateHz: 48000,
  codec: 'pcm_s16le',
  isVfr: false,
  fileSizeBytes: 512000,
  isOffline: false,
  proxyPath: null,
  waveformPath: null,
  cleanedAudioPath: null,
};

describe('Step 6E — Upgraded AI Voice DSP, Presets, Serializer & Neural/Fallback Cleanup', () => {
  it('round-trips new ClipAudioParams fields and fills backward-compatible defaults for legacy .yedp.json', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'Step 6E Audio' }));
    history.execute({ type: 'importAsset', asset: VOICE_ASSET });
    history.execute({
      type: 'placeClip',
      clipId: 'aud-1',
      assetId: VOICE_ASSET.id,
      trackId: 'track-a1',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(96, FPS_24),
      params: {
        audio: {
          volumeDb: -2.5,
          warmth: 3.5,
          voicePresence: 1.5,
          deEsser: 65,
          roomAir: 14,
          compression: 30,
          bypassFx: false,
        },
      },
    });

    const savedJson = serializeProject(history.state);
    const reloaded = deserializeProject(savedJson);
    expect(reloaded).toEqual(history.state);

    const reloadedAudio = findClipLocation(reloaded, 'aud-1')!.clip.params.audio;
    expect(reloadedAudio.warmth).toBe(3.5);
    expect(reloadedAudio.deEsser).toBe(65);
    expect(reloadedAudio.roomAir).toBe(14);
    expect(reloadedAudio.bypassFx).toBe(false);

    // Simulate a pre-Step-6E .yedp.json lacking warmth, deEsser, roomAir, and bypassFx
    const legacyRaw = JSON.parse(savedJson);
    const legacyAudio = legacyRaw.tracks.find((t: { id: string }) => t.id === 'track-a1').clips[0]
      .params.audio;
    delete legacyAudio.warmth;
    delete legacyAudio.deEsser;
    delete legacyAudio.roomAir;
    delete legacyAudio.bypassFx;

    const migrated = deserializeProject(JSON.stringify(legacyRaw));
    const migratedAudio = findClipLocation(migrated, 'aud-1')!.clip.params.audio;
    expect(migratedAudio.volumeDb).toBe(-2.5);
    expect(migratedAudio.warmth).toBe(DEFAULT_AUDIO_PARAMS.warmth);
    expect(migratedAudio.deEsser).toBe(DEFAULT_AUDIO_PARAMS.deEsser);
    expect(migratedAudio.roomAir).toBe(DEFAULT_AUDIO_PARAMS.roomAir);
    expect(migratedAudio.bypassFx).toBe(false);
  });

  it('applies 1-click Voice Presets while preserving clip levels & cleanup cache, and honors A/B Bypass', () => {
    const base = {
      ...DEFAULT_AUDIO_PARAMS,
      volumeDb: -4.0,
      pan: -15,
      noiseReductionEnabled: true,
      cleanedCachePath: 'C:/cache/audio/clean_voice.wav',
    };

    for (const preset of VOICE_PRESETS) {
      const next = applyVoicePreset(base, preset.id);
      expect(next.volumeDb).toBe(-4.0);
      expect(next.pan).toBe(-15);
      expect(next.noiseReductionEnabled).toBe(true);
      expect(next.cleanedCachePath).toBe('C:/cache/audio/clean_voice.wav');
      expect(next.bypassFx).toBe(false);
      expect(detectActiveVoicePreset(next)).toBe(preset.id);
    }

    const deHarsh = applyVoicePreset(base, 'de-harsh-ai');
    expect(deHarsh.warmth).toBeGreaterThan(0);
    expect(deHarsh.deEsser).toBeGreaterThanOrEqual(50);
    expect(deHarsh.roomAir).toBe(0);

    // Custom tweak switches active preset detection to 'custom'
    const custom = { ...deHarsh, warmth: 9.5 };
    expect(detectActiveVoicePreset(custom)).toBe('custom');

    // Reset via Flat preset restores flat EQ/De-Esser/Room
    const reset = { ...custom, ...buildVoicePresetPatch('flat') };
    expect(detectActiveVoicePreset(reset)).toBe('flat');
    expect(reset.warmth).toBe(0);
    expect(reset.deEsser).toBe(0);
    expect(reset.roomAir).toBe(0);

    // A/B Bypass Audio FX forces neutral DSP & raw filePath resolution
    const bypassed = { ...deHarsh, bypassFx: true };
    expect(resolveEffectiveAudioPath(VOICE_ASSET, deHarsh)).toBe('C:/cache/audio/clean_voice.wav');
    expect(resolveEffectiveAudioPath(VOICE_ASSET, bypassed)).toBe(VOICE_ASSET.filePath);
    expect(computeDeEsserSettings(80, true).ratio).toBe(1);
    expect(computeDeEsserSettings(80, true).postCutDb).toBe(0);
    expect(computeCompressorSettings(75, true).ratio).toBe(1);
    expect(computeRoomAirMix(30, true)).toEqual({ dryGain: 1, wetGain: 0 });

    // Active DSP math scales cleanly
    const activeDeEss = computeDeEsserSettings(65, false);
    expect(activeDeEss.preEmphasisDb).toBeGreaterThan(0);
    expect(activeDeEss.postCutDb).toBeLessThan(-activeDeEss.preEmphasisDb);
    const activeRoom = computeRoomAirMix(20, false);
    expect(activeRoom.wetGain).toBeCloseTo(0.2, 4);
    expect(activeRoom.dryGain).toBeLessThan(1);
  });

  it('generates 100% deterministic stereo studio room impulse responses for live & offline parity', () => {
    const irA = generateStudioRoomImpulseData(DEFAULT_SEQUENCE_SETTINGS.sampleRateHz);
    const irB = generateStudioRoomImpulseData(DEFAULT_SEQUENCE_SETTINGS.sampleRateHz);

    expect(irA.length).toBe(Math.round(STUDIO_ROOM_DURATION_SEC * 48000));
    expect(Array.from(irA.left)).toEqual(Array.from(irB.left));
    expect(Array.from(irA.right)).toEqual(Array.from(irB.right));

    // Verify stereo decorrelation (L !== R) and bounded non-zero energy
    let diffEnergy = 0;
    let maxPeak = 0;
    for (let i = 0; i < irA.length; i++) {
      const l = irA.left[i]!;
      const r = irA.right[i]!;
      diffEnergy += Math.abs(l - r);
      maxPeak = Math.max(maxPeak, Math.abs(l), Math.abs(r));
    }
    expect(diffEnergy).toBeGreaterThan(0.5);
    expect(maxPeak).toBeGreaterThan(0.05);
    expect(maxPeak).toBeLessThanOrEqual(0.95);

    // Verify BaseAudioContext buffer population parity (simulating AudioContext & OfflineAudioContext)
    const makeFakeCtx = (): BaseAudioContext => {
      const ch0 = new Float32Array(irA.length);
      const ch1 = new Float32Array(irA.length);
      return {
        sampleRate: 48000,
        createBuffer: (_channels: number, length: number, sampleRate: number) =>
          ({
            numberOfChannels: 2,
            length,
            sampleRate,
            getChannelData: (c: number) => (c === 0 ? ch0 : ch1),
          }) as unknown as AudioBuffer,
      } as unknown as BaseAudioContext;
    };

    const liveBuf = getStudioRoomImpulseBuffer(makeFakeCtx());
    const offlineBuf = getStudioRoomImpulseBuffer(makeFakeCtx());
    expect(Array.from(liveBuf.getChannelData(0))).toEqual(Array.from(offlineBuf.getChannelData(0)));
    expect(Array.from(liveBuf.getChannelData(1))).toEqual(Array.from(offlineBuf.getChannelData(1)));
  });

  it('uses FFmpeg arnndn when an .rnnn model exists in bin/models and falls back safely otherwise', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yedp-rnnoise-test-'));
    const emptyModelsDir = path.join(tmpRoot, 'empty-models');
    const populatedModelsDir = path.join(tmpRoot, 'models');
    fs.mkdirSync(emptyModelsDir, { recursive: true });
    fs.mkdirSync(populatedModelsDir, { recursive: true });

    try {
      expect(resolveRnnoiseModelPath(emptyModelsDir)).toBeNull();

      // Fallback chain when no .rnnn model is present
      const fallbackOnly = buildAudioCleanupFilterChain(true, false, null);
      expect(fallbackOnly).toBe(FALLBACK_SPEECH_DENOISE_CHAIN);
      expect(fallbackOnly).toBe('highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick');

      const fallbackWithNorm = buildAudioCleanupFilterChain(true, true, null);
      expect(fallbackWithNorm).toBe(
        'highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick,loudnorm=I=-16:TP=-1.5:LRA=11'
      );

      // Populate dummy .rnnn model file and verify neural arnndn filter chain + hash separation
      const dummyModel = path.join(populatedModelsDir, 'bd.rnnn');
      fs.writeFileSync(dummyModel, 'rnnoise-weights-placeholder');

      const resolved = resolveRnnoiseModelPath(populatedModelsDir);
      expect(resolved).toBe(dummyModel);

      const neuralChain = buildAudioCleanupFilterChain(true, true, resolved);
      expect(neuralChain).toContain('highpass=f=80,arnndn=m=');
      expect(neuralChain).toContain('bd.rnnn');
      expect(neuralChain).toContain(',adeclick,loudnorm=I=-16:TP=-1.5:LRA=11');
      if (process.platform === 'win32') {
        expect(neuralChain).toContain('\\:');
      }

      const hashFallback = buildAudioCleanupHash('C:/a.wav', 100, 50, true, true, null);
      const hashNeural = buildAudioCleanupHash('C:/a.wav', 100, 50, true, true, resolved);
      expect(hashNeural).not.toBe(hashFallback);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
