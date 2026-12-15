import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AiMaskGenerateRequest,
  ArchiveProjectOptions,
  ArchiveProjectRequest,
  AudioCleanupRequest,
  AudioWavCacheRequest,
  AutosaveSnapshot,
  CacheSettingsPatch,
  ExportCodec,
  ExportProgressEvent,
  ExportRequest,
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
  YedpBridge,
} from '../../src/contracts/ipc-types';

const bridge: YedpBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron ?? 'unknown',
    node: process.versions.node ?? 'unknown',
    chrome: process.versions.chrome ?? 'unknown',
  },
  windowControls: {
    minimize: () => ipcRenderer.invoke('yedp:window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('yedp:window:toggleMaximize'),
    close: () => ipcRenderer.invoke('yedp:window:close'),
    isMaximized: () => ipcRenderer.invoke('yedp:window:isMaximized'),
  },
  project: {
    openDialog: () => ipcRenderer.invoke('yedp:project:openDialog'),
    saveDialog: (defaultName: string) => ipcRenderer.invoke('yedp:project:saveDialog', defaultName),
    readTextFile: (filePath: string) => ipcRenderer.invoke('yedp:project:readTextFile', filePath),
    writeTextFile: (filePath: string, content: string) =>
      ipcRenderer.invoke('yedp:project:writeTextFile', filePath, content),
    checkPathsExist: (filePaths: readonly string[]) =>
      ipcRenderer.invoke('yedp:project:checkPathsExist', filePaths),
    getRecent: () => ipcRenderer.invoke('yedp:project:getRecent'),
    addRecent: (filePath: string) => ipcRenderer.invoke('yedp:project:addRecent', filePath),
    removeRecent: (filePath: string) => ipcRenderer.invoke('yedp:project:removeRecent', filePath),
    clearRecent: () => ipcRenderer.invoke('yedp:project:clearRecent'),
    writeAutosave: (snapshot: AutosaveSnapshot) =>
      ipcRenderer.invoke('yedp:project:writeAutosave', snapshot),
    readAutosave: () => ipcRenderer.invoke('yedp:project:readAutosave'),
    clearAutosave: () => ipcRenderer.invoke('yedp:project:clearAutosave'),
    consolidateAiMedia: (req: { readonly project: unknown; readonly targetProjectFilePath: string }) =>
      ipcRenderer.invoke('yedp:project:consolidateAiMedia', req),
    chooseArchiveDir: () => ipcRenderer.invoke('yedp:project:chooseArchiveDir'),
    analyzeArchive: (req: {
      readonly project: unknown;
      readonly projectFilePath: string | null;
      readonly options: Pick<ArchiveProjectOptions, 'includeUnusedAssets' | 'includeCache'>;
    }) => ipcRenderer.invoke('yedp:project:analyzeArchive', req),
    archiveProject: (req: ArchiveProjectRequest) =>
      ipcRenderer.invoke('yedp:project:archiveProject', req),
  },
  media: {
    openImportDialog: () => ipcRenderer.invoke('yedp:media:openImportDialog'),
    relinkDialog: (assetName: string) => ipcRenderer.invoke('yedp:media:relinkDialog', assetName),
    probeFile: (filePath: string) => ipcRenderer.invoke('yedp:media:probeFile', filePath),
    extractWaveform: (req: WaveformPeaksRequest) =>
      ipcRenderer.invoke('yedp:media:extractWaveform', req),
    extractThumbnails: (req: ThumbnailExtractRequest) =>
      ipcRenderer.invoke('yedp:media:extractThumbnails', req),
    detectSceneCuts: (req: SceneCutDetectRequest) =>
      ipcRenderer.invoke('yedp:media:detectSceneCuts', req),
    extractAudioWav: (req: AudioWavCacheRequest) =>
      ipcRenderer.invoke('yedp:media:extractAudioWav', req),
    cleanAudio: (req: AudioCleanupRequest) => ipcRenderer.invoke('yedp:media:cleanAudio', req),
    generateProxy: (req: ProxyGenerateRequest) =>
      ipcRenderer.invoke('yedp:media:generateProxy', req),
    cancelJob: (jobId: string) => ipcRenderer.invoke('yedp:media:cancelJob', jobId),
    getDefaultCacheRoot: (projectFilePath: string | null) =>
      ipcRenderer.invoke('yedp:media:getDefaultCacheRoot', projectFilePath),
    toMediaUrl: (filePath: string) => {
      const normalized = filePath.replace(/\\/g, '/');
      return `media://local/${encodeURIComponent(normalized)}`;
    },
    getPathForFile: (file: File) => webUtils.getPathForFile(file),
    onJobProgress: (cb: (ev: JobProgressEvent) => void) => {
      const listener = (_ev: Electron.IpcRendererEvent, payload: JobProgressEvent): void => {
        cb(payload);
      };
      ipcRenderer.on('yedp:job:progress', listener);
      return () => ipcRenderer.removeListener('yedp:job:progress', listener);
    },
  },
  cache: {
    getInfo: (projectFilePath: string | null) =>
      ipcRenderer.invoke('yedp:cache:getInfo', projectFilePath),
    chooseDirectory: () => ipcRenderer.invoke('yedp:cache:chooseDirectory'),
    updateSettings: (patch: CacheSettingsPatch, projectFilePath: string | null) =>
      ipcRenderer.invoke('yedp:cache:updateSettings', patch, projectFilePath),
    purge: (projectFilePath: string | null) =>
      ipcRenderer.invoke('yedp:cache:purge', projectFilePath),
  },
  exportMedia: {
    getGpuStatus: () => ipcRenderer.invoke('yedp:export:getGpuStatus'),
    chooseOutputPath: (defaultName: string, codec: ExportCodec) =>
      ipcRenderer.invoke('yedp:export:chooseOutputPath', defaultName, codec),
    startExport: (req: ExportRequest) => ipcRenderer.invoke('yedp:export:start', req),
    writeTempAudioWav: (jobId: string, wavBytes: Uint8Array) =>
      ipcRenderer.invoke('yedp:export:writeTempAudioWav', jobId, wavBytes),
    startFramePipe: (req: ExportRequest) => ipcRenderer.invoke('yedp:export:startFramePipe', req),
    writeFrame: (jobId: string, rgba: Uint8Array) =>
      ipcRenderer.invoke('yedp:export:writeFrame', jobId, rgba),
    finishFramePipe: (jobId: string) => ipcRenderer.invoke('yedp:export:finishFramePipe', jobId),
    cancelExport: (jobId: string) => ipcRenderer.invoke('yedp:export:cancel', jobId),
    revealInFolder: (filePath: string) =>
      ipcRenderer.invoke('yedp:export:revealInFolder', filePath),
    savePngSnapshot: (defaultName: string, pngBytes: Uint8Array) =>
      ipcRenderer.invoke('yedp:export:savePngSnapshot', defaultName, pngBytes),
    saveCubeLut: (defaultName: string, cubeText: string) =>
      ipcRenderer.invoke('yedp:export:saveCubeLut', defaultName, cubeText),
    importCubeLut: (projectFilePath: string | null) =>
      ipcRenderer.invoke('yedp:export:importCubeLut', projectFilePath),
    readCubeLutFile: (lutPath: string) =>
      ipcRenderer.invoke('yedp:export:readCubeLutFile', lutPath),
    saveSrtFile: (defaultName: string, srtText: string) =>
      ipcRenderer.invoke('yedp:export:saveSrtFile', defaultName, srtText),
    onProgress: (cb: (ev: ExportProgressEvent) => void) => {
      const listener = (_ev: Electron.IpcRendererEvent, payload: ExportProgressEvent): void => {
        cb(payload);
      };
      ipcRenderer.on('yedp:export:progress', listener);
      return () => ipcRenderer.removeListener('yedp:export:progress', listener);
    },
  },
  upscale: {
    getStatus: () => ipcRenderer.invoke('yedp:upscale:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:upscale:install', jobId),
    upscaleClip: (req: UpscaleClipRequest) => ipcRenderer.invoke('yedp:upscale:clip', req),
  },
  aiMask: {
    getStatus: () => ipcRenderer.invoke('yedp:aiMask:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:aiMask:install', jobId),
    generateMatte: (req: AiMaskGenerateRequest) =>
      ipcRenderer.invoke('yedp:aiMask:generateMatte', req),
  },
  stemSplit: {
    getStatus: () => ipcRenderer.invoke('yedp:stemSplit:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:stemSplit:install', jobId),
    splitClip: (req: StemSplitRequest) => ipcRenderer.invoke('yedp:stemSplit:splitClip', req),
  },
  captions: {
    getStatus: () => ipcRenderer.invoke('yedp:captions:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:captions:install', jobId),
    transcribe: (req: WhisperTranscribeRequest) =>
      ipcRenderer.invoke('yedp:captions:transcribe', req),
  },
  rife: {
    getStatus: () => ipcRenderer.invoke('yedp:rife:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:rife:install', jobId),
    interpolate: (req: RifeInterpolateRequest) => ipcRenderer.invoke('yedp:rife:interpolate', req),
  },
  transitions: {
    generateMorphCut: (req: MorphCutGenerateRequest) =>
      ipcRenderer.invoke('yedp:transitions:generateMorphCut', req),
  },
  inpaint: {
    getStatus: () => ipcRenderer.invoke('yedp:inpaint:getStatus'),
    install: (jobId: string) => ipcRenderer.invoke('yedp:inpaint:install', jobId),
    cleanRegion: (req: InpaintClipRequest) => ipcRenderer.invoke('yedp:inpaint:cleanRegion', req),
  },
  system: {
    listFonts: () => ipcRenderer.invoke('yedp:system:listFonts'),
  },
};

contextBridge.exposeInMainWorld('yedpBridge', bridge);
