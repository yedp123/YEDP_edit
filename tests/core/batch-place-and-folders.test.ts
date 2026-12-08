import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import { computeRangeSelection } from '../../src/shared/assetDragHelpers';
import {
  CommandHistory,
  createEmptyProject,
  reduceEditorCommand,
} from '../../src/systems/core';

function makeAsset(
  id: string,
  kind: 'video' | 'audio' | 'image',
  totalFrames: number
): MediaAsset {
  return {
    id,
    name: `${id}.${kind === 'video' ? 'mp4' : kind === 'audio' ? 'wav' : 'png'}`,
    filePath: `C:/media/${id}`,
    folderId: null,
    kind,
    durationTicks: kind === 'image' ? 0 : framesToTicks(totalFrames, FPS_24),
    width: kind === 'audio' ? 0 : 1920,
    height: kind === 'audio' ? 0 : 1080,
    fps: kind === 'video' ? FPS_24 : null,
    hasVideo: kind === 'video',
    hasAudio: kind === 'video' || kind === 'audio',
    audioChannels: kind === 'image' ? 0 : 2,
    sampleRateHz: kind === 'image' ? 0 : 48000,
    codec: kind === 'video' ? 'h264' : kind === 'audio' ? 'pcm_s16le' : 'png',
    isVfr: false,
    fileSizeBytes: 5_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 6B — Multi-Asset Folder Moves & Sequential Batch Placement', () => {
  it('moves multiple assets into a folder and back to root, and computes Shift+Click range selection', () => {
    let s = createEmptyProject();
    s = reduceEditorCommand(s, { type: 'createFolder', folderId: 'f-broll', name: 'B-Roll' });
    const ids = ['a1', 'a2', 'a3', 'a4'];
    for (const id of ids) {
      s = reduceEditorCommand(s, { type: 'importAsset', asset: makeAsset(id, 'video', 48) });
    }

    expect(computeRangeSelection(ids, 'a2', 'a4')).toEqual(['a2', 'a3', 'a4']);
    expect(computeRangeSelection(ids, 'a4', 'a1')).toEqual(['a1', 'a2', 'a3', 'a4']);

    for (const id of ['a1', 'a2', 'a3']) {
      s = reduceEditorCommand(s, { type: 'moveAssetToFolder', assetId: id, folderId: 'f-broll' });
    }
    expect(s.assets.filter((a) => a.folderId === 'f-broll').map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
    expect(s.assets.find((a) => a.id === 'a4')?.folderId).toBeNull();

    s = reduceEditorCommand(s, { type: 'moveAssetToFolder', assetId: 'a2', folderId: null });
    expect(s.assets.find((a) => a.id === 'a2')?.folderId).toBeNull();
  });

  it('places 5 clips back-to-back sequentially with exact 0-tick gaps and single-step Undo/Redo', () => {
    let base = createEmptyProject();
    const assetIds = ['v1', 'v2', 'v3', 'v4', 'v5'];
    for (let i = 0; i < assetIds.length; i++) {
      base = reduceEditorCommand(base, {
        type: 'importAsset',
        asset: makeAsset(assetIds[i]!, 'video', 24 * (i + 1)),
      });
    }

    const history = new CommandHistory(base);
    const startTicks = framesToTicks(12, FPS_24);

    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks,
      items: assetIds.map((assetId, idx) => ({
        clipId: `clip-${idx}`,
        assetId,
      })),
    });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    expect(v1.clips).toHaveLength(5);
    expect(v1.clips[0]!.timelineStartTicks).toBe(startTicks);

    for (let i = 0; i < v1.clips.length - 1; i++) {
      const curr = v1.clips[i]!;
      const next = v1.clips[i + 1]!;
      expect(curr.timelineStartTicks + curr.durationTicks).toBe(next.timelineStartTicks);
    }

    // One single Undo removes all 5 clips
    expect(history.canUndo).toBe(true);
    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(0);
    expect(history.canUndo).toBe(false);

    // One single Redo restores all 5 clips
    history.redo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(5);
  });

  it('smart-routes mixed visual and pure-audio assets to Video and Audio tracks sequentially', () => {
    let base = createEmptyProject();
    base = reduceEditorCommand(base, { type: 'importAsset', asset: makeAsset('v1', 'video', 48) });
    base = reduceEditorCommand(base, { type: 'importAsset', asset: makeAsset('img1', 'image', 0) });
    base = reduceEditorCommand(base, { type: 'importAsset', asset: makeAsset('aud1', 'audio', 72) });
    base = reduceEditorCommand(base, { type: 'importAsset', asset: makeAsset('aud2', 'audio', 24) });

    const history = new CommandHistory(base);
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks: 0,
      spawnLinkedAudio: false,
      items: [
        { clipId: 'c1', assetId: 'v1' },
        { clipId: 'c2', assetId: 'aud1' },
        { clipId: 'c3', assetId: 'img1' },
        { clipId: 'c4', assetId: 'aud2' },
      ],
    });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    const a1 = history.state.tracks.find((t) => t.id === 'track-a1')!;

    expect(v1.clips.map((c) => c.assetId)).toEqual(['v1', 'img1']);
    expect(v1.clips[0]!.timelineStartTicks + v1.clips[0]!.durationTicks).toBe(
      v1.clips[1]!.timelineStartTicks
    );
    expect(v1.clips[1]!.durationTicks).toBe(framesToTicks(120, FPS_24));

    expect(a1.clips.map((c) => c.assetId)).toEqual(['aud1', 'aud2']);
    expect(a1.clips[0]!.timelineStartTicks + a1.clips[0]!.durationTicks).toBe(
      a1.clips[1]!.timelineStartTicks
    );

    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(0);
    expect(history.state.tracks.find((t) => t.id === 'track-a1')!.clips).toHaveLength(0);
  });
});
