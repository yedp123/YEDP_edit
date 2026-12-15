import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AudioCleanupRequest, AudioCleanupResult } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { getFfmpegPath, getModelSearchDirs, getModelsDir, pathToMediaUrl } from './binaryLookup';
import { runTrackedCommand } from './jobManager';
import { atomicDownloadModel } from './modelDownloadHelper';

export const FALLBACK_SPEECH_DENOISE_CHAIN = 'highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick';
export const VOICE_LOUDNORM_FILTER = 'loudnorm=I=-16:TP=-1.5:LRA=11';

const RNNOISE_BD_MODEL_URL =
  'https://raw.githubusercontent.com/GregorR/rnnoise-models/0b10975e78c87bc8424d5b2069b2bf7fc6bc3a50/beguiling-drafter-2018-08-30/bd.rnnn';

/**
 * Escapes a filesystem path for safe embedding inside an FFmpeg `-af` option (`arnndn=m=...`),
 * using FFmpeg `av_get_token` unquoted character escaping (since `\` does NOT escape `'` inside `'...'`!).
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  const forward = filePath.replace(/\\/g, '/');
  const escaped = forward.replace(/([\\':;,[\]=\s])/g, '\\$1');
  return escaped;
}

/**
 * Scans `bin/models/` (or an explicit override directory for tests) for an RNNoise `.rnnn` model.
 * Returns the absolute path of the first non-empty `.rnnn` model found, or `null` if none exists.
 */
export function resolveRnnoiseModelPath(modelsDirOverride?: string): string | null {
  const candidates: string[] = modelsDirOverride ? [modelsDirOverride] : getModelSearchDirs();

  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs
        .readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith('.rnnn'))
        .sort((a, b) => a.localeCompare(b));
      for (const fileName of entries) {
        const full = path.join(dir, fileName);
        const stat = fs.statSync(full);
        if (stat.isFile() && stat.size > 0) {
          return full;
        }
      }
    } catch {
      // ignore inaccessible candidate dir and try next
    }
  }
  return null;
}

export function buildAudioCleanupFilterChain(
  noiseReductionEnabled: boolean,
  normalizeVoiceEnabled: boolean,
  rnnoiseModelPath?: string | null
): string {
  const filters: string[] = [];
  if (noiseReductionEnabled) {
    const cleanModel = typeof rnnoiseModelPath === 'string' ? rnnoiseModelPath.trim() : '';
    if (cleanModel.length > 0) {
      filters.push(`highpass=f=80,arnndn=m=${escapeFfmpegFilterPath(cleanModel)}:mix=0.88,adeclick`);
    } else {
      filters.push(FALLBACK_SPEECH_DENOISE_CHAIN);
    }
  }
  if (normalizeVoiceEnabled) {
    filters.push(VOICE_LOUDNORM_FILTER);
  }
  return filters.join(',');
}

export function buildAudioCleanupHash(
  filePath: string,
  size: number,
  mtimeMs: number,
  noiseReductionEnabled: boolean,
  normalizeVoiceEnabled: boolean,
  rnnoiseModelPath?: string | null
): string {
  const nrEngine =
    noiseReductionEnabled && rnnoiseModelPath
      ? `arnndn:${path.basename(rnnoiseModelPath).toLowerCase()}`
      : 'afftdn-v2';
  const raw = `${path.resolve(filePath)}|${size}|${Math.round(mtimeMs)}|nr=${noiseReductionEnabled ? 1 : 0}|eng=${nrEngine}|norm=${normalizeVoiceEnabled ? 1 : 0}`;
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
}

async function runFfmpegAudioPass(
  jobId: string,
  inputPath: string,
  filterChain: string,
  tempPath: string
): Promise<void> {
  await runTrackedCommand(jobId, getFfmpegPath(), [
    '-y',
    '-v',
    'error',
    '-i',
    inputPath,
    '-vn',
    '-af',
    filterChain,
    '-ac',
    '2',
    '-ar',
    '48000',
    '-c:a',
    'pcm_s16le',
    tempPath,
  ]);
}

/**
 * Tier 2 Cached Cleanup Worker:
 * Uses neural `arnndn` when an `.rnnn` model is available in `bin/models/`, with automatic
 * safe fallback to `highpass=f=80,afftdn=nf=-22:nt=w:om=o,adeclick` + optional `-16 LUFS`
 * `loudnorm` into `<cacheRoot>/audio/clean_<hash>.wav` without ever touching source media.
 */
export async function runAudioCleanup(req: AudioCleanupRequest): Promise<AudioCleanupResult> {
  if (!req.noiseReductionEnabled && !req.normalizeVoiceEnabled) {
    return {
      clipId: req.clipId,
      cleanedPath: req.filePath,
      mediaUrl: pathToMediaUrl(req.filePath),
    };
  }

  processWatchdog.clearCancelled(req.jobId);
  const stat = await fs.promises.stat(req.filePath);
  let modelPath = req.noiseReductionEnabled ? resolveRnnoiseModelPath() : null;
  if (req.noiseReductionEnabled && !modelPath) {
    try {
      const targetModel = path.join(getModelsDir(), 'bd.rnnn');
      modelPath = await atomicDownloadModel(req.jobId, RNNOISE_BD_MODEL_URL, targetModel, 10_000);
    } catch {
      modelPath = null;
    }
  }
  const hash = buildAudioCleanupHash(
    req.filePath,
    stat.size,
    stat.mtimeMs,
    req.noiseReductionEnabled,
    req.normalizeVoiceEnabled,
    modelPath
  );

  const audioDir = resolveProjectAiMediaDir(req.projectFilePath, 'Audio_Cleaned');
  await fs.promises.mkdir(audioDir, { recursive: true });
  const cleanedPath = path.join(audioDir, `clean_${hash}.wav`);

  if (fs.existsSync(cleanedPath)) {
    const cachedStat = await fs.promises.stat(cleanedPath);
    if (cachedStat.size > 44) {
      return {
        clipId: req.clipId,
        cleanedPath,
        mediaUrl: pathToMediaUrl(cleanedPath),
      };
    }
  }

  const tempPath = path.join(audioDir, `clean_${hash}.${Date.now()}.part.wav`);

  try {
    const primaryChain = buildAudioCleanupFilterChain(
      req.noiseReductionEnabled,
      req.normalizeVoiceEnabled,
      modelPath
    );
    try {
      await runFfmpegAudioPass(req.jobId, req.filePath, primaryChain, tempPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!modelPath || /cancel/i.test(msg)) {
        throw err;
      }
      // Automatic safe fallback if FFmpeg rejects the `.rnnn` model at runtime
      const fallbackChain = buildAudioCleanupFilterChain(
        req.noiseReductionEnabled,
        req.normalizeVoiceEnabled,
        null
      );
      await runFfmpegAudioPass(req.jobId, req.filePath, fallbackChain, tempPath);
    }

    await fs.promises.rename(tempPath, cleanedPath);
    return {
      clipId: req.clipId,
      cleanedPath,
      mediaUrl: pathToMediaUrl(cleanedPath),
    };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    try {
      if (fs.existsSync(tempPath)) {
        await fs.promises.rm(tempPath, { force: true });
      }
    } catch {
      // ignore temp cleanup failure
    }
  }
}
