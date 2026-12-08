import { describe, expect, it } from 'vitest';
import {
  parseFfprobeTagsMeta,
  parsePngTextChunksFromBuffer,
} from '../../electron/workers/generationMetaParser';
import { parseFfprobeJson } from '../../electron/workers/probeWorker';
import { parseScdetOutput } from '../../electron/workers/sceneCutWorker';
import { MediaAsset, TICKS_PER_SECOND } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  reduceEditorCommand,
} from '../../src/systems/core';

function makeVideoAsset(id: string, durationSec: number): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: durationSec * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: { num: 24, den: 1 },
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'H264',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

function buildPngWithTextChunk(keyword: string, text: string): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const payload = Buffer.concat([
    Buffer.from(keyword, 'latin1'),
    Buffer.from([0]),
    Buffer.from(text, 'utf8'),
  ]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(payload.length, 0);
  const type = Buffer.from('tEXt', 'latin1');
  const crc = Buffer.alloc(4);
  const iend = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  return Buffer.concat([sig, len, type, payload, crc, iend]);
}

describe('Step 8D: Source Sub-Clip I/O, Scene Cut Detection & AI Metadata', () => {
  it('splits a linked Video+Audio clip at multiple points in 1 Undo step', () => {
    const asset = makeVideoAsset('reel', 10);
    let p = createEmptyProject({ projectName: 'SceneCutTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;
    const a1 = p.tracks.find((t) => t.kind === 'audio')!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'v-main',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 9 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      linkedClipId: 'a-main',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'a-main',
      assetId: asset.id,
      trackId: a1.id,
      timelineStartTicks: 0,
      durationTicks: 9 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      linkedClipId: 'v-main',
    });

    const history = new CommandHistory(p);
    history.execute({
      type: 'splitClipAtPoints',
      clipId: 'v-main',
      cutTicksList: [3 * TICKS_PER_SECOND, 6 * TICKS_PER_SECOND],
      splitLinked: true,
      idPrefix: 'sc',
    });

    const vClips = history.state.tracks.find((t) => t.id === v1.id)!.clips;
    const aClips = history.state.tracks.find((t) => t.id === a1.id)!.clips;
    expect(vClips).toHaveLength(3);
    expect(aClips).toHaveLength(3);
    expect(vClips.map((c) => c.durationTicks)).toEqual([
      3 * TICKS_PER_SECOND,
      3 * TICKS_PER_SECOND,
      3 * TICKS_PER_SECOND,
    ]);
    expect(vClips[1]!.sourceInTicks).toBe(4 * TICKS_PER_SECOND);
    expect(vClips[2]!.sourceInTicks).toBe(7 * TICKS_PER_SECOND);
    expect(vClips[1]!.linkedClipId).toBe(aClips[1]!.id);

    history.undo();
    expect(history.state.tracks.find((t) => t.id === v1.id)!.clips).toHaveLength(1);
  });

  it('places Source I/O sub-clips via Insert (ripple) and Overwrite', () => {
    const asset = makeVideoAsset('src', 12);
    let p = createEmptyProject({ projectName: 'SubclipTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'existing',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 2 * TICKS_PER_SECOND,
      durationTicks: 3 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });

    // Insert 2s sub-clip [sourceIn=4s, dur=2s] at 2s -> pushes 'existing' to 4s
    const inserted = reduceEditorCommand(p, {
      type: 'placeSourceSubclip',
      assetId: asset.id,
      startTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
      mode: 'insert',
      targetVideoTrackId: v1.id,
      videoClipId: 'sub-ins',
    });
    const insClips = inserted.tracks.find((t) => t.id === v1.id)!.clips;
    expect(insClips).toHaveLength(2);
    expect(insClips[0]!.id).toBe('sub-ins');
    expect(insClips[0]!.sourceInTicks).toBe(4 * TICKS_PER_SECOND);
    expect(insClips[1]!.timelineStartTicks).toBe(4 * TICKS_PER_SECOND);

    // Overwrite 2s sub-clip at 2s -> trims/overwrites 'existing' without moving its tail
    const overwritten = reduceEditorCommand(p, {
      type: 'placeSourceSubclip',
      assetId: asset.id,
      startTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 5 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
      mode: 'overwrite',
      targetVideoTrackId: v1.id,
      videoClipId: 'sub-ovr',
    });
    const ovrClips = overwritten.tracks.find((t) => t.id === v1.id)!.clips;
    expect(ovrClips[0]!.id).toBe('sub-ovr');
    expect(ovrClips[1]!.timelineStartTicks).toBe(4 * TICKS_PER_SECOND);
    expect(ovrClips[1]!.durationTicks).toBe(1 * TICKS_PER_SECOND);
  });

  it('parses PNG A1111/ComfyUI chunks, ffprobe tags, scdet output, and updates asset notes', () => {
    const a1111Png = buildPngWithTextChunk(
      'parameters',
      'cinematic portrait, neon rain\nNegative prompt: blurry, lowres\nSteps: 28, Seed: 987654321, Model: flux_dev'
    );
    const meta1 = parsePngTextChunksFromBuffer(a1111Png);
    expect(meta1?.prompt).toBe('cinematic portrait, neon rain');
    expect(meta1?.negativePrompt).toBe('blurry, lowres');
    expect(meta1?.seed).toBe('987654321');
    expect(meta1?.model).toBe('flux_dev');

    const comfyPng = buildPngWithTextChunk(
      'prompt',
      JSON.stringify({
        '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'wan2.1.safetensors' } },
        '2': { class_type: 'CLIPTextEncode', inputs: { text: 'aerial drone shot over ocean' } },
        '3': { class_type: 'KSampler', inputs: { seed: 424242 } },
      })
    );
    const meta2 = parsePngTextChunksFromBuffer(comfyPng);
    expect(meta2?.prompt).toBe('aerial drone shot over ocean');
    expect(meta2?.seed).toBe('424242');
    expect(meta2?.model).toBe('wan2.1.safetensors');

    const probe = parseFfprobeJson('C:/media/ai_shot.mp4', 4096, {
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 1280, height: 720, r_frame_rate: '24/1', duration: '4.0' }],
      format: { duration: '4.0', tags: { comment: 'golden hour desert\nSteps: 20, Seed: 112233' } },
    });
    expect(probe.generationMeta?.prompt).toBe('golden hour desert');
    expect(probe.generationMeta?.seed).toBe('112233');
    expect(parseFfprobeTagsMeta({ description: 'handheld tracking shot' })?.prompt).toBe(
      'handheld tracking shot'
    );

    expect(parseScdetOutput('frame:10 lavfi.scd.time=1.25\nlavfi.scd.time=3.5\n')).toEqual([1.25, 3.5]);

    const asset = makeVideoAsset('notes-a', 5);
    let p = createEmptyProject({ projectName: 'NotesTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    p = reduceEditorCommand(p, { type: 'updateAssetNotes', assetId: asset.id, notes: 'Best take for intro' });
    expect(p.assets[0]?.generationMeta?.notes).toBe('Best take for intro');
  });
});
