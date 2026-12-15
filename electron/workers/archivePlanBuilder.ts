import * as fs from 'node:fs';
import * as path from 'node:path';
import { ArchiveAnalysisResult } from '../../src/contracts/archive-ipc-types';
import { computeMorphCutCacheKey } from '../../src/contracts/morph-cut-key';
import { MediaAsset, ProjectState } from '../../src/contracts/project-types';
import { applyProjectPathMap, relativizeProjectPaths } from '../../src/systems/core/projectPathResolver';
import { AiMediaCategory } from '../main/projectMediaPaths';
import { hashFileKey } from './binaryLookup';

export type ArchiveCopyBucket = 'media' | 'ai' | 'cache';

export interface ArchiveCopyItem {
  readonly sourcePath: string;
  readonly destRelativePath: string;
  readonly bytes: number;
  readonly bucket: ArchiveCopyBucket;
}

export interface ArchiveCopyPlan {
  readonly items: readonly ArchiveCopyItem[];
  readonly relPathMap: Readonly<Record<string, string>>;
  readonly includedAssetIds: ReadonlySet<string>;
  readonly analysis: ArchiveAnalysisResult;
}

function isAiAssetPath(filePath: string, variantMode?: string): AiMediaCategory | null {
  if (variantMode === 'inpaint-clean') return 'Inpaint';
  if (variantMode?.startsWith('rife-')) return 'Interpolated';
  if (variantMode) return 'Upscaled';
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  if (norm.includes('/ai_media/inpaint/')) return 'Inpaint';
  if (norm.includes('/ai_media/interpolated/')) return 'Interpolated';
  if (norm.includes('/ai_media/audio_stems/') || /_[a-f0-9]{8,}_(?:voice|background)\.wav$/i.test(norm)) {
    return 'Audio_Stems';
  }
  if (norm.includes('/ai_media/upscaled/')) return 'Upscaled';
  if (norm.includes('/ai_media/masks/')) return 'Masks';
  if (norm.includes('/ai_media/transitions/')) return 'Transitions';
  if (norm.includes('/ai_media/audio_cleaned/')) return 'Audio_Cleaned';
  if (norm.includes('/ai_media/luts/')) return 'LUTs';
  return null;
}

export function collectIncludedAssetIds(
  project: ProjectState,
  includeUnusedAssets: boolean
): Set<string> {
  if (includeUnusedAssets) {
    return new Set(project.assets.filter((a) => !a.filePath.startsWith('mock://')).map((a) => a.id));
  }
  const used = new Set<string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      used.add(clip.assetId);
      if (clip.originalAssetId) used.add(clip.originalAssetId);
      for (const v of clip.upscaledVariants ?? []) used.add(v.assetId);
      for (const t of clip.takes ?? []) used.add(t.assetId);
      if (clip.params.shotMatch.referenceAssetId) used.add(clip.params.shotMatch.referenceAssetId);
    }
  }
  return used;
}

function allocateUniqueDest(
  dirRel: string,
  baseName: string,
  usedDest: Set<string>
): string {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length) || 'file';
  let candidate = path.posix.join(dirRel, baseName);
  let counter = 2;
  while (usedDest.has(candidate.toLowerCase())) {
    candidate = path.posix.join(dirRel, `${stem}_${counter}${ext}`);
    counter += 1;
  }
  usedDest.add(candidate.toLowerCase());
  return candidate;
}

