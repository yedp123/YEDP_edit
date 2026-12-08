import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ort from 'onnxruntime-node';
import { StemSplitRequest, StemSplitResult } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath, getStemModelPath } from './binaryLookup';
import { ProgressSink, runTrackedCommand } from './jobManager';
import { probeMediaFile } from './probeWorker';
import { separateStereoStemsWithRunner, streamDiskStemSeparation } from './stemSeparationCore';

export { separateStereoStemsWithRunner };

const MDX_SAMPLE_RATE = 44100;
const EXPORT_STEM_SAMPLE_RATE = 48000;
const SESSION_IDLE_RELEASE_MS = 90_000;

let cachedSession: { modelPath: string; session: ort.InferenceSession } | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let activeInferences = 0;

function scheduleSessionIdleRelease(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeInferences === 0 && cachedSession) {
      const toRelease = cachedSession.session;
      cachedSession = null;
      void toRelease.release().catch(() => undefined);
    }
  }, SESSION_IDLE_RELEASE_MS);
}

async function getStemInferenceSession(modelPath: string): Promise<ort.InferenceSession> {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (cachedSession && cachedSession.modelPath === modelPath) {
    return cachedSession.session;
  }
  if (cachedSession) {
    const old = cachedSession.session;
    cachedSession = null;
    await old.release().catch(() => undefined);
  }
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  });
  cachedSession = { modelPath, session };
  return session;
}

function sanitizeStemBaseName(clipName: string): string {
  const withoutExt = clipName.replace(/\.[^/.]+$/, '');
  const clean = withoutExt.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return clean || 'Clip';
}

function resolveStemsOutputDir(projectFilePath: string | null, cacheRoot: string): string {
  if (projectFilePath && projectFilePath.trim().length > 0) {
    return path.join(path.dirname(projectFilePath), 'Exports_AI', 'Audio_Stems');
  }
  return path.join(cacheRoot, 'stems');
}

