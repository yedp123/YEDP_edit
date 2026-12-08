import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ExportRequest, ExportResult } from '../../src/contracts/ipc-types';
import { isSafePreRenderedTempWav } from '../main/ipcSecurityHelpers';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath } from './binaryLookup';
import { buildExportFilterPlan } from './exportFilterBuilder';
import { detectGpuAndNvenc, selectEncoderArgs } from './exportWorker';

interface PipeSession {
  readonly req: ExportRequest;
  readonly proc: ChildProcess;
  readonly tempDir: string;
  readonly tempOutput: string;
  readonly encoderName: string;
  readonly expectedFrameBytes: number;
  readonly donePromise: Promise<ExportResult>;
  framesWritten: number;
}

const pipeSessions = new Map<string, PipeSession>();

async function runAudioMixPass(req: ExportRequest, tempDir: string, wavOut: string): Promise<boolean> {
  const audioPlan = buildExportFilterPlan({ ...req, codec: 'wav' });
  if (!audioPlan.hasAudioOut) return false;

  const scriptPath = path.join(tempDir, 'audio_filter.txt');
  await fs.promises.writeFile(scriptPath, audioPlan.filterScript, 'utf-8');

  const args = ['-y', '-hide_banner'];
  for (const p of audioPlan.inputPaths) args.push('-i', p);
  args.push('-filter_complex_script', scriptPath, '-vn', '-map', '[aout]', '-c:a', 'pcm_s16le', wavOut);

  return await new Promise((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { windowsHide: true });
    processWatchdog.register(req.jobId, proc);
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
      if (stderr.length > 6000) stderr = stderr.slice(-6000);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (processWatchdog.isCancelled(req.jobId)) reject(new Error('EXPORT_CANCELLED'));
      else if (code === 0) resolve(true);
      else reject(new Error(`Audio mix failed (code ${code}): ${stderr.slice(-400)}`));
    });
  });
}

export async function startFramePipeExport(
  req: ExportRequest
): Promise<{ ok: boolean; error?: string }> {
  const ext = path.extname(req.outputPath) || '.mp4';
  const tempOutput = `${req.outputPath}.part${ext}`;
  let tempDir = '';

  const prior = pipeSessions.get(req.jobId);
  if (prior) {
    processWatchdog.killJob(req.jobId);
    pipeSessions.delete(req.jobId);
  }

  try {
    processWatchdog.clearCancelled(req.jobId);
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-pipe-'));
    await fs.promises.mkdir(path.dirname(req.outputPath), { recursive: true });

    const safePreAudio =
      isSafePreRenderedTempWav(req.preRenderedAudioPath) && fs.existsSync(req.preRenderedAudioPath)
        ? req.preRenderedAudioPath
        : null;
    const wavPath = safePreAudio ?? path.join(tempDir, 'mix.wav');
    const hasAudio = safePreAudio ? true : await runAudioMixPass(req, tempDir, wavPath);
    const { hasNvenc } = await detectGpuAndNvenc();
    const { encoderName, args: encArgs } = selectEncoderArgs(
      req.codec,
      req.crf,
      req.audioBitrateKbps,
      hasNvenc,
      hasAudio
    );

    const w = Math.max(2, Math.floor((Number.isFinite(req.width) ? req.width : 1920) / 2) * 2);
    const h = Math.max(2, Math.floor((Number.isFinite(req.height) ? req.height : 1080) / 2) * 2);
    const fpsStr = `${req.fps.num}/${req.fps.den}`;
    const mappedEncArgs = encArgs.map((a) => (a === '[vout]' ? '0:v' : a === '[aout]' ? '1:a' : a));

    const cliArgs: string[] = [
      '-y',
      '-hide_banner',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${w}x${h}`,
      '-r',
      fpsStr,
      '-i',
      'pipe:0',
    ];
    if (hasAudio) cliArgs.push('-i', wavPath);
    cliArgs.push(...mappedEncArgs, tempOutput);

    const proc = spawn(getFfmpegPath(), cliArgs, { windowsHide: true });
    // Prevent unhandled EPIPE on early FFmpeg exit or user cancel from crashing Main!
    proc.stdin?.on('error', () => undefined);
    processWatchdog.register(req.jobId, proc);

    let stderrLog = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderrLog += d.toString();
      if (stderrLog.length > 6000) stderrLog = stderrLog.slice(-6000);
    });

    let session: PipeSession | null = null;
    const donePromise = new Promise<ExportResult>((resolve) => {
      proc.on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
      proc.on('close', async (code) => {
        if (session && pipeSessions.get(req.jobId) === session) {
          pipeSessions.delete(req.jobId);
        }
        try {
          if (processWatchdog.isCancelled(req.jobId)) {
            processWatchdog.clearCancelled(req.jobId);
            resolve({ ok: false, cancelled: true, error: 'Export cancelled by user.' });
          } else if (code === 0) {
            if (fs.existsSync(req.outputPath)) await fs.promises.rm(req.outputPath, { force: true });
            await fs.promises.rename(tempOutput, req.outputPath);
            resolve({ ok: true, outputPath: req.outputPath, encoderUsed: encoderName });
          } else {
            resolve({ ok: false, error: `FFmpeg pipe failed (code ${code}): ${stderrLog.slice(-400)}` });
          }
        } finally {
          if (fs.existsSync(tempOutput)) await fs.promises.rm(tempOutput, { force: true }).catch(() => {});
          if (isSafePreRenderedTempWav(req.preRenderedAudioPath) && fs.existsSync(req.preRenderedAudioPath)) {
            await fs.promises.rm(req.preRenderedAudioPath, { force: true }).catch(() => {});
          }
          await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
        }
      });
    });

    session = {
      req,
      proc,
      tempDir,
      tempOutput,
      encoderName,
      expectedFrameBytes: w * h * 4,
      donePromise,
      framesWritten: 0,
    };
    pipeSessions.set(req.jobId, session);
    return { ok: true };
  } catch (err) {
    if (isSafePreRenderedTempWav(req.preRenderedAudioPath) && fs.existsSync(req.preRenderedAudioPath)) {
      await fs.promises.rm(req.preRenderedAudioPath, { force: true }).catch(() => {});
    }
    if (tempDir) await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg === 'EXPORT_CANCELLED' ? 'Export cancelled by user.' : msg };
  }
}

export async function writeFrameToPipe(jobId: string, rgba: Uint8Array): Promise<boolean> {
  const session = pipeSessions.get(jobId);
  if (!session || !session.proc.stdin || session.proc.stdin.destroyed) return false;
  if (rgba.byteLength !== session.expectedFrameBytes) return false;

  const stdin = session.proc.stdin;
  let canContinue = false;
  try {
    canContinue = stdin.write(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength));
  } catch {
    return false;
  }
  session.framesWritten += 1;
  if (!canContinue && !stdin.destroyed) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        stdin.removeListener('drain', done);
        stdin.removeListener('close', done);
        stdin.removeListener('error', done);
        resolve();
      };
      stdin.once('drain', done);
      stdin.once('close', done);
      stdin.once('error', done);
    });
  }
  return !stdin.destroyed;
}

export async function finishFramePipeExport(jobId: string): Promise<ExportResult> {
  const session = pipeSessions.get(jobId);
  if (!session) return { ok: false, error: 'No active export pipe session.' };
  const written = session.framesWritten;
  try {
    session.proc.stdin?.end();
  } catch {
    // ignore
  }
  const res = await session.donePromise;
  if (written <= 0 && res.ok) {
    return { ok: false, error: 'Export rendered 0 video frames.' };
  }
  return res;
}
