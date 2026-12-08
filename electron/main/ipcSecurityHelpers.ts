import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export function sanitizeDialogBaseName(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/\.(yedp\.json|json|mp4|mov|wav|png)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned || fallback;
}

export function isRemoteOrUncPath(filePath: string): boolean {
  if (typeof filePath !== 'string' || !filePath.trim()) return true;
  const trimmed = filePath.trim();
  if (trimmed.includes('\0')) return true;
  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('//')) return true;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return true;
  return false;
}

export function assertSafeWorkerPaths(...paths: Array<string | null | undefined>): void {
  for (const p of paths) {
    if (p === null || p === undefined) continue;
    if (isRemoteOrUncPath(p)) {
      throw new Error('Remote, UNC, or empty paths are disallowed for worker jobs.');
    }
  }
}

export function assertSafeProjectFilePath(filePath: string): string {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Invalid project file path.');
  }
  if (isRemoteOrUncPath(filePath)) {
    throw new Error('Remote or UNC project paths are disallowed.');
  }
  const resolved = path.resolve(filePath);
  const lower = resolved.toLowerCase();
  if (!lower.endsWith('.yedp.json') && !lower.endsWith('.json')) {
    throw new Error('Project file must end with .yedp.json or .json');
  }
  return resolved;
}

export function assertSafeWritableTextFilePath(filePath: string): string {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Invalid text file path.');
  }
  if (isRemoteOrUncPath(filePath)) {
    throw new Error('Remote or UNC text file paths are disallowed.');
  }
  const resolved = path.resolve(filePath);
  const lower = resolved.toLowerCase();
  if (!lower.endsWith('.yedp.json') && !lower.endsWith('.json') && !lower.endsWith('.srt')) {
    throw new Error('Writable text file must end with .yedp.json, .json, or .srt');
  }
  return resolved;
}

export async function writeTextFileAtomic(filePath: string, content: string): Promise<void> {
  const resolved = assertSafeWritableTextFilePath(filePath);
  const dir = path.dirname(resolved);
  await fs.promises.mkdir(dir, { recursive: true });
  const partPath = `${resolved}.${process.pid}.${Date.now()}.part`;
  await fs.promises.writeFile(partPath, content, 'utf-8');
  await fs.promises.rename(partPath, resolved);
}

export function isSafePreRenderedTempWav(wavPath: string | undefined): wavPath is string {
  if (!wavPath || typeof wavPath !== 'string') return false;
  const resolved = path.resolve(wavPath);
  const tmpDir = path.resolve(os.tmpdir());
  const base = path.basename(resolved);
  return (
    resolved.toLowerCase().startsWith(tmpDir.toLowerCase() + path.sep.toLowerCase()) &&
    /^yedp-mix-[a-zA-Z0-9_-]+\.wav$/i.test(base)
  );
}
