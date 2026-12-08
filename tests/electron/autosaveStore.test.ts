import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
  },
}));

import {
  clearAutosaveSnapshot,
  readAutosaveSnapshot,
  writeAutosaveSnapshot,
} from '../../electron/main/autosaveStore';

describe('autosaveStore', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it('writes, reads, and clears an autosave snapshot atomically', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-autosave-'));
    tempDirs.push(tmp);

    expect(await readAutosaveSnapshot(tmp)).toBeNull();

    const ok = await writeAutosaveSnapshot(
      {
        projectJson: '{"projectName":"CrashTest"}',
        projectFilePath: 'C:/edits/demo.yedp.json',
        projectName: 'CrashTest',
        savedAtIso: '2026-12-01T12:00:00.000Z',
      },
      tmp
    );
    expect(ok).toBe(true);

    const loaded = await readAutosaveSnapshot(tmp);
    expect(loaded).toEqual({
      projectJson: '{"projectName":"CrashTest"}',
      projectFilePath: 'C:/edits/demo.yedp.json',
      projectName: 'CrashTest',
      savedAtIso: '2026-12-01T12:00:00.000Z',
    });

    expect(await clearAutosaveSnapshot(tmp)).toBe(true);
    expect(await readAutosaveSnapshot(tmp)).toBeNull();
  });
});
