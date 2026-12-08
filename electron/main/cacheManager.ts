import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CacheInfo, CacheSettingsPatch } from '../../src/contracts/ipc-types';
import { processWatchdog } from './processWatchdog';

const DEFAULT_MAX_CACHE_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
export const CACHE_SUBDIRS = [
  'proxies',
  'waveforms',
  'audio',
  'masks',
  'stems',
  'thumbnails',
  'interpolated',
  'transitions',
  'inpaint',
] as const;
export type CacheSubdir = (typeof CACHE_SUBDIRS)[number];

interface PersistedCacheSettings {
  customCacheDir: string | null;
  maxSizeBytes: number;
  autoProxyOnImport: boolean;
}

const DEFAULT_SETTINGS: PersistedCacheSettings = {
  customCacheDir: null,
  maxSizeBytes: DEFAULT_MAX_CACHE_BYTES,
  autoProxyOnImport: true,
};

let cachedSettings: PersistedCacheSettings | null = null;

function getSettingsFilePath(): string {
  return path.join(app.getPath('userData'), 'cache-settings.json');
}

export async function loadCacheSettings(): Promise<PersistedCacheSettings> {
  if (cachedSettings) return cachedSettings;
  try {
    const raw = await fs.promises.readFile(getSettingsFilePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedCacheSettings>;
    cachedSettings = {
      customCacheDir:
        typeof parsed.customCacheDir === 'string' && parsed.customCacheDir.trim()
          ? parsed.customCacheDir
          : null,
      maxSizeBytes:
        typeof parsed.maxSizeBytes === 'number' && parsed.maxSizeBytes > 0
          ? parsed.maxSizeBytes
          : DEFAULT_MAX_CACHE_BYTES,
      autoProxyOnImport:
        typeof parsed.autoProxyOnImport === 'boolean' ? parsed.autoProxyOnImport : true,
    };
  } catch {
    cachedSettings = { ...DEFAULT_SETTINGS };
  }
  return cachedSettings;
}

async function saveCacheSettings(settings: PersistedCacheSettings): Promise<void> {
  cachedSettings = settings;
  const target = getSettingsFilePath();
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  await fs.promises.writeFile(target, JSON.stringify(settings, null, 2), 'utf-8');
}

export async function resolveActiveCacheRoot(projectFilePath: string | null): Promise<string> {
  const settings = await loadCacheSettings();
  if (settings.customCacheDir) {
    const base = path.basename(settings.customCacheDir).toLowerCase();
    return base === '.yedp-cache' || base === 'yedp-cache'
      ? settings.customCacheDir
      : path.join(settings.customCacheDir, '.yedp-cache');
  }
  if (projectFilePath) {
    return path.join(path.dirname(projectFilePath), '.yedp-cache');
  }
  return path.join(app.getPath('userData'), 'yedp-cache');
}

interface CacheFileEntry {
  readonly fullPath: string;
  readonly size: number;
  readonly mtimeMs: number;
}

export function isManagedCacheFilename(sub: CacheSubdir, name: string): boolean {
  if (
    name.endsWith('.part') ||
    name.endsWith('.part.mp4') ||
    name.endsWith('.part.wav') ||
    name.endsWith('.part.jpg') ||
    name.endsWith('.part.webp') ||
    name.endsWith('.part.json')
  ) {
    return false;
  }
  switch (sub) {
    case 'proxies':
      return /^(?:proxy_)?[a-f0-9]{8,}\.mp4$/i.test(name);
    case 'waveforms':
      return /^(?:peaks_)?[a-f0-9]{8,}\.peaks\.json$/i.test(name);
    case 'audio':
      return /^(?:audio|clean)_[a-f0-9]{8,}\.wav$/i.test(name);
    case 'masks':
      return /^matte_[a-f0-9]{8,}\.mp4$/i.test(name);
    case 'stems':
      return /_[a-f0-9]{8,}_(?:Voice|Background)\.wav$/i.test(name);
    case 'thumbnails':
      return /^(?:thumbs|poster)_[a-f0-9]{8,}\.(?:jpg|webp|json)$/i.test(name);
    case 'interpolated':
      return /^rife_[a-zA-Z0-9._-]+\.mp4$/i.test(name);
    case 'transitions':
      return /^morph_[a-f0-9]{8,}\.mp4$/i.test(name);
    case 'inpaint':
      return /^clean_[a-f0-9]{8,}\.mp4$/i.test(name);
  }
}

const LRU_PROTECTED_SUBDIRS: ReadonlySet<CacheSubdir> = new Set([
  'interpolated',
  'inpaint',
  'stems',
]);

async function listCacheFiles(
  cacheRoot: string,
  subdirs: readonly CacheSubdir[] = CACHE_SUBDIRS
): Promise<CacheFileEntry[]> {
  const entries: CacheFileEntry[] = [];
  for (const sub of subdirs) {
    const dir = path.join(cacheRoot, sub);
    if (!fs.existsSync(dir)) continue;
    const names = await fs.promises.readdir(dir);
    for (const name of names) {
      if (!isManagedCacheFilename(sub, name)) continue;
      const fullPath = path.join(dir, name);
      try {
        const st = await fs.promises.stat(fullPath);
        if (st.isFile()) {
          entries.push({ fullPath, size: st.size, mtimeMs: st.mtimeMs });
        }
      } catch {
        // ignore races
      }
    }
  }
  return entries;
}

export async function enforceCacheLimit(cacheRoot: string): Promise<void> {
  const settings = await loadCacheSettings();
  if (settings.maxSizeBytes <= 0) return;

  const allFiles = await listCacheFiles(cacheRoot, CACHE_SUBDIRS);
  let total = allFiles.reduce((acc, f) => acc + f.size, 0);
  if (total <= settings.maxSizeBytes) return;

  const disposableSubdirs = CACHE_SUBDIRS.filter((s) => !LRU_PROTECTED_SUBDIRS.has(s));
  const disposableFiles = await listCacheFiles(cacheRoot, disposableSubdirs);
  disposableFiles.sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const file of disposableFiles) {
    if (total <= settings.maxSizeBytes) break;
    try {
      await fs.promises.rm(file.fullPath, { force: true });
      total -= file.size;
    } catch {
      // ignore if in use
    }
  }
}

