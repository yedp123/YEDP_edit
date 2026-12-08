import { BrowserWindow, dialog, ipcMain } from 'electron';
import {
  AiMaskGenerateRequest,
  AudioCleanupRequest,
  AudioWavCacheRequest,
  CacheSettingsPatch,
  InpaintClipRequest,
  JobProgressEvent,
  MorphCutGenerateRequest,
  ProxyGenerateRequest,
  RifeInterpolateRequest,
  SceneCutDetectRequest,
  StemSplitRequest,
  ThumbnailExtractRequest,
  UpscaleClipRequest,
  WaveformPeaksRequest,
  WhisperTranscribeRequest,
} from '../../src/contracts/ipc-types';
import {
  checkAiMaskModelStatus,
  downloadAndInstallAiMaskModel,
  generateAiSubjectMatte,
} from '../workers/aiMaskWorker';
import { extractCachedAudioWav } from '../workers/audioCacheWorker';
import { runAudioCleanup } from '../workers/audioCleanupWorker';
import { cancelTrackedJob } from '../workers/jobManager';
import { probeMediaFile } from '../workers/probeWorker';
import { generateScrubProxy } from '../workers/proxyWorker';
import { checkStemModelStatus, downloadAndInstallStemModel } from '../workers/stemModelInstaller';
import { runStemSplit } from '../workers/stemSplitWorker';
import { detectSceneCutsInVideo } from '../workers/sceneCutWorker';
import { extractThumbnailStrip } from '../workers/thumbnailWorker';
import {
  checkUpscalerStatus,
  downloadAndInstallUpscaler,
  upscaleClipVideo,
} from '../workers/upscaleWorker';
import { extractWaveformPeaks } from '../workers/waveformWorker';
import { checkWhisperStatus, downloadAndInstallWhisper } from '../workers/whisperInstaller';
import { transcribeAudioWithWhisper } from '../workers/whisperWorker';
import {
  checkRifeStatus,
  downloadAndInstallRife,
  interpolateClipRife,
} from '../workers/rifeWorker';
import {
  checkInpaintModelStatus,
  downloadAndInstallInpaintModel,
  runInpaintClip,
} from '../workers/inpaintWorker';
import { generateMorphCutTransition } from '../workers/morphTransitionWorker';
import {
  enforceCacheLimit,
  getCacheInfo,
  purgeCache,
  resolveActiveCacheRoot,
  updateCacheSettings,
} from './cacheManager';
import { registerExportIpcHandlers } from './exportIpcHandlers';
import { assertSafeWorkerPaths, isRemoteOrUncPath } from './ipcSecurityHelpers';
import { registerProjectAndWindowIpcHandlers } from './projectIpcHandlers';
import { listInstalledFonts } from './systemFonts';

const MEDIA_FILTER = {
  name: 'Media Files',
  extensions: [
    'mp4',
    'mov',
    'mkv',
    'webm',
    'm4v',
    'avi',
    'wav',
    'mp3',
    'flac',
    'aac',
    'png',
    'jpg',
    'jpeg',
  ],
};

function sendProgress(getWindow: () => BrowserWindow | null, event: JobProgressEvent): void {
  const win = getWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send('yedp:job:progress', event);
  }
}

