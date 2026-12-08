import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AutosaveSnapshot } from '../../src/contracts/ipc-types';

const AUTOSAVE_FILE = 'session.yedp.autosave.json';

function resolveAutosavePath(baseDir?: string): string {
  const root = baseDir ?? app.getPath('userData');
  return path.join(root, 'autosaves', AUTOSAVE_FILE);
}

export async function writeAutosaveSnapshot(
  snapshot: AutosaveSnapshot,
  baseDir?: string
): Promise<boolean> {
  const targetPath = resolveAutosavePath(baseDir);
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const tempPath = `${targetPath}.${Date.now()}.part`;
  try {
    await fs.promises.writeFile(tempPath, JSON.stringify(snapshot), 'utf-8');
    await fs.promises.rename(tempPath, targetPath);
    return true;
  } finally {
    try {
      if (fs.existsSync(tempPath)) {
        await fs.promises.rm(tempPath, { force: true });
      }
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export async function readAutosaveSnapshot(baseDir?: string): Promise<AutosaveSnapshot | null> {
  const targetPath = resolveAutosavePath(baseDir);
  try {
    if (!fs.existsSync(targetPath)) return null;
    const raw = await fs.promises.readFile(targetPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AutosaveSnapshot>;
    if (
      typeof parsed?.projectJson === 'string' &&
      typeof parsed?.projectName === 'string' &&
      typeof parsed?.savedAtIso === 'string'
    ) {
      return {
        projectJson: parsed.projectJson,
        projectFilePath: typeof parsed.projectFilePath === 'string' ? parsed.projectFilePath : null,
        projectName: parsed.projectName,
        savedAtIso: parsed.savedAtIso,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearAutosaveSnapshot(baseDir?: string): Promise<boolean> {
  const targetPath = resolveAutosavePath(baseDir);
  try {
    if (fs.existsSync(targetPath)) {
      await fs.promises.rm(targetPath, { force: true });
    }
    return true;
  } catch {
    return false;
  }
}
