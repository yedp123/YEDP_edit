import { ProjectState } from '../contracts';
import { ParsedCubeLut, parseCubeLut } from '../systems/color-grade';

const parsedCache = new Map<string, ParsedCubeLut>();
const inFlight = new Map<string, Promise<ParsedCubeLut | null>>();
const failedAt = new Map<string, number>();
const listeners = new Set<() => void>();
let revision = 0;

const FAILURE_COOLDOWN_MS = 15_000;

function bumpRevision(): void {
  revision += 1;
  for (const fn of listeners) fn();
}

export function getLutCacheRevision(): number {
  return revision;
}

export function subscribeLutCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function primeParsedCubeLut(lutPath: string, cubeText: string): ParsedCubeLut {
  const parsed = parseCubeLut(cubeText);
  parsedCache.set(lutPath, parsed);
  failedAt.delete(lutPath);
  bumpRevision();
  return parsed;
}

function loadCubeLutAsync(lutPath: string): Promise<ParsedCubeLut | null> {
  const existing = parsedCache.get(lutPath);
  if (existing) return Promise.resolve(existing);

  const lastFail = failedAt.get(lutPath);
  if (lastFail !== undefined && Date.now() - lastFail < FAILURE_COOLDOWN_MS) {
    return Promise.resolve(null);
  }

  const pending = inFlight.get(lutPath);
  if (pending) return pending;

  const bridge = typeof window !== 'undefined' ? window.yedpBridge : undefined;
  if (!bridge?.exportMedia?.readCubeLutFile) return Promise.resolve(null);

  const p = bridge.exportMedia
    .readCubeLutFile(lutPath)
    .then((text) => {
      if (!text) {
        failedAt.set(lutPath, Date.now());
        return null;
      }
      const parsed = parseCubeLut(text);
      parsedCache.set(lutPath, parsed);
      failedAt.delete(lutPath);
      bumpRevision();
      return parsed;
    })
    .catch(() => {
      failedAt.set(lutPath, Date.now());
      return null;
    })
    .finally(() => {
      inFlight.delete(lutPath);
    });

  inFlight.set(lutPath, p);
  return p;
}

export function getLoadedCubeLut(lutPath: string | null | undefined): ParsedCubeLut | null {
  if (!lutPath || !lutPath.trim()) return null;
  const hit = parsedCache.get(lutPath);
  if (hit) return hit;
  void loadCubeLutAsync(lutPath);
  return null;
}

export async function ensureProjectCubeLutsLoaded(project: ProjectState): Promise<void> {
  const paths = new Set<string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const p = clip.params.grade.lutPath;
      if (p && p.trim()) paths.add(p);
    }
  }
  if (paths.size === 0) return;
  await Promise.all(Array.from(paths).map((p) => loadCubeLutAsync(p)));
}
