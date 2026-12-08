import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ExportCodec,
  ExportProgressEvent,
  ExportRequest,
  ExportResult,
  GpuEncoderStatus,
} from '../../src/contracts/ipc-types';
import { isSafePreRenderedTempWav } from '../main/ipcSecurityHelpers';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath } from './binaryLookup';
import { buildExportFilterPlan } from './exportFilterBuilder';
import { runTrackedCommand } from './jobManager';

export type ExportProgressSink = (ev: ExportProgressEvent) => void;

let cachedGpuStatus: GpuEncoderStatus | null = null;
let inflightGpuProbe: Promise<GpuEncoderStatus> | null = null;

export async function detectGpuAndNvenc(): Promise<GpuEncoderStatus> {
  if (cachedGpuStatus) return cachedGpuStatus;
  if (inflightGpuProbe) return inflightGpuProbe;

  inflightGpuProbe = (async (): Promise<GpuEncoderStatus> => {
    const smiId = `gpu-smi-probe-${Date.now()}`;
    const nvencId = `gpu-nvenc-probe-${Date.now()}`;
    let gpuName = 'Standard CPU / GPU';
    try {
      const { stdout } = await runTrackedCommand(smiId, 'nvidia-smi', [
        '--query-gpu=name',
        '--format=csv,noheader',
      ]);
      const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (firstLine) gpuName = firstLine;
    } catch {
      // nvidia-smi unavailable
    }

    let hasNvenc = false;
    try {
      await runTrackedCommand(nvencId, getFfmpegPath(), [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:d=0.1',
        '-c:v',
        'h264_nvenc',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'null',
        '-',
      ]);
      hasNvenc = true;
    } catch {
      hasNvenc = false;
    }

    cachedGpuStatus = { hasNvenc, gpuName };
    inflightGpuProbe = null;
    return cachedGpuStatus;
  })();

  return inflightGpuProbe;
}