export function registerAllIpcHandlers(getWindow: () => BrowserWindow | null): void {
  registerProjectAndWindowIpcHandlers(getWindow);

  ipcMain.handle('yedp:media:openImportDialog', async () => {
    const win = getWindow();
    if (!win) return [];
    const res = await dialog.showOpenDialog(win, {
      title: 'Import Media Files',
      properties: ['openFile', 'multiSelections'],
      filters: [MEDIA_FILTER, { name: 'All Files', extensions: ['*'] }],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('yedp:media:relinkDialog', async (_ev, assetName: string) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: `Relink Missing Media: ${assetName}`,
      properties: ['openFile'],
      filters: [MEDIA_FILTER, { name: 'All Files', extensions: ['*'] }],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle('yedp:media:probeFile', async (_ev, filePath: string) => {
    if (isRemoteOrUncPath(filePath)) {
      throw new Error('Remote or UNC media paths are disallowed.');
    }
    return await probeMediaFile(filePath);
  });

  ipcMain.handle('yedp:media:extractWaveform', async (_ev, req: WaveformPeaksRequest) => {
    assertSafeWorkerPaths(req.filePath, req.cacheRoot);
    const out = await extractWaveformPeaks(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:media:extractThumbnails', async (_ev, req: ThumbnailExtractRequest) => {
    assertSafeWorkerPaths(req.filePath, req.cacheRoot);
    const out = await extractThumbnailStrip(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:media:detectSceneCuts', async (_ev, req: SceneCutDetectRequest) => {
    assertSafeWorkerPaths(req.filePath);
    return await detectSceneCutsInVideo(req, (ev) => sendProgress(getWindow, ev));
  });

  ipcMain.handle('yedp:media:extractAudioWav', async (_ev, req: AudioWavCacheRequest) => {
    assertSafeWorkerPaths(req.filePath, req.cacheRoot);
    const out = await extractCachedAudioWav(req);
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:media:cleanAudio', async (_ev, req: AudioCleanupRequest) => {
    assertSafeWorkerPaths(req.filePath, req.cacheRoot);
    const out = await runAudioCleanup(req);
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:media:generateProxy', async (_ev, req: ProxyGenerateRequest) => {
    assertSafeWorkerPaths(req.filePath, req.cacheRoot);
    const out = await generateScrubProxy(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:media:cancelJob', (_ev, jobId: string) => cancelTrackedJob(jobId));

  ipcMain.handle('yedp:media:getDefaultCacheRoot', async (_ev, projectFilePath: string | null) => {
    return await resolveActiveCacheRoot(projectFilePath);
  });

  ipcMain.handle('yedp:cache:getInfo', async (_ev, projectFilePath: string | null) => {
    return await getCacheInfo(projectFilePath);
  });

  ipcMain.handle('yedp:cache:chooseDirectory', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Select Media Cache Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  ipcMain.handle(
    'yedp:cache:updateSettings',
    async (_ev, patch: CacheSettingsPatch, projectFilePath: string | null) => {
      return await updateCacheSettings(patch, projectFilePath);
    }
  );

  ipcMain.handle('yedp:cache:purge', async (_ev, projectFilePath: string | null) => {
    return await purgeCache(projectFilePath);
  });

  ipcMain.handle('yedp:upscale:getStatus', async () => checkUpscalerStatus());
  ipcMain.handle('yedp:upscale:install', async (_ev, jobId: string) =>
    downloadAndInstallUpscaler(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:upscale:clip', async (_ev, req: UpscaleClipRequest) => {
    assertSafeWorkerPaths(req.inputPath, req.projectFilePath, req.cacheRoot);
    return upscaleClipVideo(req, (ev) => sendProgress(getWindow, ev));
  });

  ipcMain.handle('yedp:aiMask:getStatus', async () => checkAiMaskModelStatus());
  ipcMain.handle('yedp:aiMask:install', async (_ev, jobId: string) =>
    downloadAndInstallAiMaskModel(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:aiMask:generateMatte', async (_ev, req: AiMaskGenerateRequest) => {
    assertSafeWorkerPaths(req.inputPath, req.cacheRoot);
    const out = await generateAiSubjectMatte(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:stemSplit:getStatus', async () => checkStemModelStatus());
  ipcMain.handle('yedp:stemSplit:install', async (_ev, jobId: string) =>
    downloadAndInstallStemModel(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:stemSplit:splitClip', async (_ev, req: StemSplitRequest) => {
    assertSafeWorkerPaths(req.inputPath, req.projectFilePath, req.cacheRoot);
    const out = await runStemSplit(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:captions:getStatus', async () => checkWhisperStatus());
  ipcMain.handle('yedp:captions:install', async (_ev, jobId: string) =>
    downloadAndInstallWhisper(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:captions:transcribe', async (_ev, req: WhisperTranscribeRequest) => {
    assertSafeWorkerPaths(req.filePath);
    return transcribeAudioWithWhisper(req, (ev) => sendProgress(getWindow, ev));
  });

  ipcMain.handle('yedp:rife:getStatus', async () => checkRifeStatus());
  ipcMain.handle('yedp:rife:install', async (_ev, jobId: string) =>
    downloadAndInstallRife(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:rife:interpolate', async (_ev, req: RifeInterpolateRequest) => {
    assertSafeWorkerPaths(req.inputPath, req.cacheRoot);
    const out = await interpolateClipRife(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:transitions:generateMorphCut', async (_ev, req: MorphCutGenerateRequest) => {
    assertSafeWorkerPaths(req.inputPathA, req.inputPathB, req.cacheRoot);
    return generateMorphCutTransition(req, (ev) => sendProgress(getWindow, ev));
  });

  ipcMain.handle('yedp:inpaint:getStatus', async () => checkInpaintModelStatus());
  ipcMain.handle('yedp:inpaint:install', async (_ev, jobId: string) =>
    downloadAndInstallInpaintModel(jobId, (ev) => sendProgress(getWindow, ev))
  );
  ipcMain.handle('yedp:inpaint:cleanRegion', async (_ev, req: InpaintClipRequest) => {
    assertSafeWorkerPaths(req.inputPath, req.cacheRoot);
    const out = await runInpaintClip(req, (ev) => sendProgress(getWindow, ev));
    void enforceCacheLimit(req.cacheRoot);
    return out;
  });

  ipcMain.handle('yedp:system:listFonts', async () => listInstalledFonts());
  registerExportIpcHandlers(getWindow);
}
