import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ExportCodec,
  ExportProgressEvent,
  ExportRequest,
} from '../../src/contracts/ipc-types';
import { resolveProjectAiMediaDir } from './projectMediaPaths';
import {
  finishFramePipeExport,
  startFramePipeExport,
  writeFrameToPipe,
} from '../workers/exportPipeWorker';
import { detectGpuAndNvenc, runTimelineExport } from '../workers/exportWorker';
import { cancelTrackedJob } from '../workers/jobManager';
import { assertSafeWorkerPaths, sanitizeDialogBaseName } from './ipcSecurityHelpers';

function getCodecDialogFilter(codec: ExportCodec): { ext: string; name: string } {
  switch (codec) {
    case 'prores':
      return { ext: 'mov', name: 'Apple ProRes Video (*.mov)' };
    case 'wav':
      return { ext: 'wav', name: 'Uncompressed Audio (*.wav)' };
    case 'hevc':
      return { ext: 'mp4', name: 'H.265 / HEVC Video (*.mp4)' };
    default:
      return { ext: 'mp4', name: 'H.264 MP4 Video (*.mp4)' };
  }
}

export function registerExportIpcHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('yedp:export:getGpuStatus', async () => {
    return await detectGpuAndNvenc();
  });

  ipcMain.handle(
    'yedp:export:chooseOutputPath',
    async (_ev, defaultName: string, codec: ExportCodec) => {
      const win = getWindow();
      if (!win) return null;
      const { ext, name } = getCodecDialogFilter(codec);
      const base = sanitizeDialogBaseName(defaultName ?? '', 'Export');
      const res = await dialog.showSaveDialog(win, {
        title: 'Export Sequence As',
        defaultPath: `${base}.${ext}`,
        filters: [{ name, extensions: [ext] }],
      });
      if (res.canceled || !res.filePath) return null;
      return res.filePath.toLowerCase().endsWith(`.${ext}`) ? res.filePath : `${res.filePath}.${ext}`;
    }
  );

  ipcMain.handle('yedp:export:start', async (_ev, req: ExportRequest) => {
    assertSafeWorkerPaths(req.outputPath);
    return await runTimelineExport(req, (ev: ExportProgressEvent) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send('yedp:export:progress', ev);
      }
    });
  });

  ipcMain.handle(
    'yedp:export:writeTempAudioWav',
    async (_ev, jobId: string, wavBytes: Uint8Array) => {
      const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const wavPath = path.join(os.tmpdir(), `yedp-mix-${safeId}.wav`);
      await fs.promises.writeFile(
        wavPath,
        Buffer.from(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength)
      );
      return wavPath;
    }
  );

  ipcMain.handle('yedp:export:startFramePipe', async (_ev, req: ExportRequest) => {
    assertSafeWorkerPaths(req.outputPath);
    return await startFramePipeExport(req);
  });

  ipcMain.handle('yedp:export:writeFrame', async (_ev, jobId: string, rgba: Uint8Array) => {
    return await writeFrameToPipe(jobId, rgba);
  });

  ipcMain.handle('yedp:export:finishFramePipe', async (_ev, jobId: string) => {
    return await finishFramePipeExport(jobId);
  });

  ipcMain.handle('yedp:export:cancel', (_ev, jobId: string) => {
    return cancelTrackedJob(jobId);
  });

  ipcMain.handle('yedp:export:revealInFolder', (_ev, filePath: string) => {
    assertSafeWorkerPaths(filePath);
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle(
    'yedp:export:savePngSnapshot',
    async (_ev, defaultName: string, pngBytes: Uint8Array) => {
      const win = getWindow();
      if (!win) return null;
      const safeBase =
        defaultName
          .replace(/\.png$/i, '')
          .replace(/[<>:"/\\|?*]+/g, '_')
          .trim() || 'Frame_Snapshot';
      const res = await dialog.showSaveDialog(win, {
        title: 'Save Frame Snapshot (PNG)',
        defaultPath: `${safeBase}.png`,
        filters: [{ name: 'PNG Image (*.png)', extensions: ['png'] }],
      });
      if (res.canceled || !res.filePath) return null;
      const outPath = res.filePath.toLowerCase().endsWith('.png')
        ? res.filePath
        : `${res.filePath}.png`;
      await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
      await fs.promises.writeFile(
        outPath,
        Buffer.from(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
      );
      return outPath;
    }
  );

  ipcMain.handle(
    'yedp:export:saveCubeLut',
    async (_ev, defaultName: string, cubeText: string) => {
      const win = getWindow();
      if (!win) return null;
      const safeBase =
        defaultName
          .replace(/\.cube$/i, '')
          .replace(/[<>:"/\\|?*]+/g, '_')
          .trim() || 'YEDP_Grade';
      const res = await dialog.showSaveDialog(win, {
        title: 'Export 3D LUT (.cube)',
        defaultPath: `${safeBase}.cube`,
        filters: [{ name: '3D LUT (*.cube)', extensions: ['cube'] }],
      });
      if (res.canceled || !res.filePath) return null;
      const outPath = res.filePath.toLowerCase().endsWith('.cube')
        ? res.filePath
        : `${res.filePath}.cube`;
      await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
      const partPath = `${outPath}.${process.pid}.${Date.now()}.part`;
      await fs.promises.writeFile(partPath, cubeText, 'utf8');
      await fs.promises.rename(partPath, outPath);
      return outPath;
    }
  );

  const MAX_LUT_BYTES = 25 * 1024 * 1024;
  ipcMain.handle(
    'yedp:export:importCubeLut',
    async (_ev, projectFilePath: string | null) => {
      const win = getWindow();
      if (!win) return null;
      if (projectFilePath) assertSafeWorkerPaths(projectFilePath);
      const res = await dialog.showOpenDialog(win, {
        title: 'Import 3D LUT (.cube)',
        properties: ['openFile'],
        filters: [{ name: '3D LUT (*.cube)', extensions: ['cube'] }],
      });
      const srcPath = res.filePaths[0];
      if (res.canceled || !srcPath) return null;
      assertSafeWorkerPaths(srcPath);
      const stat = await fs.promises.stat(srcPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_LUT_BYTES) {
        throw new Error('LUT file is empty or exceeds 25 MB limit.');
      }
      const cubeText = await fs.promises.readFile(srcPath, 'utf8');
      const rawBase = path.basename(srcPath, path.extname(srcPath));
      const safeBase = sanitizeDialogBaseName(rawBase, 'LUT');
      const hash8 = crypto.createHash('sha1').update(cubeText).digest('hex').slice(0, 8);
      const destDir = resolveProjectAiMediaDir(projectFilePath, 'LUTs');
      await fs.promises.mkdir(destDir, { recursive: true });
      const lutPath = path.join(destDir, `${safeBase}_${hash8}.cube`);
      const partPath = `${lutPath}.${process.pid}.${Date.now()}.part`;
      await fs.promises.writeFile(partPath, cubeText, 'utf8');
      await fs.promises.rm(lutPath, { force: true }).catch(() => undefined);
      await fs.promises.rename(partPath, lutPath);
      return { lutPath, lutName: safeBase, cubeText };
    }
  );

  ipcMain.handle('yedp:export:readCubeLutFile', async (_ev, lutPath: string) => {
    assertSafeWorkerPaths(lutPath);
    if (!lutPath.toLowerCase().endsWith('.cube')) return null;
    try {
      const stat = await fs.promises.stat(lutPath);
      if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_LUT_BYTES) return null;
      return await fs.promises.readFile(lutPath, 'utf8');
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'yedp:export:saveSrtFile',
    async (_ev, defaultName: string, srtText: string) => {
      const win = getWindow();
      if (!win) return null;
      const safeBase =
        defaultName
          .replace(/\.srt$/i, '')
          .replace(/[<>:"/\\|?*]+/g, '_')
          .trim() || 'Subtitles';
      const res = await dialog.showSaveDialog(win, {
        title: 'Export Subtitles (.srt)',
        defaultPath: `${safeBase}.srt`,
        filters: [{ name: 'SubRip Subtitles (*.srt)', extensions: ['srt'] }],
      });
      if (res.canceled || !res.filePath) return null;
      const outPath = res.filePath.toLowerCase().endsWith('.srt')
        ? res.filePath
        : `${res.filePath}.srt`;
      await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
      const partPath = `${outPath}.${process.pid}.${Date.now()}.part`;
      await fs.promises.writeFile(partPath, srtText, 'utf8');
      await fs.promises.rename(partPath, outPath);
      return outPath;
    }
  );
}
