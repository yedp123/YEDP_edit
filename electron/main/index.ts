import { app, BrowserWindow } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { registerAllIpcHandlers } from './ipcHandlers';
import { registerMediaProtocol, registerMediaSchemePrivileges } from './mediaProtocol';
import { processWatchdog } from './processWatchdog';

registerMediaSchemePrivileges();
if (process.platform === 'win32') {
  app.setAppUserModelId('com.yedp.edit');
}

function resolveAppIconPath(): string | undefined {
  const fileName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = [
    path.join(__dirname, '../../../build', fileName),
    path.join(process.resourcesPath ?? '', 'build', fileName),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

let mainWindow: BrowserWindow | null = null;

function createMainWindow(): BrowserWindow {
  const iconPath = resolveAppIconPath();
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1120,
    minHeight: 700,
    backgroundColor: '#17181b',
    title: 'YEDP Edit',
    ...(iconPath ? { icon: iconPath } : {}),
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  const devUrl = !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = devUrl && targetUrl.startsWith(devUrl);
    const allowedFile = targetUrl.startsWith('file://');
    if (!allowedDev && !allowedFile) {
      event.preventDefault();
    }
  });

  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../../../dist/index.html'));
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

app.whenReady().then(() => {
  registerMediaProtocol();
  registerAllIpcHandlers(() => mainWindow);
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  processWatchdog.killAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
