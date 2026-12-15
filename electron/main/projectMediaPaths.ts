import * as os from 'node:os';
import * as path from 'node:path';

export type AiMediaCategory =
  | 'Upscaled'
  | 'Interpolated'
  | 'Inpaint'
  | 'Masks'
  | 'Audio_Stems'
  | 'Audio_Cleaned'
  | 'Transitions'
  | 'LUTs';

function getUserDataDirSafe(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    const dir = electron?.app?.getPath?.('userData');
    if (typeof dir === 'string' && dir.trim().length > 0) return dir;
  } catch {
    // Fallback for Vitest / non-Electron Node test environments
  }
  return path.join(os.tmpdir(), 'yedp-edit-userData');
}

/**
 * Isolated staging directory for AI outputs created before a project is saved.
 * Intentionally outside `.yedp-cache` so purging cache never deletes AI renders.
 */
export function getAiStagingRoot(): string {
  return path.join(getUserDataDirSafe(), 'yedp-ai-staging');
}

export function resolveProjectAiMediaDir(
  projectFilePath: string | null | undefined,
  category: AiMediaCategory
): string {
  if (typeof projectFilePath === 'string' && projectFilePath.trim().length > 0) {
    return path.join(path.dirname(projectFilePath), 'AI_Media', category);
  }
  return path.join(getAiStagingRoot(), category);
}
