import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  WhisperSegment,
  WhisperTranscribeRequest,
  WhisperTranscribeResult,
} from '../../src/contracts/ipc-types';
import {
  RationalFps,
  secondsToTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath } from './binaryLookup';
import { ProgressSink, runTrackedCommand } from './jobManager';
import {
  checkWhisperStatus,
  getWhisperExePath,
  getWhisperModelPath,
} from './whisperInstaller';

interface WhisperJsonEntry {
  readonly offsets?: { readonly from?: number; readonly to?: number };
  readonly text?: string;
}

export function parseWhisperJsonSegments(
  rawJson: string,
  fps: RationalFps
): WhisperSegment[] {
  const parsed = JSON.parse(rawJson) as { transcription?: readonly WhisperJsonEntry[] };
  const list = parsed.transcription ?? [];
  const tpf = ticksPerFrame(fps);
  const out: WhisperSegment[] = [];

  for (const item of list) {
    const clean = (item.text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean || clean === '[BLANK_AUDIO]' || clean === '(music)') continue;
    const fromMs = Number(item.offsets?.from ?? 0);
    const toMs = Number(item.offsets?.to ?? fromMs + 500);
    const startTicks = Math.max(0, snapTicksToFrame(secondsToTicks(fromMs / 1000), fps));
    const endTicks = Math.max(
      startTicks + tpf,
      snapTicksToFrame(secondsToTicks(Math.max(toMs, fromMs + 150) / 1000), fps)
    );
    out.push({ startTicks, endTicks, text: clean });
  }
  return out;
}

export async function transcribeAudioWithWhisper(
  req: WhisperTranscribeRequest,
  onProgress: ProgressSink
): Promise<WhisperTranscribeResult> {
  const status = await checkWhisperStatus();
  if (!status.installed) {
    throw new Error('Whisper captions model is not installed. Click Download Whisper first.');
  }

  processWatchdog.clearCancelled(req.jobId);
  const stamp = `${process.pid}-${Date.now()}`;
  const tempWav = path.join(os.tmpdir(), `yedp-whisper-${stamp}.wav`);
  const outBase = path.join(os.tmpdir(), `yedp-whisper-${stamp}`);
  const outJson = `${outBase}.json`;

  try {
    onProgress({
      jobId: req.jobId,
      kind: 'captions',
      stage: 'Extracting 16 kHz dialogue audio...',
      percent: 15,
    });

    await runTrackedCommand(req.jobId, getFfmpegPath(), [
      '-y',
      '-hide_banner',
      '-nostats',
      '-ss',
      Math.max(0, req.startSec).toFixed(4),
      '-i',
      req.filePath,
      '-t',
      Math.max(0.2, req.durationSec).toFixed(4),
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      tempWav,
    ]);

    onProgress({
      jobId: req.jobId,
      kind: 'captions',
      stage: 'Transcribing speech offline...',
      percent: 45,
    });

    await runTrackedCommand(req.jobId, getWhisperExePath(), [
      '-m',
      getWhisperModelPath(),
      '-f',
      tempWav,
      '-ojf',
      '-of',
      outBase,
      '-ml',
      '42',
      '-sow',
    ]);

    const jsonText = await fs.promises.readFile(outJson, 'utf8');
    const segments = parseWhisperJsonSegments(jsonText, req.fps);

    onProgress({
      jobId: req.jobId,
      kind: 'captions',
      stage: `Transcribed ${segments.length} caption segment(s)`,
      percent: 100,
    });

    return { segments };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(tempWav, { force: true }).catch(() => {});
    await fs.promises.rm(outJson, { force: true }).catch(() => {});
  }
}
