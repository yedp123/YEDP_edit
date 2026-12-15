import { BrowserWindow, dialog, ipcMain } from 'electron';
import * as fs from 'node:fs';
import { AutosaveSnapshot } from '../../src/contracts/ipc-types';
import { ProjectState } from '../../src/contracts/project-types';
import { consolidateProjectAiMedia } from '../workers/aiMediaConsolidator';
import { registerArchiveIpcHandlers } from './archiveIpcHandlers';
import {
  clearAutosaveSnapshot,
  readAutosaveSnapshot,
  writeAutosaveSnapshot,
} from './autosaveStore';
import {
  assertSafeProjectFilePath,
  isRemoteOrUncPath,
  sanitizeDialogBaseName,
  writeTextFileAtomic,
} from './ipcSecurityHelpers';
import {
  addRecentProject,
  clearRecentProjects,
  readRecentProjects,
  removeRecentProject,
} from './recentProjectsStore';

const PROJECT_FILTER = { name: 'YEDP Edit Project', extensions: ['yedp.json', 'json'] };

export function registerProjectAndWindowIpcHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('yedp:window:minimize', () => getWindow()?.minimize());
  ipcMain.handle('yedp:window:toggleMaximize', () => {
    const win = getWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle('yedp:window:close', () => getWindow()?.close());
  ipcMain.handle('yedp:window:isMaximized', () => getWindow()?.isMaximized() ?? false);

  ipcMain.handle('yedp:project:openDialog', async () => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: 'Open YEDP Edit Project',
      properties: ['openFile'],
      filters: [PROJECT_FILTER, { name: 'All Files', extensions: ['*'] }],
    });
    const filePath = res.filePaths[0];
    if (res.canceled || !filePath) return null;
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return { filePath, content };
  });

  ipcMain.handle('yedp:project:saveDialog', async (_ev, defaultName: string) => {
    const win = getWindow();
    if (!win) return null;
    const base = sanitizeDialogBaseName(defaultName ?? '', 'Project');
    const safeName = `${base}.yedp.json`;
    const res = await dialog.showSaveDialog(win, {
      title: 'Save YEDP Edit Project',
      defaultPath: safeName,
      filters: [PROJECT_FILTER],
    });
    if (res.canceled || !res.filePath) return null;
    return res.filePath.endsWith('.yedp.json') ? res.filePath : `${res.filePath}.yedp.json`;
  });

  ipcMain.handle('yedp:project:readTextFile', async (_ev, filePath: string) => {
    const safePath = assertSafeProjectFilePath(filePath);
    return await fs.promises.readFile(safePath, 'utf-8');
  });

  ipcMain.handle('yedp:project:writeTextFile', async (_ev, filePath: string, content: string) => {
    await writeTextFileAtomic(filePath, content);
    return true;
  });

  ipcMain.handle('yedp:project:checkPathsExist', async (_ev, filePaths: readonly string[]) => {
    const result: Record<string, boolean> = {};
    if (!Array.isArray(filePaths)) return result;
    await Promise.all(
      filePaths.map(async (p) => {
        if (typeof p !== 'string' || isRemoteOrUncPath(p)) {
          result[String(p)] = false;
          return;
        }
        try {
          const st = await fs.promises.stat(p);
          result[p] = st.isFile();
        } catch {
          result[p] = false;
        }
      })
    );
    return result;
  });

  ipcMain.handle('yedp:project:getRecent', async () => readRecentProjects());
  ipcMain.handle('yedp:project:addRecent', async (_ev, filePath: string) =>
    addRecentProject(filePath)
  );
  ipcMain.handle('yedp:project:removeRecent', async (_ev, filePath: string) =>
    removeRecentProject(filePath)
  );
  ipcMain.handle('yedp:project:clearRecent', async () => clearRecentProjects());
  ipcMain.handle('yedp:project:writeAutosave', async (_ev, snapshot: AutosaveSnapshot) =>
    writeAutosaveSnapshot(snapshot)
  );
  ipcMain.handle('yedp:project:readAutosave', async () => readAutosaveSnapshot());
  ipcMain.handle('yedp:project:clearAutosave', async () => clearAutosaveSnapshot());
  ipcMain.handle(
    'yedp:project:consolidateAiMedia',
    async (_ev, req: { project: ProjectState; targetProjectFilePath: string }) => {
      const safePath = assertSafeProjectFilePath(req.targetProjectFilePath);
      return await consolidateProjectAiMedia({
        project: req.project,
        targetProjectFilePath: safePath,
      });
    }
  );
  registerArchiveIpcHandlers(getWindow);
}
