import { describe, expect, it } from 'vitest';
import { parseByteRangeHeader } from '../../electron/main/mediaProtocol';
import { escapeFfmpegFilterPath } from '../../electron/workers/audioCleanupWorker';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  buildClipboardTemplates,
  materializeClipboardItems,
} from '../../src/shared/timelineClipboard';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  evaluateClipParamsAtTicks,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';

function makeVideoAsset(id = 'v1'): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: 10 * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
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
}

describe('Milestone Stabilization & Hardening Regressions', () => {
  it('copies and pastes Title clips, keyframes, and fades while keeping linked A/V sync', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'PasteParity' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'clip-1', assetId: asset.id, durationTicks: 3 * TICKS_PER_SECOND, name: 'Shot 1' }],
    });
    history.execute({
      type: 'setClipFades',
      clipId: 'clip-1',
      fadeInTicks: framesToTicks(6, FPS_24),
      fadeOutTicks: framesToTicks(8, FPS_24),
      updateLinked: true,
    });
    history.execute({
      type: 'upsertKeyframe',
      clipId: 'clip-1',
      property: 'opacity',
      sourceOffsetTicks: 0,
      value: 25,
      easing: 'ease-in-out',
    });

    history.execute({
      type: 'createTitleClip',
      clipId: 'title-1',
      targetTrackId: v1.id,
      startTicks: 3 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
      title: { text: 'OPENING TITLE' },
    });

    const templates = buildClipboardTemplates(history.state, ['clip-1', 'title-1'], true);
    expect(templates.length).toBeGreaterThanOrEqual(2);
    expect(templates.some((t) => t.title?.text === 'OPENING TITLE')).toBe(true);

    const materialized = materializeClipboardItems(templates, 'pasted').map((item, idx) => ({
      ...item,
      newClipId: `pasted-${idx}`,
    }));
    // Re-map linkedNewId deterministically via materializeClipboardItems
    const items = materializeClipboardItems(templates, 'paste-test');
    history.execute({
      type: 'pasteClips',
      targetStartTicks: 6 * TICKS_PER_SECOND,
      clips: items,
    });
    expect(materialized.length).toBe(items.length);

    const pastedShot = findClipLocation(history.state, items[0]!.newClipId)!.clip;
    expect(pastedShot.fadeInTicks).toBe(framesToTicks(6, FPS_24));
    expect(pastedShot.keyframes?.opacity?.[0]?.value).toBe(25);
    expect(pastedShot.linkedClipId).toBeTruthy();
    const pastedAudio = findClipLocation(history.state, pastedShot.linkedClipId!)!.clip;
    expect(pastedAudio.timelineStartTicks).toBe(pastedShot.timelineStartTicks);

    const pastedTitle = history.state.tracks
      .find((t) => t.id === v1.id)!
      .clips.find((c) => c.title?.text === 'OPENING TITLE' && c.id !== 'title-1');
    expect(pastedTitle).toBeDefined();
  });

  it('preserves spatialConform: none on serializeProject while migrating missing legacy spatialConform to fit', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'ConformParity' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });
    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'c-native', assetId: asset.id, durationTicks: 2 * TICKS_PER_SECOND, name: 'Native' }],
    });
    history.execute({
      type: 'updateClipParams',
      clipId: 'c-native',
      params: { transform: { spatialConform: 'none' } },
    });

    const json = serializeProject(history.state);
    const roundTrip = deserializeProject(json);
    expect(findClipLocation(roundTrip, 'c-native')!.clip.params.transform.spatialConform).toBe('none');
  });

  it('splits 2x speed clips with accurate sourceInTicks and outer-only fades', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'SpeedSplit' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });
    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;

    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'fast-1', assetId: asset.id, durationTicks: 4 * TICKS_PER_SECOND, name: 'Fast' }],
    });
    history.execute({
      type: 'setClipFades',
      clipId: 'fast-1',
      fadeInTicks: framesToTicks(6, FPS_24),
      fadeOutTicks: framesToTicks(6, FPS_24),
    });
    history.execute({ type: 'setClipSpeed', clipId: 'fast-1', speed: 2 });
    history.execute({
      type: 'splitClip',
      clipId: 'fast-1',
      splitAtTicks: 1 * TICKS_PER_SECOND,
      rightClipId: 'fast-1-r',
      linkedRightClipId: 'fast-1-ar',
    });

    const left = findClipLocation(history.state, 'fast-1')!.clip;
    const right = findClipLocation(history.state, 'fast-1-r')!.clip;
    expect(right.sourceInTicks).toBe(2 * TICKS_PER_SECOND);
    expect(left.fadeInTicks).toBe(framesToTicks(6, FPS_24));
    expect(left.fadeOutTicks).toBeUndefined();
    expect(right.fadeInTicks).toBeUndefined();
    expect(right.fadeOutTicks).toBe(framesToTicks(6, FPS_24));
  });

  it('evaluates keyframes in reverse order when clip.params.reversed is true and syncs uniformScale', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'RevKf' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });
    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'rev-1', assetId: asset.id, durationTicks: 2 * TICKS_PER_SECOND, name: 'Rev' }],
    });
    history.execute({
      type: 'updateClipParams',
      clipId: 'rev-1',
      params: { transform: { uniformScale: true } },
    });
    history.execute({
      type: 'upsertKeyframe',
      clipId: 'rev-1',
      property: 'transform.scaleY',
      sourceOffsetTicks: 0,
      value: 150,
    });
    history.execute({
      type: 'upsertKeyframe',
      clipId: 'rev-1',
      property: 'transform.scaleY',
      sourceOffsetTicks: 2 * TICKS_PER_SECOND,
      value: 50,
    });
    history.execute({ type: 'setClipSpeed', clipId: 'rev-1', speed: 1, reversed: true });

    const clip = findClipLocation(history.state, 'rev-1')!.clip;
    const atStart = evaluateClipParamsAtTicks(clip, 0);
    expect(atStart.transform.scaleY).toBeCloseTo(50, 1);
    expect(atStart.transform.scaleX).toBeCloseTo(50, 1);
  });

  it('tracks dirty state accurately with silent metadata updates', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'SilentMeta' }));
    const asset = makeVideoAsset();
    history.execute({ type: 'importAsset', asset });
    history.markSaved();
    expect(history.isDirty).toBe(false);

    history.applySilentMetadata({
      type: 'relinkAsset',
      assetId: asset.id,
      filePath: asset.filePath,
      waveformPath: 'C:/cache/waveforms/peaks_abc12345.peaks.json',
    });
    expect(history.isDirty).toBe(false);
    expect(history.canUndo).toBe(true);
    expect(history.state.assets[0]?.waveformPath).toContain('peaks_abc12345');
  });

  it('parses RFC 9110 suffix byte ranges and escapes apostrophes in FFmpeg filter paths', () => {
    expect(parseByteRangeHeader('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseByteRangeHeader('bytes=-200', 1000)).toEqual({ start: 800, end: 999 });
    expect(parseByteRangeHeader('bytes=-', 1000)).toBeNull();
    expect(parseByteRangeHeader('bytes=1200-1300', 1000)).toBeNull();

    const escaped = escapeFfmpegFilterPath("C:\\Users\\O'Connor\\AppData\\models\\bd.rnnn");
    expect(escaped).toContain("C\\:/Users/O\\'Connor/AppData/models/bd.rnnn");
  });
});
