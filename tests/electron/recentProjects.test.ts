import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fakeUserData = path.join(os.tmpdir(), `yedp-recent-test-${process.pid}`);

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => fakeUserData,
  },
}));

import {
  MAX_RECENT_PROJECTS,
  addRecentProject,
  clearRecentProjects,
  readRecentProjects,
  removeRecentProject,
} from '../../electron/main/recentProjectsStore';

describe('recentProjectsStore MRU persistence', () => {
  afterEach(async () => {
    await fs.promises.rm(fakeUserData, { recursive: true, force: true }).catch(() => {});
  });

  it('caps at 10 entries, deduplicates re-opened paths to top, removes missing, and clears', async () => {
    const storeFile = path.join(fakeUserData, 'recent-projects.json');
    expect(await readRecentProjects(storeFile)).toEqual([]);

    for (let i = 1; i <= 12; i++) {
      await addRecentProject(`E:/Projects/Episode_${i}.yedp.json`, storeFile);
    }

    const after12 = await readRecentProjects(storeFile);
    expect(after12).toHaveLength(MAX_RECENT_PROJECTS);
    expect(after12[0]?.name).toBe('Episode_12');
    expect(after12[9]?.name).toBe('Episode_3');

    // Re-opening Episode_5 moves it to index 0 without duplicating
    const reordered = await addRecentProject('E:/Projects/Episode_5.yedp.json', storeFile);
    expect(reordered).toHaveLength(MAX_RECENT_PROJECTS);
    expect(reordered[0]?.name).toBe('Episode_5');
    expect(reordered[1]?.name).toBe('Episode_12');

    // Removing a missing path drops it cleanly
    const afterRemove = await removeRecentProject('E:/Projects/Episode_5.yedp.json', storeFile);
    expect(afterRemove).toHaveLength(MAX_RECENT_PROJECTS - 1);
    expect(afterRemove.some((e) => e.name === 'Episode_5')).toBe(false);

    // Clear resets to empty
    const cleared = await clearRecentProjects(storeFile);
    expect(cleared).toEqual([]);
    expect(await readRecentProjects(storeFile)).toEqual([]);
  });
});
