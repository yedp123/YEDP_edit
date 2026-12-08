import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUDIO_PARAMS,
  DEFAULT_SEQUENCE_SETTINGS,
  MediaAsset,
  PROJECT_SCHEMA_VERSION,
  ProjectState,
  TICKS_PER_SECOND,
  createDefaultClipParams,
} from '../../src/contracts';
import {
  computeCompressorSettings,
  dbToLinearGain,
  dbfsToNormalized,
  linearToDbfs,
  resolveEffectiveAudioPath,
} from '../../src/systems/audio-engine';
import {
  buildAudioCleanupFilterChain,
  buildAudioCleanupHash,
} from '../../electron/workers/audioCleanupWorker';
import { buildExportFilterPlan } from '../../electron/workers/exportFilterBuilder';

const SAMPLE_ASSET: MediaAsset = {
  id: 'asset-a1',
  name: 'dialogue.mp4',
  filePath: 'C:/media/dialogue.mp4',
  folderId: null,
  kind: 'video',
  durationTicks: 5 * TICKS_PER_SECOND,
  width: 1920,
  height: 1080,
  fps: DEFAULT_SEQUENCE_SETTINGS.fps,
  hasVideo: true,
  hasAudio: true,
  audioChannels: 2,
  sampleRateHz: 48000,
  codec: 'h264',
  isVfr: false,
  fileSizeBytes: 2048,
  isOffline: false,
  proxyPath: null,
  waveformPath: null,
  cleanedAudioPath: null,
};

describe('Phase 3 Audio Engine & Cleanup Worker', () => {
  it('computes dBFS, linear gain, and compression settings accurately', () => {
    expect(dbToLinearGain(0)).toBeCloseTo(1, 5);
    expect(dbToLinearGain(-6)).toBeCloseTo(0.501187, 4);
    expect(dbToLinearGain(-48)).toBe(0);

    expect(linearToDbfs(1)).toBe(0);
    expect(linearToDbfs(0)).toBe(-60);
    expect(dbfsToNormalized(-60)).toBe(0);
    expect(dbfsToNormalized(0)).toBe(1);

    const bypass = computeCompressorSettings(0);
    expect(bypass.ratio).toBe(1);
    expect(bypass.makeupGain).toBe(1);

    const heavy = computeCompressorSettings(100);
    expect(heavy.thresholdDb).toBe(-28);
    expect(heavy.ratio).toBe(8);
    expect(heavy.makeupGain).toBeGreaterThan(1);
  });

  it('resolves cleanedCachePath non-destructively when NR or Normalize is enabled', () => {
    expect(resolveEffectiveAudioPath(SAMPLE_ASSET, DEFAULT_AUDIO_PARAMS)).toBe(SAMPLE_ASSET.filePath);

    expect(
      resolveEffectiveAudioPath(SAMPLE_ASSET, {
        ...DEFAULT_AUDIO_PARAMS,
        noiseReductionEnabled: true,
        cleanedCachePath: 'C:/cache/audio/clean_abc.wav',
      })
    ).toBe('C:/cache/audio/clean_abc.wav');

    expect(
      resolveEffectiveAudioPath(SAMPLE_ASSET, {
        ...DEFAULT_AUDIO_PARAMS,
        noiseReductionEnabled: false,
        normalizeVoiceEnabled: false,
        cleanedCachePath: 'C:/cache/audio/clean_abc.wav',
      })
    ).toBe(SAMPLE_ASSET.filePath);
  });

  it('builds upgraded FFmpeg speech cleanup + loudnorm filter chains and deterministic cache hashes', () => {
    expect(buildAudioCleanupFilterChain(true, false, null)).toBe(
      'highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick'
    );
    expect(buildAudioCleanupFilterChain(false, true, null)).toBe('loudnorm=I=-16:TP=-1.5:LRA=11');
    expect(buildAudioCleanupFilterChain(true, true, null)).toBe(
      'highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick,loudnorm=I=-16:TP=-1.5:LRA=11'
    );

    const h1 = buildAudioCleanupHash('C:/media/dialogue.mp4', 2048, 1000, true, false, null);
    const h2 = buildAudioCleanupHash('C:/media/dialogue.mp4', 2048, 1000, true, true, null);
    expect(h1).toHaveLength(16);
    expect(h1).not.toBe(h2);
  });

  it('skips FFmpeg [aout] filtergraph when preRenderedAudioPath is supplied', () => {
    const project: ProjectState = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      projectId: 'proj-audio-test',
      projectName: 'Audio Export Parity',
      createdAtIso: '2026-11-30T00:00:00.000Z',
      updatedAtIso: '2026-11-30T00:00:00.000Z',
      sequence: DEFAULT_SEQUENCE_SETTINGS,
      folders: [],
      assets: [SAMPLE_ASSET],
      tracks: [
        {
          id: 'v1',
          name: 'VIDEO 01',
          kind: 'video',
          visible: true,
          muted: false,
          solo: false,
          locked: false,
          clips: [
            {
              id: 'clip-1',
              assetId: SAMPLE_ASSET.id,
              trackId: 'v1',
              name: 'dialogue.mp4',
              timelineStartTicks: 0,
              durationTicks: 2 * TICKS_PER_SECOND,
              sourceInTicks: 0,
              linkedClipId: null,
              params: createDefaultClipParams(),
            },
          ],
          transitions: [],
        },
      ],
      markers: [],
    };

    const plan = buildExportFilterPlan({
      jobId: 'job-1',
      project,
      outputPath: 'C:/out/test.mp4',
      width: 1920,
      height: 1080,
      fps: DEFAULT_SEQUENCE_SETTINGS.fps,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
      preRenderedAudioPath: 'C:/tmp/yedp-mix-job-1.wav',
    });

    expect(plan.hasAudioOut).toBe(true);
    expect(plan.filterScript).not.toContain('[aout]');
    expect(plan.filterScript).toContain('[vout]');
  });
});
