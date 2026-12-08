import { app } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { RecentProjectEntry } from '../../src/contracts/ipc-types';

export const MAX_RECENT_PROJECTS = 10;

export function getDefaultRecentProjectsFile(): string {
  return path.join(app.getPath('userData'), 'recent-projects.json');
}

function normalizeForCompare(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function deriveProjectDisplayName(filePath: string): string {
  const base = path.basename(filePath).replace(/\.yedp\.json$/i, '').trim();
  return base || path.basename(filePath);
}

function sanitizeEntries(raw: unknown): RecentProjectEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentProjectEntry[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Partial<RecentProjectEntry>;
    if (typeof rec.filePath !== 'string' || !rec.filePath.trim()) continue;
    const key = normalizeForCompare(rec.filePath);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      filePath: rec.filePath,
      name:
        typeof rec.name === 'string' && rec.name.trim()
          ? rec.name.trim()
          : deriveProjectDisplayName(rec.filePath),
      lastOpenedIso:
        typeof rec.lastOpenedIso === 'string' && rec.lastOpenedIso.trim()
          ? rec.lastOpenedIso
          : new Date().toISOString(),
    });
    if (out.length >= MAX_RECENT_PROJECTS) break;
  }
  return out;
}

async function writeRecentProjects(
  storeFile: string,
  entries: readonly RecentProjectEntry[]
): Promise<void> {
  await fs.promises.mkdir(path.dirname(storeFile), { recursive: true });
  await fs.promises.writeFile(storeFile, JSON.stringify(entries, null, 2), 'utf-8');
}

export async function readRecentProjects(
  storeFile = getDefaultRecentProjectsFile()
): Promise<RecentProjectEntry[]> {
  try {
    const raw = await fs.promises.readFile(storeFile, 'utf-8');
    return sanitizeEntries(JSON.parse(raw));
  } catch {
    return [];
  }
}

export async function addRecentProject(
  filePath: string,
  storeFile = getDefaultRecentProjectsFile()
): Promise<RecentProjectEntry[]> {
  const trimmed = filePath.trim();
  if (!trimmed) return readRecentProjects(storeFile);

  const current = await readRecentProjects(storeFile);
  const key = normalizeForCompare(trimmed);
  const nextEntry: RecentProjectEntry = {
    filePath: trimmed,
    name: deriveProjectDisplayName(trimmed),
    lastOpenedIso: new Date().toISOString(),
  };

  const filtered = current.filter((entry) => normalizeForCompare(entry.filePath) !== key);
  const updated = [nextEntry, ...filtered].slice(0, MAX_RECENT_PROJECTS);
  await writeRecentProjects(storeFile, updated);
  return updated;
}

export async function removeRecentProject(
  filePath: string,
  storeFile = getDefaultRecentProjectsFile()
): Promise<RecentProjectEntry[]> {
  const current = await readRecentProjects(storeFile);
  const key = normalizeForCompare(filePath);
  const updated = current.filter((entry) => normalizeForCompare(entry.filePath) !== key);
  await writeRecentProjects(storeFile, updated);
  return updated;
}

export async function clearRecentProjects(
  storeFile = getDefaultRecentProjectsFile()
): Promise<RecentProjectEntry[]> {
  await writeRecentProjects(storeFile, []);
  return [];
}