async function statFile(filePath: string): Promise<fs.Stats | null> {
  try {
    const st = await fs.promises.stat(filePath);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

export async function buildArchivePlan(opts: {
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly activeCacheRoot: string | null;
  readonly includeUnusedAssets: boolean;
  readonly includeCache: boolean;
}): Promise<ArchiveCopyPlan> {
  const { project, projectFilePath, activeCacheRoot, includeUnusedAssets, includeCache } = opts;
  const includedAssetIds = collectIncludedAssetIds(project, includeUnusedAssets);
  const assetById = new Map<string, MediaAsset>(project.assets.map((a) => [a.id, a]));
  const variantModeByAssetId = new Map<string, string>();
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      for (const v of clip.upscaledVariants ?? []) variantModeByAssetId.set(v.assetId, v.mode);
    }
  }

  const items: ArchiveCopyItem[] = [];
  const relPathMap: Record<string, string> = {};
  const srcToDest = new Map<string, string>();
  const usedDest = new Set<string>();
  const missingSet = new Set<string>();

  let mediaFiles = 0;
  let mediaBytes = 0;
  let aiFiles = 0;
  let aiBytes = 0;
  let cacheFiles = 0;
  let cacheBytes = 0;

  const enqueueFile = async (
    srcPath: string | null | undefined,
    destDirRel: string,
    bucket: ArchiveCopyBucket,
    mapInProject: boolean
  ): Promise<fs.Stats | null> => {
    if (!srcPath || srcPath.startsWith('mock://')) return null;
    const normKey = path.resolve(srcPath).toLowerCase();
    const existing = srcToDest.get(normKey);
    if (existing) {
      if (mapInProject) relPathMap[srcPath] = existing;
      return await statFile(srcPath);
    }
    const st = await statFile(srcPath);
    if (!st) {
      missingSet.add(srcPath);
      return null;
    }
    const destRel = allocateUniqueDest(destDirRel, path.basename(srcPath), usedDest);
    srcToDest.set(normKey, destRel);
    if (mapInProject) relPathMap[srcPath] = destRel;
    items.push({ sourcePath: srcPath, destRelativePath: destRel, bytes: st.size, bucket });
    if (bucket === 'media') {
      mediaFiles += 1;
      mediaBytes += st.size;
    } else if (bucket === 'ai') {
      aiFiles += 1;
      aiBytes += st.size;
    } else {
      cacheFiles += 1;
      cacheBytes += st.size;
    }
    return st;
  };

  for (const asset of project.assets) {
    if (!includedAssetIds.has(asset.id)) continue;
    const aiCat = isAiAssetPath(asset.filePath, variantModeByAssetId.get(asset.id));
    const srcStat = aiCat
      ? await enqueueFile(asset.filePath, `AI_Media/${aiCat}`, 'ai', true)
      : await enqueueFile(asset.filePath, 'Media', 'media', true);

    if (asset.cleanedAudioPath) {
      await enqueueFile(asset.cleanedAudioPath, 'AI_Media/Audio_Cleaned', 'ai', true);
    }
    if (includeCache) {
      if (asset.proxyPath) await enqueueFile(asset.proxyPath, '.yedp-cache/proxies', 'cache', true);
      if (asset.waveformPath) await enqueueFile(asset.waveformPath, '.yedp-cache/waveforms', 'cache', true);
      if (asset.thumbnailPath) {
        const thumbStat = await enqueueFile(asset.thumbnailPath, '.yedp-cache/thumbnails', 'cache', true);
        if (thumbStat) {
          try {
            const raw = await fs.promises.readFile(asset.thumbnailPath, 'utf-8');
            const parsed = JSON.parse(raw) as { spriteFileName?: string; posterFileName?: string };
            const dir = path.dirname(asset.thumbnailPath);
            if (parsed.spriteFileName) {
              await enqueueFile(path.join(dir, parsed.spriteFileName), '.yedp-cache/thumbnails', 'cache', false);
            }
            if (parsed.posterFileName) {
              await enqueueFile(path.join(dir, parsed.posterFileName), '.yedp-cache/thumbnails', 'cache', false);
            }
          } catch {
            // Non-fatal: manifest parse failure should not abort archive
          }
        }
      }
      if (asset.kind === 'video' && activeCacheRoot && srcStat) {
        const key = hashFileKey(asset.filePath, srcStat.size, srcStat.mtimeMs);
        const wavPath = path.join(activeCacheRoot, 'audio', `audio_${key}.wav`);
        if (await statFile(wavPath)) {
          await enqueueFile(wavPath, '.yedp-cache/audio', 'cache', false);
        }
      }
    }
  }

  const projectDir = projectFilePath ? path.dirname(projectFilePath) : null;
  for (const track of project.tracks) {
    const clipById = new Map(track.clips.map((c) => [c.id, c]));
    for (const clip of track.clips) {
      if (clip.params.mask.aiMattePath) {
        await enqueueFile(clip.params.mask.aiMattePath, 'AI_Media/Masks', 'ai', true);
      }
      if (clip.params.audio.cleanedCachePath) {
        await enqueueFile(clip.params.audio.cleanedCachePath, 'AI_Media/Audio_Cleaned', 'ai', true);
      }
      const lutPath = (clip.params.grade as { lutPath?: string | null }).lutPath;
      if (lutPath) await enqueueFile(lutPath, 'AI_Media/LUTs', 'ai', true);
    }

    if (track.kind === 'video') {
      for (const tr of track.transitions) {
        if (tr.kind !== 'morph-cut' || !tr.fromClipId || !tr.toClipId) continue;
        const prev = clipById.get(tr.fromClipId);
        const next = clipById.get(tr.toClipId);
        const assetA = prev ? assetById.get(prev.assetId) : undefined;
        const assetB = next ? assetById.get(next.assetId) : undefined;
        if (prev && next && assetA && assetB) {
          const mKey = computeMorphCutCacheKey({
            clipA: prev,
            assetA,
            clipB: next,
            assetB,
            transitionDurationTicks: tr.durationTicks,
            fps: project.sequence.fps,
          });
          const candidates = [
            projectDir ? path.join(projectDir, 'AI_Media', 'Transitions', `morph_${mKey}.mp4`) : null,
            activeCacheRoot ? path.join(activeCacheRoot, 'transitions', `morph_${mKey}.mp4`) : null,
          ].filter((p): p is string => Boolean(p));
          for (const cand of candidates) {
            if (await statFile(cand)) {
              await enqueueFile(cand, 'AI_Media/Transitions', 'ai', false);
              break;
            }
          }
        }
      }
    }
  }

  return {
    items,
    relPathMap,
    includedAssetIds,
    analysis: {
      mediaFiles,
      mediaBytes,
      aiFiles,
      aiBytes,
      cacheFiles,
      cacheBytes,
      totalBytes: mediaBytes + aiBytes + cacheBytes,
      missingFiles: [...missingSet],
    },
  };
}

export function buildArchivedProjectState(
  project: ProjectState,
  plan: ArchiveCopyPlan,
  archiveRoot: string,
  includeUnusedAssets: boolean,
  includeCache: boolean
): ProjectState {
  const filteredAssets = project.assets
    .filter((a) => includeUnusedAssets || plan.includedAssetIds.has(a.id) || a.filePath.startsWith('mock://'))
    .map((a) =>
      includeCache ? a : { ...a, proxyPath: null, waveformPath: null, thumbnailPath: null }
    );
  const base: ProjectState = { ...project, assets: filteredAssets };
  const absMap: Record<string, string> = {};
  for (const [src, rel] of Object.entries(plan.relPathMap)) {
    absMap[src] = path.join(archiveRoot, rel);
  }
  const remapped = applyProjectPathMap(base, absMap);
  return relativizeProjectPaths(remapped, archiveRoot);
}
