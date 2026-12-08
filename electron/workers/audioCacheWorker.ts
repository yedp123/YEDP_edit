import * as fs from 'node:fs';
import * as path from 'node:path';
import { AudioWavCacheRequest, AudioWavCacheResult } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath, hashFileKey, pathToMediaUrl } from './binaryLookup';
import { runTrackedCommand, withLightJobSlot } from './jobManager';

const AUDIO_EXT_READY = new Set(['.wav', '.mp3', '.flac', '.aac']);
const DIRECT_AUDIO_MAX_BYTES = 60 * 1024 * 1024; // 60 MB

/**
 * Produces a lightweight 44.1 kHz 16-bit PCM WAV cache file for instant WebAudio
 * RAM decoding (so even multi-GB 4K video files decode audio in milliseconds).
 */
export async function extractCachedAudioWav(
  req: AudioWavCacheRequest
): Promise<AudioWavCacheResult> {
  const stat = await fs.promises.stat(req.filePath);
  const ext = path.extname(req.filePath).toLowerCase();

  // Small standalone audio files can be decoded directly by WebAudio without duplicating on disk
  if (AUDIO_EXT_READY.has(ext) && stat.size <= DIRECT_AUDIO_MAX_BYTES) {
    return {
      assetId: req.assetId,
      wavPath: req.filePath,
      mediaUrl: pathToMediaUrl(req.filePath),
    };
  }

  const key = hashFileKey(req.filePath, stat.size, stat.mtimeMs);
  const audioDir = path.join(req.cacheRoot, 'audio');
  await fs.promises.mkdir(audioDir, { recursive: true });
  const wavPath = path.join(audioDir, `audio_${key}.wav`);

  if (fs.existsSync(wavPath)) {
    const cachedStat = await fs.promises.stat(wavPath);
    if (cachedStat.size > 44) {
      return { assetId: req.assetId, wavPath, mediaUrl: pathToMediaUrl(wavPath) };
    }
  }

  const tempPath = path.join(audioDir, `audio_${key}.${Date.now()}.part.wav`);
  processWatchdog.clearCancelled(req.jobId);
  try {
    await withLightJobSlot(() =>
      runTrackedCommand(req.jobId, getFfmpegPath(), [
        '-y',
        '-v',
        'error',
        '-i',
        req.filePath,
        '-vn',
        '-ac',
        '2',
        '-ar',
        '44100',
        '-c:a',
        'pcm_s16le',
        tempPath,
      ])
    );
    await fs.promises.rename(tempPath, wavPath);
    return { assetId: req.assetId, wavPath, mediaUrl: pathToMediaUrl(wavPath) };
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
