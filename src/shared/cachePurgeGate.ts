let suspended = false;
const resumeListeners = new Set<() => void>();

export function isCacheGenerationSuspended(): boolean {
  return suspended;
}

export function setCacheGenerationSuspended(next: boolean): void {
  if (suspended === next) return;
  suspended = next;
  if (!next) {
    for (const fn of resumeListeners) fn();
  }
}

export function subscribeCacheGenerationResume(listener: () => void): () => void {
  resumeListeners.add(listener);
  return () => resumeListeners.delete(listener);
}

export function createRendererJobLimiter(
  maxConcurrent = 2,
  spacingMs = 20
): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: (() => void)[] = [];

  return async function runLimited<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      if (spacingMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, spacingMs));
      }
      active -= 1;
      const next = queue.shift();
      next?.();
    }
  };
}