export async function runStemSplit(
  req: StemSplitRequest,
  onProgress: ProgressSink
): Promise<StemSplitResult> {
  const modelPath = getStemModelPath();
  if (!fs.existsSync(modelPath)) {
    throw new Error('Vocal separation model is not installed yet.');
  }

  processWatchdog.clearCancelled(req.jobId);
  const stat = await fs.promises.stat(req.inputPath);
  const hash = crypto
    .createHash('sha1')
    .update(`${path.resolve(req.inputPath)}|${stat.size}|${Math.round(stat.mtimeMs)}|mdx-voc-ft-v1`)
    .digest('hex')
    .slice(0, 10);

  const outDir = resolveStemsOutputDir(req.projectFilePath, req.cacheRoot);
  await fs.promises.mkdir(outDir, { recursive: true });
  const baseName = `${sanitizeStemBaseName(req.clipName)}_${hash}`;
  const voicePath = path.join(outDir, `${baseName}_Voice.wav`);
  const backgroundPath = path.join(outDir, `${baseName}_Background.wav`);

  if (fs.existsSync(voicePath) && fs.existsSync(backgroundPath)) {
    const [voiceProbe, backgroundProbe] = await Promise.all([
      probeMediaFile(voicePath, req.jobId),
      probeMediaFile(backgroundPath, req.jobId),
    ]);
    return { clipId: req.clipId, voicePath, backgroundPath, voiceProbe, backgroundProbe };
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-stem-'));
  const rawMixPath = path.join(tmpDir, 'mix.f32');
  const rawVoicePath = path.join(tmpDir, 'voice.f32');
  const rawBgPath = path.join(tmpDir, 'bg.f32');
  const voicePart = `${voicePath}.${process.pid}.${Date.now()}.part.wav`;
  const bgPart = `${backgroundPath}.${process.pid}.${Date.now()}.part.wav`;

  activeInferences += 1;
  try {
    onProgress({ jobId: req.jobId, kind: 'stem-split', stage: 'Decoding audio...', percent: 4 });
    await runTrackedCommand(req.jobId, getFfmpegPath(), [
      '-y', '-v', 'error', '-i', req.inputPath, '-vn',
      '-ac', '2', '-ar', String(MDX_SAMPLE_RATE), '-f', 'f32le', rawMixPath,
    ]);

    const mixStat = await fs.promises.stat(rawMixPath);
    const samplesPerCh = Math.floor(mixStat.size / 8);
    if (samplesPerCh < 64) {
      throw new Error('Clip has no audible samples to separate.');
    }

    onProgress({ jobId: req.jobId, kind: 'stem-split', stage: 'Loading AI Vocal Model...', percent: 10 });
    const session = await getStemInferenceSession(modelPath);
    const inName = session.inputNames[0]!;
    const outName = session.outputNames[0]!;
    const meta = (session.inputMetadata as unknown as Record<string, { dimensions?: readonly unknown[] }>)[inName];
    const dims = meta?.dimensions ?? [];
    const dimF = typeof dims[2] === 'number' && dims[2] > 0 ? dims[2] : 3072;
    const dimT = typeof dims[3] === 'number' && dims[3] > 0 ? dims[3] : 256;
    const nFft = dimF === 2048 ? 6144 : dimF === 2560 ? 5120 : 7680;

    await streamDiskStemSeparation({
      rawMixPath,
      rawVoicePath,
      rawBgPath,
      totalSamplesPerCh: samplesPerCh,
      nFft,
      dimF,
      dimT,
      isCancelled: () => processWatchdog.isCancelled(req.jobId),
      runModel: async (chunk) => {
        const inputTensor = new ort.Tensor('float32', chunk, [1, 4, dimF, dimT]);
        const outputs = await session.run({ [inName]: inputTensor });
        return outputs[outName]!.data as Float32Array;
      },
      onProgressPercent: (pct, winIdx, totalWin) => {
        onProgress({
          jobId: req.jobId,
          kind: 'stem-split',
          stage:
            totalWin > 1
              ? `Separating Voice & Background (Segment ${winIdx}/${totalWin})...`
              : 'Separating Voice & Background...',
          percent: pct,
        });
      },
    });

    onProgress({ jobId: req.jobId, kind: 'stem-split', stage: 'Writing 48kHz WAV stems...', percent: 93 });
    const encodeWav = async (rawIn: string, wavPart: string, wavFinal: string): Promise<void> => {
      await runTrackedCommand(req.jobId, getFfmpegPath(), [
        '-y', '-v', 'error', '-f', 'f32le', '-ar', String(MDX_SAMPLE_RATE), '-ac', '2',
        '-i', rawIn, '-ar', String(EXPORT_STEM_SAMPLE_RATE), '-ac', '2', '-c:a', 'pcm_s16le', wavPart,
      ]);
      await fs.promises.rm(wavFinal, { force: true }).catch(() => undefined);
      await fs.promises.rename(wavPart, wavFinal);
    };

    // Sequential encode avoids same-jobId close race while remaining near-instant on PCM WAV
    await encodeWav(rawVoicePath, voicePart, voicePath);
    await encodeWav(rawBgPath, bgPart, backgroundPath);

    const [voiceProbe, backgroundProbe] = await Promise.all([
      probeMediaFile(voicePath, req.jobId),
      probeMediaFile(backgroundPath, req.jobId),
    ]);

    onProgress({ jobId: req.jobId, kind: 'stem-split', stage: 'Stems Ready', percent: 100 });
    return { clipId: req.clipId, voicePath, backgroundPath, voiceProbe, backgroundProbe };
  } finally {
    activeInferences = Math.max(0, activeInferences - 1);
    scheduleSessionIdleRelease();
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.promises.rm(voicePart, { force: true }).catch(() => undefined);
    await fs.promises.rm(bgPart, { force: true }).catch(() => undefined);
  }
}
