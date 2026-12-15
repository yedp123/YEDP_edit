import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProjectState } from '../../src/contracts/project-types';
import {
  AiMediaCategory,
  getAiStagingRoot,
  resolveProjectAiMediaDir,
} from '../main/projectMediaPaths';

function inferCategoryForAssetPath(filePath: string, variantMode?: string): AiMediaCategory {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  if (variantMode === 'inpaint-clean' || norm.includes('/inpaint/')) return 'Inpaint';
  if (variantMode?.startsWith('rife-') || norm.includes('/interpolated/')) return 'Interpolated';
  if (norm.includes('/audio_stems/') || norm.includes('/stems/') || /_[a-f0-9]{8,}_(?:voice|background)\.wav$/i.test(norm)) {
    return 'Audio_Stems';
  }
  if (norm.includes('/masks/') || /matte_[a-f0-9]{8,}\.mp4$/i.test(norm)) return 'Masks';
  if (norm.includes('/transitions/') || /morph_[a-f0-9]{8,}\.mp4$/i.test(norm)) return 'Transitions';
  if (norm.includes('/audio_cleaned/') || /clean_[a-f0-9]{8,}\.wav$/i.test(norm)) return 'Audio_Cleaned';
  if (norm.includes('/luts/') || norm.endsWith('.cube')) return 'LUTs';
  return 'Upscaled';
}

function isInsideDir(filePath: string, dirPath: string): boolean {
  const f = path.resolve(filePath).toLowerCase();
  const d = path.resolve(dirPath).toLowerCase();
  return f.startsWith(d + path.sep.toLowerCase());
}

function shouldConsolidatePath(
  filePath: string,
  targetAiDir: string,
  stagingRoot: string
): boolean {
  if (!filePath || filePath.startsWith('mock://')) return false;
  if (isInsideDir(filePath, targetAiDir)) return false;
  if (isInsideDir(filePath, stagingRoot)) return true;
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  return (
    norm.includes('/.yedp-cache/') ||
    norm.includes('/yedp-cache/') ||
    norm.includes('/exports_ai/') ||
    norm.includes('/ai_media/')
  );
}

async function copyAtomicIfNeeded(src: string, dst: string): Promise<boolean> {
  const srcStat = await fs.promises.stat(src).catch(() => null);
  if (!srcStat || !srcStat.isFile()) return false;
  const dstStat = await fs.promises.stat(dst).catch(() => null);
  if (dstStat && dstStat.isFile() && dstStat.size === srcStat.size) {
    return true;
  }
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  const part = `${dst}.${process.pid}.${Date.now()}.part`;
  await fs.promises.copyFile(src, part);
  await fs.promises.rm(dst, { force: true }).catch(() => undefined);
  await fs.promises.rename(part, dst);
  return true;
}

export async function consolidateProjectAiMedia(opts: {
  readonly project: ProjectState;
  readonly targetProjectFilePath: string;
}): Promise<{ readonly relocatedCount: number; readonly pathMap: Record<string, string> }> {
  const { project, targetProjectFilePath } = opts;
  const stagingRoot = getAiStagingRoot();
  const targetAiRoot = path.join(path.dirname(targetProjectFilePath), 'AI_Media');
  const candidates = new Map<string, AiMediaCategory>();

  const variantModeByAssetId = new Map<string, string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      for (const v of clip.upscaledVariants ?? []) {
        variantModeByAssetId.set(v.assetId, v.mode);
      }
      const matte = clip.params.mask.aiMattePath;
      if (matte && shouldConsolidatePath(matte, targetAiRoot, stagingRoot)) {
        candidates.set(matte, 'Masks');
      }
      const cleanWav = clip.params.audio.cleanedCachePath;
      if (cleanWav && shouldConsolidatePath(cleanWav, targetAiRoot, stagingRoot)) {
        candidates.set(cleanWav, 'Audio_Cleaned');
      }
      const lutPath = (clip.params.grade as { lutPath?: string | null }).lutPath;
      if (lutPath && shouldConsolidatePath(lutPath, targetAiRoot, stagingRoot)) {
        candidates.set(lutPath, 'LUTs');
      }
    }
  }

  for (const asset of project.assets) {
    const vMode = variantModeByAssetId.get(asset.id);
    if (vMode || shouldConsolidatePath(asset.filePath, targetAiRoot, stagingRoot)) {
      if (shouldConsolidatePath(asset.filePath, targetAiRoot, stagingRoot)) {
        candidates.set(asset.filePath, inferCategoryForAssetPath(asset.filePath, vMode));
      }
    }
    if (asset.cleanedAudioPath && shouldConsolidatePath(asset.cleanedAudioPath, targetAiRoot, stagingRoot)) {
      candidates.set(asset.cleanedAudioPath, 'Audio_Cleaned');
    }
  }

  const pathMap: Record<string, string> = {};
  let relocatedCount = 0;

  for (const [srcPath, category] of candidates.entries()) {
    const destDir = resolveProjectAiMediaDir(targetProjectFilePath, category);
    const destPath = path.join(destDir, path.basename(srcPath));
    const ok = await copyAtomicIfNeeded(srcPath, destPath);
    if (ok) {
      pathMap[srcPath] = destPath;
      relocatedCount += 1;
      if (isInsideDir(srcPath, stagingRoot)) {
        await fs.promises.rm(srcPath, { force: true }).catch(() => undefined);
      }
    }
  }

  return { relocatedCount, pathMap };
}
