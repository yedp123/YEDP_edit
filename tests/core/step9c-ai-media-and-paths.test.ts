import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'yedp-step9c-test-'));

vi.mock('electron', () => ({
  app: {
    getPath: () => tempUserData,
  },
}));

import { getAiStagingRoot, resolveProjectAiMediaDir } from '../../electron/main/projectMediaPaths';
import { consolidateProjectAiMedia } from '../../electron/workers/aiMediaConsolidator';
import { resolveUpscaleOutputPath } from '../../electron/workers/upscaleWorker';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  applyProjectPathMap,
  createEmptyProject,
  reduceEditorCommand,
  relativizeProjectPaths,
  resolveProjectPaths,
} from '../../src/systems/core';

function makeAsset(id: string, filePath: string): MediaAsset {
  return {
    id,
    name: path.basename(filePath),
    filePath,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(48, FPS_24),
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
    thumbnailPath: null,
  };
}

describe('Step 9C: AI_Media Storage, Cache-Purge Immunity & Portable Relative Paths', () => {
  it('relativizes and resolves project-local paths across moved project folders while keeping external paths intact', () => {
    let state = createEmptyProject({ projectName: 'Portable' });
    const localAsset = makeAsset('a1', 'D:\\SceneA\\Media\\shot01.mp4');
    const upAsset = {
      ...makeAsset('a1_up', 'd:\\scenea\\AI_Media\\Upscaled\\shot01_2x.mp4'),
      proxyPath: 'D:\\SceneA\\.yedp-cache\\proxies\\abc.mp4',
    };
    const extAsset = makeAsset('a_ext', 'C:\\SharedStock\\music.mp4');
    state = { ...state, assets: [localAsset, upAsset, extAsset] };

    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1_up',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: TICKS_PER_SECOND,
      params: {
        mask: { aiMattePath: 'D:\\SceneA\\AI_Media\\Masks\\matte_1234.mp4', aiMatteEnabled: true },
        audio: { cleanedCachePath: 'D:\\SceneA\\AI_Media\\Audio_Cleaned\\clean_1234.wav' },
      },
    });

    const relState = relativizeProjectPaths(state, 'D:\\SceneA');
    expect(relState.assets[0]!.filePath).toBe('./Media/shot01.mp4');
    expect(relState.assets[1]!.filePath).toBe('./AI_Media/Upscaled/shot01_2x.mp4');
    expect(relState.assets[1]!.proxyPath).toBe('./.yedp-cache/proxies/abc.mp4');
    expect(relState.assets[2]!.filePath).toBe('C:\\SharedStock\\music.mp4');

    const movedClip = relState.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(movedClip.params.mask.aiMattePath).toBe('./AI_Media/Masks/matte_1234.mp4');
    expect(movedClip.params.audio.cleanedCachePath).toBe('./AI_Media/Audio_Cleaned/clean_1234.wav');

    const resolvedMoved = resolveProjectPaths(relState, 'E:\\Moved\\SceneA');
    expect(resolvedMoved.assets[0]!.filePath).toBe('E:\\Moved\\SceneA\\Media\\shot01.mp4');
    expect(resolvedMoved.assets[1]!.filePath).toBe('E:\\Moved\\SceneA\\AI_Media\\Upscaled\\shot01_2x.mp4');
    expect(resolvedMoved.assets[2]!.filePath).toBe('C:\\SharedStock\\music.mp4');
    const resolvedClip = resolvedMoved.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(resolvedClip.params.mask.aiMattePath).toBe('E:\\Moved\\SceneA\\AI_Media\\Masks\\matte_1234.mp4');
  });

  it('preserves AI_Media/ and Exports_AI/ paths on reduceClearProjectCachePaths while clearing disposable cache', () => {
    let state = createEmptyProject({ projectName: 'PurgeImmunity' });
    const orig = makeAsset('orig', 'D:\\Proj\\Media\\clip.mp4');
    const rife = {
      ...makeAsset('rife', 'D:\\Proj\\AI_Media\\Interpolated\\rife_abc_rife-2x.mp4'),
      proxyPath: 'D:\\Proj\\.yedp-cache\\proxies\\p1.mp4',
      waveformPath: 'D:\\Proj\\.yedp-cache\\waveforms\\w1.peaks.json',
      thumbnailPath: 'D:\\Proj\\.yedp-cache\\thumbnails\\t1.json',
    };
    state = { ...state, assets: [orig, rife] };
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'rife',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: TICKS_PER_SECOND,
      params: {
        mask: { aiMattePath: 'D:\\Proj\\AI_Media\\Masks\\matte_999.mp4', aiMatteEnabled: true },
        audio: { cleanedCachePath: 'D:\\Proj\\AI_Media\\Audio_Cleaned\\clean_999.wav' },
      },
    });
    const trackV1 = state.tracks.find((t) => t.id === 'track-v1')!;
    state = {
      ...state,
      tracks: state.tracks.map((t) =>
        t.id === trackV1.id
          ? {
              ...t,
              clips: [
                {
                  ...t.clips[0]!,
                  originalAssetId: 'orig',
                  upscaledVariants: [{ mode: 'rife-2x', assetId: 'rife', label: 'RIFE 2x' }],
                },
              ],
            }
          : t
      ),
    };

    const purged = reduceEditorCommand(state, {
      type: 'clearProjectCachePaths',
      cacheRoot: 'D:\\Proj\\.yedp-cache',
    });
    const purgedClip = purged.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(purgedClip.assetId).toBe('rife');
    expect(purgedClip.params.mask.aiMattePath).toBe('D:\\Proj\\AI_Media\\Masks\\matte_999.mp4');
    expect(purgedClip.params.mask.aiMatteEnabled).toBe(true);
    expect(purgedClip.params.audio.cleanedCachePath).toBe('D:\\Proj\\AI_Media\\Audio_Cleaned\\clean_999.wav');
    expect(purged.assets[1]!.proxyPath).toBeNull();
    expect(purged.assets[1]!.waveformPath).toBeNull();
    expect(purged.assets[1]!.thumbnailPath).toBeNull();
  });

  it('produces distinct upscale paths for different trim hashes and routes unsaved AI renders outside .yedp-cache', () => {
    const out1 = resolveUpscaleOutputPath('clip.mp4', '2x-fast', 'D:\\P\\scene.yedp.json', 'D:\\C', 'aaaa1111');
    const out2 = resolveUpscaleOutputPath('clip.mp4', '2x-fast', 'D:\\P\\scene.yedp.json', 'D:\\C', 'bbbb2222');
    expect(out1).not.toBe(out2);
    expect(out1).toBe(path.join('D:\\P', 'AI_Media', 'Upscaled', 'clip_2x_aaaa1111.mp4'));

    const unsavedDir = resolveProjectAiMediaDir(null, 'Masks');
    expect(unsavedDir).toBe(path.join(getAiStagingRoot(), 'Masks'));
    expect(unsavedDir.toLowerCase()).not.toContain('.yedp-cache');
  });

  it('consolidates staged AI files into <projectDir>/AI_Media/ on save and remaps paths', async () => {
    const stageMasks = resolveProjectAiMediaDir(null, 'Masks');
    await fs.promises.mkdir(stageMasks, { recursive: true });
    const stagedMatte = path.join(stageMasks, 'matte_deadbeef.mp4');
    await fs.promises.writeFile(stagedMatte, Buffer.from('fake-matte-data'));

    const projDir = path.join(tempUserData, 'SavedProj');
    const targetProj = path.join(projDir, 'MyScene.yedp.json');

    let state = createEmptyProject({ projectName: 'Consolidate' });
    state = { ...state, assets: [makeAsset('a1', path.join(projDir, 'Media', 'v.mp4'))] };
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: TICKS_PER_SECOND,
      params: { mask: { aiMattePath: stagedMatte, aiMatteEnabled: true } },
    });

    const res = await consolidateProjectAiMedia({ project: state, targetProjectFilePath: targetProj });
    expect(res.relocatedCount).toBe(1);
    const expectedDest = path.join(projDir, 'AI_Media', 'Masks', 'matte_deadbeef.mp4');
    expect(res.pathMap[stagedMatte]).toBe(expectedDest);
    expect(fs.existsSync(expectedDest)).toBe(true);
    expect(fs.existsSync(stagedMatte)).toBe(false);

    const remapped = applyProjectPathMap(state, res.pathMap);
    expect(remapped.tracks.find((t) => t.id === 'track-v1')!.clips[0]!.params.mask.aiMattePath).toBe(
      expectedDest
    );
  });
});
