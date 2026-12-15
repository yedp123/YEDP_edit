import { BrowserWindow, dialog, ipcMain } from 'electron';
import {
  ArchiveProjectOptions,
  ArchiveProjectRequest,
} from '../../src/contracts/archive-ipc-types';
import { ProjectState } from '../../src/contracts/project-types';
import { buildArchivePlan } from '../workers/archivePlanBuilder';
import { runProjectArchiveJob } from '../workers/projectArchiveWorker';
import { resolveActiveCacheRoot } from './cacheManager';
import { assertSafeWorkerPaths } from './ipcSecurityHelpers';

export function registerArchiveIpcHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('yedp:project:chooseArchiveDir', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Select Archive Destination Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    const dir = res.filePaths[0];
    if (res.canceled || !dir) return null;
    assertSafeWorkerPaths(dir);
    return dir;
  });

  ipcMain.handle(
    'yedp:project:analyzeArchive',
    async (
      _ev,
      req: {
        readonly project: ProjectState;
        readonly projectFilePath: string | null;
        readonly options: Pick<ArchiveProjectOptions, 'includeUnusedAssets' | 'includeCache'>;
      }
    ) => {
      if (req.projectFilePath) assertSafeWorkerPaths(req.projectFilePath);
      const activeCacheRoot = await resolveActiveCacheRoot(req.projectFilePath).catch(() => null);
      const plan = await buildArchivePlan({
        project: req.project,
        projectFilePath: req.projectFilePath,
        activeCacheRoot,
        includeUnusedAssets: req.options.includeUnusedAssets,
        includeCache: req.options.includeCache,
      });
      return plan.analysis;
    }
  );

  ipcMain.handle('yedp:project:archiveProject', async (_ev, req: ArchiveProjectRequest) => {
    const activeCacheRoot = await resolveActiveCacheRoot(req.projectFilePath).catch(() => null);
    return await runProjectArchiveJob({
      req,
      activeCacheRoot,
      onProgress: (ev) => {
        const win = getWindow();
        if (win && !win.isDestroyed()) {
          win.webContents.send('yedp:jobs:progress', ev);
        }
      },
    });
  });
}
