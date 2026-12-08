import { describe, expect, it } from 'vitest';
import {
  PaletteCommandItem,
  filterPaletteCommands,
} from '../../src/app-shell/commandPaletteItems';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, snapTicksToFrame } from '../../src/contracts';
import {
  DEFAULT_AUTO_DUCK_OPTIONS,
  buildAutoDuckVolumeKeyframes,
  detectDialogueActivitySpans,
} from '../../src/systems/audio-engine';
import { CommandHistory, createEmptyProject, reduceEditorCommand } from '../../src/systems/core';

function makeAudioAsset(id: string, durationSec: number): MediaAsset {
  return {
    id,
    name: `${id}.wav`,
    filePath: `C:/media/${id}.wav`,
    folderId: null,
    kind: 'audio',
    durationTicks: durationSec * TICKS_PER_SECOND,
    width: 0,
    height: 0,
    fps: null,
    hasVideo: false,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'PCM',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 8E: Dialogue Auto-Ducking & Fuzzy Command Palette', () => {
  it('generates smooth, frame-snapped auto-duck keyframes with zero redundant flat points', () => {
    const dlgAsset = makeAudioAsset('dlg', 10);
    const musAsset = makeAudioAsset('mus', 10);
    let p = createEmptyProject({ projectName: 'DuckTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset: dlgAsset });
    p = reduceEditorCommand(p, { type: 'importAsset', asset: musAsset });
    const a1 = p.tracks.find((t) => t.kind === 'audio')!;
    const a2 = p.tracks.filter((t) => t.kind === 'audio')[1]!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'c-dlg',
      assetId: dlgAsset.id,
      trackId: a1.id,
      timelineStartTicks: 0,
      durationTicks: 10 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'c-mus',
      assetId: musAsset.id,
      trackId: a2.id,
      timelineStartTicks: 0,
      durationTicks: 10 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });

    const dlgClip = p.tracks.find((t) => t.id === a1.id)!.clips[0]!;
    const musClip = p.tracks.find((t) => t.id === a2.id)!.clips[0]!;

    // 100 peaks across 10s (10 peaks/sec): speech at [2s..4s] and [7s..8.5s]
    const peaks = new Float32Array(100);
    for (let i = 20; i < 40; i++) peaks[i] = 0.75;
    for (let i = 70; i < 85; i++) peaks[i] = 0.65;

    const spans = detectDialogueActivitySpans(peaks, dlgAsset.durationTicks, dlgClip, 55, FPS_24);
    expect(spans).toHaveLength(2);

    const kfs = buildAutoDuckVolumeKeyframes({
      targetClip: musClip,
      baseVolumeDb: 0,
      spans,
      options: DEFAULT_AUTO_DUCK_OPTIONS,
      fps: FPS_24,
    });

    // Two distinct ducking envelopes -> [pre, duckStart, duckEnd, post] * 2 = 8 keyframes
    expect(kfs).toHaveLength(8);
    expect(kfs[0]!.value).toBe(0);
    expect(kfs[1]!.value).toBe(-12);
    expect(kfs[2]!.value).toBe(-12);
    expect(kfs[3]!.value).toBe(0);
    for (const kf of kfs) {
      expect(Number.isSafeInteger(kf.sourceOffsetTicks)).toBe(true);
      expect(snapTicksToFrame(kf.sourceOffsetTicks, FPS_24)).toBe(kf.sourceOffsetTicks);
    }

    // No 3 consecutive points with identical values
    for (let i = 1; i < kfs.length - 1; i++) {
      const sameAsBoth =
        Math.abs(kfs[i - 1]!.value - kfs[i]!.value) < 0.01 &&
        Math.abs(kfs[i + 1]!.value - kfs[i]!.value) < 0.01;
      expect(sameAsBoth).toBe(false);
    }

    // 1-step Undo via CommandHistory
    const history = new CommandHistory(p);
    history.execute({
      type: 'setPropertyKeyframes',
      clipId: 'c-mus',
      property: 'audio.volumeDb',
      keyframes: kfs,
    });
    expect(history.state.tracks.find((t) => t.id === a2.id)!.clips[0]!.keyframes?.['audio.volumeDb']).toHaveLength(8);
    history.undo();
    expect(history.state.tracks.find((t) => t.id === a2.id)!.clips[0]!.keyframes?.['audio.volumeDb']).toBeUndefined();
  });

  it('filters and ranks Command Palette items with fuzzy matching', () => {
    const noop = (): void => {};
    const items: PaletteCommandItem[] = [
      { id: '1', category: 'Tool', label: 'Blade / Split Tool', shortcut: 'C', run: noop },
      { id: '2', category: 'Sequence', label: 'Aspect: 9:16 Vertical (1080×1920)', keywords: 'reels', run: noop },
      { id: '3', category: 'Audio Mix', label: 'Auto-Duck Under Dialogue', keywords: 'music volume', run: noop },
    ];

    expect(filterPaletteCommands(items, '9:16')[0]?.id).toBe('2');
    expect(filterPaletteCommands(items, 'bld')[0]?.id).toBe('1');
    expect(filterPaletteCommands(items, 'duck')[0]?.id).toBe('3');
    expect(filterPaletteCommands(items, 'zzzzzz')).toHaveLength(0);
  });
});