export async function getCacheInfo(projectFilePath: string | null): Promise<CacheInfo> {
  const settings = await loadCacheSettings();
  const activeCacheRoot = await resolveActiveCacheRoot(projectFilePath);
  const files = await listCacheFiles(activeCacheRoot);
  const usedBytes = files.reduce((acc, f) => acc + f.size, 0);

  return {
    activeCacheRoot,
    customCacheDir: settings.customCacheDir,
    maxSizeBytes: settings.maxSizeBytes,
    usedBytes,
    fileCount: files.length,
    autoProxyOnImport: settings.autoProxyOnImport,
  };
}

export async function updateCacheSettings(
  patch: CacheSettingsPatch,
  projectFilePath: string | null
): Promise<CacheInfo> {
  const cur = await loadCacheSettings();
  const next: PersistedCacheSettings = {
    customCacheDir: patch.customCacheDir !== undefined ? patch.customCacheDir : cur.customCacheDir,
    maxSizeBytes: patch.maxSizeBytes !== undefined ? patch.maxSizeBytes : cur.maxSizeBytes,
    autoProxyOnImport:
      patch.autoProxyOnImport !== undefined ? patch.autoProxyOnImport : cur.autoProxyOnImport,
  };
  await saveCacheSettings(next);
  const root = await resolveActiveCacheRoot(projectFilePath);
  await enforceCacheLimit(root);
  return await getCacheInfo(projectFilePath);
}

export async function purgeCache(
  projectFilePath: string | null
): Promise<{ freedBytes: number; info: CacheInfo }> {
  const killed = processWatchdog.killJobsMatching(
    /^(?:thumb|wf|wav|proxy|clean|aimask|stem|rife|morph|inpaint-clip|sil-wf)-/
  );
  if (killed > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, 35));
  }

  const activeCacheRoot = await resolveActiveCacheRoot(projectFilePath);
  const before = await listCacheFiles(activeCacheRoot);
  let freedBytes = 0;

  const BATCH_SIZE = 16;
  for (let i = 0; i < before.length; i += BATCH_SIZE) {
    const batch = before.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (file) => {
        try {
          await fs.promises.rm(file.fullPath, { force: true });
          freedBytes += file.size;
        } catch {
          // ignore locked files
        }
      })
    );
  }
  const info = await getCacheInfo(projectFilePath);
  return { freedBytes, info };
}