export function selectEncoderArgs(
  codec: ExportCodec,
  crf: number,
  audioBitrateKbps: 192 | 320,
  hasNvenc: boolean,
  hasAudioOut: boolean
): { encoderName: string; args: string[] } {
  if (codec === 'wav') {
    return {
      encoderName: 'PCM 16-bit WAV',
      args: ['-vn', '-map', '[aout]', '-c:a', 'pcm_s16le'],
    };
  }

  const args: string[] = ['-map', '[vout]'];
  let encoderName = 'libx264';

  if (codec === 'prores') {
    encoderName = 'prores_ks (422 HQ)';
    args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le');
  } else if (codec === 'hevc') {
    if (hasNvenc) {
      encoderName = 'hevc_nvenc';
      args.push(
        '-c:v',
        'hevc_nvenc',
        '-preset',
        'p5',
        '-rc',
        'vbr',
        '-cq',
        String(crf),
        '-b:v',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-tag:v',
        'hvc1'
      );
    } else {
      encoderName = 'libx265';
      args.push('-c:v', 'libx265', '-preset', 'fast', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1');
    }
  } else if (hasNvenc) {
    encoderName = 'h264_nvenc';
    args.push(
      '-c:v',
      'h264_nvenc',
      '-preset',
      'p5',
      '-rc',
      'vbr',
      '-cq',
      String(crf),
      '-b:v',
      '0',
      '-pix_fmt',
      'yuv420p'
    );
  } else {
    encoderName = 'libx264';
    args.push('-c:v', 'libx264', '-preset', 'fast', '-crf', String(crf), '-pix_fmt', 'yuv420p');
  }

  if (hasAudioOut) {
    args.push('-map', '[aout]');
    if (codec === 'prores') {
      args.push('-c:a', 'pcm_s16le');
    } else {
      args.push('-c:a', 'aac', '-b:a', `${audioBitrateKbps}k`);
    }
  } else {
    args.push('-an');
  }

  if (codec === 'h264' || codec === 'hevc') {
    args.push('-movflags', '+faststart');
  }

  return { encoderName, args };
}

export async function runTimelineExport(
  req: ExportRequest,
  onProgress?: ExportProgressSink
): Promise<ExportResult> {
  let tempDir: string | null = null;
  const ext = path.extname(req.outputPath) || (req.codec === 'wav' ? '.wav' : '.mp4');
  const tempOutput = `${req.outputPath}.part${ext}`;
  const safePreAudio =
    isSafePreRenderedTempWav(req.preRenderedAudioPath) && fs.existsSync(req.preRenderedAudioPath)
      ? req.preRenderedAudioPath
      : undefined;

  try {
    processWatchdog.clearCancelled(req.jobId);
    if (req.codec === 'wav' && safePreAudio) {
      await fs.promises.mkdir(path.dirname(req.outputPath), { recursive: true });
      await fs.promises.copyFile(safePreAudio, req.outputPath);
      onProgress?.({
        jobId: req.jobId,
        stage: 'Export complete',
        percent: 100,
        currentFrame: 1,
        totalFrames: 1,
        etaSeconds: 0,
      });
      return { ok: true, outputPath: req.outputPath, encoderUsed: 'WebAudio Offline Mixdown (48kHz WAV)' };
    }

    const plan = buildExportFilterPlan({ ...req, preRenderedAudioPath: safePreAudio });
    const { hasNvenc } = await detectGpuAndNvenc();
    const { encoderName, args: encoderArgs } = selectEncoderArgs(
      req.codec,
      req.crf,
      req.audioBitrateKbps,
      hasNvenc,
      plan.hasAudioOut
    );

    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-export-'));
    const scriptPath = path.join(tempDir, 'filtergraph.txt');
    await fs.promises.writeFile(scriptPath, plan.filterScript, 'utf-8');
    await fs.promises.mkdir(path.dirname(req.outputPath), { recursive: true });

    const hasPreAudio = Boolean(safePreAudio);
    const cliArgs: string[] = ['-y', '-hide_banner', '-progress', 'pipe:1', '-nostats'];
    for (const inputPath of plan.inputPaths) {
      cliArgs.push('-i', inputPath);
    }
    if (safePreAudio) {
      cliArgs.push('-i', safePreAudio);
    }
    const audioIdx = plan.inputPaths.length;
    const mappedArgs = hasPreAudio
      ? encoderArgs.map((a) => (a === '[aout]' ? `${audioIdx}:a` : a))
      : encoderArgs;
    cliArgs.push('-filter_complex_script', scriptPath, ...mappedArgs, tempOutput);

    processWatchdog.clearCancelled(req.jobId);
    onProgress?.({
      jobId: req.jobId,
      stage: `Rendering (${encoderName})...`,
      percent: 1,
      currentFrame: 0,
      totalFrames: plan.totalFrames,
      etaSeconds: null,
    });

    const startMs = Date.now();

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(getFfmpegPath(), cliArgs, { windowsHide: true });
      processWatchdog.register(req.jobId, proc);

      let stderrLog = '';
      let latestFrame = 0;

      proc.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString();
        const frameMatch = text.match(/frame=\s*(\d+)/);
        if (frameMatch) latestFrame = Number(frameMatch[1]);

        const timeMatch = text.match(/out_time_us=(\d+)/);
        if (timeMatch && plan.totalDurationSec > 0) {
          const sec = Number(timeMatch[1]) / 1_000_000;
          const ratio = Math.min(0.995, Math.max(0.005, sec / plan.totalDurationSec));
          const pct = Math.min(99, Math.max(1, Math.round(ratio * 100)));
          const elapsedSec = (Date.now() - startMs) / 1000;
          const etaSeconds =
            elapsedSec > 0.6 && ratio > 0.02
              ? Math.max(0, Math.round((elapsedSec / ratio) * (1 - ratio)))
              : null;

          onProgress?.({
            jobId: req.jobId,
            stage: `Encoding via ${encoderName}`,
            percent: pct,
            currentFrame: Math.min(plan.totalFrames, latestFrame),
            totalFrames: plan.totalFrames,
            etaSeconds,
          });
        }
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrLog += chunk.toString();
        if (stderrLog.length > 8000) stderrLog = stderrLog.slice(-8000);
      });

      proc.on('error', reject);
      proc.on('close', (code) => {
        if (processWatchdog.isCancelled(req.jobId)) {
          processWatchdog.clearCancelled(req.jobId);
          reject(new Error('EXPORT_CANCELLED'));
        } else if (code === 0) {
          resolve();
        } else {
          reject(new Error(`FFmpeg export failed (code ${code}): ${stderrLog.trim().slice(-500)}`));
        }
      });
    });

    if (fs.existsSync(req.outputPath)) {
      await fs.promises.rm(req.outputPath, { force: true });
    }
    await fs.promises.rename(tempOutput, req.outputPath);

    onProgress?.({
      jobId: req.jobId,
      stage: 'Export complete',
      percent: 100,
      currentFrame: plan.totalFrames,
      totalFrames: plan.totalFrames,
      etaSeconds: 0,
    });

    return { ok: true, outputPath: req.outputPath, encoderUsed: encoderName };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'EXPORT_CANCELLED') {
      return { ok: false, cancelled: true, error: 'Export cancelled by user.' };
    }
    return { ok: false, error: msg };
  } finally {
    try {
      if (fs.existsSync(tempOutput)) {
        await fs.promises.rm(tempOutput, { force: true });
      }
    } catch {
      // ignore
    }
    if (safePreAudio && fs.existsSync(safePreAudio)) {
      await fs.promises.rm(safePreAudio, { force: true }).catch(() => {});
    }
    if (tempDir) {
      try {
        await fs.promises.rm(tempDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }
}
