import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_GRADE,
  FPS_24,
  MediaAsset,
  computeMorphCutCacheKey,
  framesToTicks,
} from '../../src/contracts';
import {
  createEmptyProject,
  deserializeProject,
  reduceEditorCommand,
  resolveProjectPaths,
} from '../../src/systems/core';
import { processWatchdog } from '../../electron/main/processWatchdog';
import { buildArchivePlan } from '../../electron/workers/archivePlanBuilder';
import { hashFileKey } from '../../electron/workers/binaryLookup';
import { runProjectArchiveJob } from '../../electron/workers/projectArchiveWorker';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function writeDummyFile(filePath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function makeAsset(id: string, filePath: string, opts?: Partial<MediaAsset>): MediaAsset {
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
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    thumbnailPath: null,
    ...opts,
  };
}

describe('Step 9E — Project Archive & Self-Contained Bundle', () => {
  it('archives colliding media, AI_Media, LUT, Morph Cut, and cache, and survives moving the archive folder', async () => {
    const srcRoot = makeTempDir('yedp-9e-src-');
    const projDir = path.join(srcRoot, 'OriginalProject');
    const cacheRoot = path.join(projDir, '.yedp-cache');
    const projFilePath = path.join(projDir, 'MyEdit.yedp.json');

    const camA = path.join(srcRoot, 'Reel1', 'clip.mp4');
    const camB = path.join(srcRoot, 'Reel2', 'clip.mp4');
    const unusedVid = path.join(srcRoot, 'Reel3', 'unused.mp4');
    const upscaledPath = path.join(projDir, 'AI_Media', 'Upscaled', 'clip_2x.mp4');
    const mattePath = path.join(projDir, 'AI_Media', 'Masks', 'matte_abc12345.mp4');
    const cleanWavPath = path.join(projDir, 'AI_Media', 'Audio_Cleaned', 'clean_abc12345.wav');
    const lutPath = path.join(projDir, 'AI_Media', 'LUTs', 'TealOrange_11223344.cube');
    const proxyPath = path.join(cacheRoot, 'proxies', 'proxy_a.mp4');
    const wavePath = path.join(cacheRoot, 'waveforms', 'wave_a.json');
    const thumbJsonPath = path.join(cacheRoot, 'thumbnails', 'thumbs_a.json');
    const spritePath = path.join(cacheRoot, 'thumbnails', 'thumbs_a.jpg');
    const posterPath = path.join(cacheRoot, 'thumbnails', 'poster_a.jpg');

    writeDummyFile(camA, 'video-a-data');
    writeDummyFile(camB, 'video-b-data-longer');
    writeDummyFile(unusedVid, 'unused-video');
    writeDummyFile(upscaledPath, 'upscaled-2x');
    writeDummyFile(mattePath, 'ai-matte-mp4');
    writeDummyFile(cleanWavPath, 'cleaned-wav');
    writeDummyFile(lutPath, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    writeDummyFile(proxyPath, 'proxy-mp4');
    writeDummyFile(wavePath, '{"peaks":[0.1,0.5]}');
    writeDummyFile(spritePath, 'sprite-jpg');
    writeDummyFile(posterPath, 'poster-jpg');
    writeDummyFile(
      thumbJsonPath,
      JSON.stringify({ spriteFileName: 'thumbs_a.jpg', posterFileName: 'poster_a.jpg' })
    );

    const camAStat = fs.statSync(camA);
    const ramWavPath = path.join(
      cacheRoot,
      'audio',
      `audio_${hashFileKey(camA, camAStat.size, camAStat.mtimeMs)}.wav`
    );
    writeDummyFile(ramWavPath, 'ram-audio-wav');

    const assetA = makeAsset('a1', camA, {
      proxyPath,
      waveformPath: wavePath,
      cleanedAudioPath: cleanWavPath,
      thumbnailPath: thumbJsonPath,
    });
    const assetB = makeAsset('a2', camB);
    const assetUp = makeAsset('a-up', upscaledPath);
    const assetUnused = makeAsset('a-unused', unusedVid);

    let state = createEmptyProject({ projectName: 'MyEdit' });
    for (const asset of [assetA, assetB, assetUp, assetUnused]) {
      state = reduceEditorCommand(state, { type: 'importAsset', asset });
    }
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'clip-a',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'clip-b',
      assetId: 'a2',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(24, FPS_24),
      sourceInTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });

    const vTrack = state.tracks.find((t) => t.id === 'track-v1')!;
    const clipA = vTrack.clips[0]!;
    const clipB = vTrack.clips[1]!;

    state = reduceEditorCommand(state, {
      type: 'updateClipParams',
      clipId: clipA.id,
      params: {
        grade: { ...DEFAULT_GRADE, lutPath, lutName: 'TealOrange', lutIntensity: 80 },
        mask: { aiMattePath: mattePath },
        audio: { cleanedCachePath: cleanWavPath },
      },
    });
    state = {
      ...state,
      tracks: state.tracks.map((t) =>
        t.id !== 'track-v1'
          ? t
          : {
              ...t,
              clips: t.clips.map((c) =>
                c.id === clipA.id
                  ? {
                      ...c,
                      upscaledVariants: [
                        {
                          assetId: 'a-up',
                          mode: '2x-hq',
                          label: '2x HQ',
                        },
                      ],
                    }
                  : c
              ),
              transitions: [
                {
                  id: 'tr-morph-1',
                  trackId: 'track-v1',
                  fromClipId: clipA.id,
                  toClipId: clipB.id,
                  kind: 'morph-cut',
                  alignment: 'center-on-cut',
                  durationTicks: framesToTicks(6, FPS_24),
                },
              ],
            }
      ),
    };

    const updatedVTrack = state.tracks.find((t) => t.id === 'track-v1')!;
    const mKey = computeMorphCutCacheKey({
      clipA: updatedVTrack.clips[0]!,
      assetA,
      clipB: updatedVTrack.clips[1]!,
      assetB,
      transitionDurationTicks: framesToTicks(6, FPS_24),
      fps: FPS_24,
    });
    const morphPath = path.join(projDir, 'AI_Media', 'Transitions', `morph_${mKey}.mp4`);
    writeDummyFile(morphPath, 'morph-bridge-mp4');

    const destParent = makeTempDir('yedp-9e-dest-');
    const result = await runProjectArchiveJob({
      req: {
        jobId: 'job-archive-1',
        project: state,
        projectFilePath: projFilePath,
        options: {
          archiveName: 'PackedEdit',
          destinationParentDir: destParent,
          format: 'folder',
          includeUnusedAssets: true,
          includeCache: true,
        },
      },
      activeCacheRoot: cacheRoot,
      onProgress: () => undefined,
    });

    expect(fs.existsSync(result.projectJsonPath)).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, 'ARCHIVE_MANIFEST.json'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, 'Media', 'clip.mp4'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, 'Media', 'clip_2.mp4'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, 'AI_Media', 'Transitions', `morph_${mKey}.mp4`))).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, '.yedp-cache', 'thumbnails', 'thumbs_a.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(result.outputPath, '.yedp-cache', 'thumbnails', 'poster_a.jpg'))).toBe(true);
    expect(
      fs.existsSync(path.join(result.outputPath, '.yedp-cache', 'audio', path.basename(ramWavPath)))
    ).toBe(true);

    // Move the entire archive folder to a brand-new path and verify 100% resolution with zero offline links
    const movedParent = makeTempDir('yedp-9e-moved-');
    const movedArchiveDir = path.join(movedParent, 'MovedArchive');
    fs.renameSync(result.outputPath, movedArchiveDir);

    const movedJson = fs.readFileSync(path.join(movedArchiveDir, 'PackedEdit.yedp.json'), 'utf-8');
    const resolved = resolveProjectPaths(deserializeProject(movedJson), movedArchiveDir);
    const resolvedA1 = resolved.assets.find((a) => a.id === 'a1')!;
    const resolvedA2 = resolved.assets.find((a) => a.id === 'a2')!;
    const resolvedClipA = resolved.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;

    expect(fs.existsSync(resolvedA1.filePath)).toBe(true);
    expect(fs.existsSync(resolvedA2.filePath)).toBe(true);
    expect(fs.existsSync(resolvedA1.proxyPath!)).toBe(true);
    expect(fs.existsSync(resolvedA1.waveformPath!)).toBe(true);
    expect(fs.existsSync(resolvedA1.thumbnailPath!)).toBe(true);
    expect(fs.existsSync(resolvedA1.cleanedAudioPath!)).toBe(true);
    expect(fs.existsSync(resolvedClipA.params.mask.aiMattePath!)).toBe(true);
    expect(fs.existsSync(resolvedClipA.params.grade.lutPath!)).toBe(true);
  });

  it('filters unused assets and cache when disabled, and rejects archiving inside the active project dir', async () => {
    const srcRoot = makeTempDir('yedp-9e-filter-');
    const projDir = path.join(srcRoot, 'Proj');
    const projectFilePath = path.join(projDir, 'Test.yedp.json');
    const usedVid = path.join(srcRoot, 'used.mp4');
    const unusedVid = path.join(srcRoot, 'unused.mp4');
    const proxyPath = path.join(projDir, '.yedp-cache', 'proxies', 'p.mp4');
    writeDummyFile(usedVid, 'used');
    writeDummyFile(unusedVid, 'unused');
    writeDummyFile(proxyPath, 'proxy');

    let state = createEmptyProject({ projectName: 'Test' });
    state = reduceEditorCommand(state, {
      type: 'importAsset',
      asset: makeAsset('u1', usedVid, { proxyPath }),
    });
    state = reduceEditorCommand(state, {
      type: 'importAsset',
      asset: makeAsset('u2', unusedVid),
    });
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'clip-u1',
      assetId: 'u1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });

    const plan = await buildArchivePlan({
      project: state,
      projectFilePath,
      activeCacheRoot: path.join(projDir, '.yedp-cache'),
      includeUnusedAssets: false,
      includeCache: false,
    });
    expect(plan.analysis.mediaFiles).toBe(1);
    expect(plan.analysis.cacheFiles).toBe(0);

    const destParent = makeTempDir('yedp-9e-out-');
    const res = await runProjectArchiveJob({
      req: {
        jobId: 'job-filter',
        project: state,
        projectFilePath,
        options: {
          archiveName: 'Filtered',
          destinationParentDir: destParent,
          format: 'folder',
          includeUnusedAssets: false,
          includeCache: false,
        },
      },
      activeCacheRoot: path.join(projDir, '.yedp-cache'),
      onProgress: () => undefined,
    });

    const loaded = deserializeProject(fs.readFileSync(res.projectJsonPath, 'utf-8'));
    expect(loaded.assets.map((a) => a.id)).toEqual(['u1']);
    expect(loaded.assets[0]!.proxyPath).toBeNull();

    // Self-recursion guard
    await expect(
      runProjectArchiveJob({
        req: {
          jobId: 'job-self',
          project: state,
          projectFilePath,
          options: {
            archiveName: 'SelfCopy',
            destinationParentDir: projDir,
            format: 'folder',
            includeUnusedAssets: true,
            includeCache: true,
          },
        },
        activeCacheRoot: null,
        onProgress: () => undefined,
      })
    ).rejects.toThrow(/inside the current project folder/i);
  });

  it('cleans up partial archive output when cancelled', async () => {
    const srcRoot = makeTempDir('yedp-9e-cancel-src-');
    const destParent = makeTempDir('yedp-9e-cancel-dest-');
    const bigFile = path.join(srcRoot, 'big.mp4');
    writeDummyFile(bigFile, Buffer.alloc(4 * 1024 * 1024, 0x41));

    let state = createEmptyProject({ projectName: 'CancelTest' });
    state = reduceEditorCommand(state, { type: 'importAsset', asset: makeAsset('b1', bigFile) });

    const jobId = 'job-cancel-archive';
    const promise = runProjectArchiveJob({
      req: {
        jobId,
        project: state,
        projectFilePath: null,
        options: {
          archiveName: 'CancelledBundle',
          destinationParentDir: destParent,
          format: 'folder',
          includeUnusedAssets: true,
          includeCache: false,
        },
      },
      activeCacheRoot: null,
      onProgress: () => {
        processWatchdog.killJob(jobId);
      },
    });

    await expect(promise).rejects.toThrow(/cancelled/i);
    expect(fs.existsSync(path.join(destParent, 'CancelledBundle'))).toBe(false);
  });

  it('produces a valid PKZIP (.zip) header (50 4B 03 04) when format is zip', async () => {
    const srcRoot = makeTempDir('yedp-9e-zip-src-');
    const destParent = makeTempDir('yedp-9e-zip-dest-');
    const vid = path.join(srcRoot, 'clip.mp4');
    writeDummyFile(vid, 'sample-mp4-bytes');

    let state = createEmptyProject({ projectName: 'Episode02.json' });
    state = reduceEditorCommand(state, { type: 'importAsset', asset: makeAsset('z1', vid) });

    const res = await runProjectArchiveJob({
      req: {
        jobId: 'job-zip-format',
        project: state,
        projectFilePath: null,
        options: {
          archiveName: 'Episode02 Archive',
          destinationParentDir: destParent,
          format: 'zip',
          includeUnusedAssets: true,
          includeCache: false,
        },
      },
      activeCacheRoot: null,
      onProgress: () => undefined,
    });

    expect(res.outputPath.endsWith('.zip')).toBe(true);
    const header = fs.readFileSync(res.outputPath).subarray(0, 4);
    expect([...header]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  });
});
