import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { UpscaleClipRequest, UpscaleClipResult } from '../../src/contracts/ipc-types';
import { UpscaleMode } from '../../src/contracts/project-types';
import { TICKS_PER_SECOND, ticksToSeconds } from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { detectGpuAndNvenc } from './exportWorker';
import { ProgressSink, runTrackedCommand, runTrackedFfmpegJob } from './jobManager';
import { probeMediaFile } from './probeWorker';
import { checkUpscalerStatus, downloadAndInstallUpscaler } from './upscaleInstaller';

export { checkUpscalerStatus, downloadAndInstallUpscaler };

const BATCH_SIZE = 40;

export interface UpscaleModelConfig {
  readonly modelName: string;
  readonly modelScale: '2' | '4';
  readonly outputScale: 2 | 4;
  readonly suffix: string;
}

export function resolveUpscaleModelConfig(mode: UpscaleMode): UpscaleModelConfig {
  if (mode === '2x-hq') {
    return {
      modelName: 'realesrgan-x4plus',
      modelScale: '4',
      outputScale: 2,
      suffix: '2x_hq',
    };
  }
  if (mode === '4x-hq') {
    return {
      modelName: 'realesr-animevideov3',
      modelScale: '4',
      outputScale: 4,
      suffix: '4x',
    };
  }
  return {
    modelName: 'realesr-animevideov3',
    modelScale: '2',
    outputScale: 2,
    suffix: '2x',
  };
}

export function resolveUpscaleOutputPath(
  clipName: string,
  mode: UpscaleMode,
  projectFilePath: string | null,
  _cacheRoot: string,
  trimHash?: string
): string {
  const exportDir = resolveProjectAiMediaDir(projectFilePath, 'Upscaled');
  const rawBase = path.basename(clipName, path.extname(clipName));
  const safeBase = rawBase.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'clip';
  const { suffix } = resolveUpscaleModelConfig(mode);
  const hashPart = trimHash ? `_${trimHash}` : '';
  return path.join(exportDir, `${safeBase}_${suffix}${hashPart}.mp4`);
}

export async function upscaleClipVideo(
  req: UpscaleClipRequest,
  onProgress: ProgressSink
): Promise<UpscaleClipResult> {
  const status = await checkUpscalerStatus();
  if (!status.installed) {
    throw new Error('AI Upscaler is not installed yet. Click "Download Free AI Upscaler" first.');
  }

  processWatchdog.clearCancelled(req.jobId);
  const meta = await probeMediaFile(req.inputPath, req.jobId);
  const hasTrimBounds =
    req.sourceInTicks !== undefined &&
    req.sourceOutTicks !== undefined &&
    req.sourceOutTicks > req.sourceInTicks;
  const handleTicks = TICKS_PER_SECOND;
  const extractStartTicks = hasTrimBounds
    ? Math.max(0, req.sourceInTicks! - handleTicks)
    : 0;
  const extractEndTicks = hasTrimBounds
    ? Math.min(meta.durationTicks, req.sourceOutTicks! + handleTicks)
    : meta.durationTicks;
  const extractDurTicks = Math.max(Math.round(TICKS_PER_SECOND * 0.04), extractEndTicks - extractStartTicks);
  const leadingHandleTicks = hasTrimBounds ? Math.max(0, req.sourceInTicks! - extractStartTicks) : 0;
  const extractStartSec = ticksToSeconds(extractStartTicks).toFixed(6);
  const totalDurationSec = Math.max(0.04, ticksToSeconds(extractDurTicks));
  const fpsRate = meta.fps ? `${meta.fps.num}/${meta.fps.den}` : '24';

  const trimHash = crypto
    .createHash('sha1')
    .update(
      `${path.resolve(req.inputPath).toLowerCase()}|${req.sourceInTicks ?? 0}|${req.sourceOutTicks ?? 0}|${req.mode}`
    )
    .digest('hex')
    .slice(0, 8);
  const outputPath = resolveUpscaleOutputPath(
    req.clipName,
    req.mode,
    req.projectFilePath,
    req.cacheRoot,
    trimHash
  );
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const partOutput = `${outputPath}.part.mp4`;

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-upscale-'));
  const inFramesDir = path.join(workDir, 'in_frames');
  const outFramesDir = path.join(workDir, 'out_frames');
  await fs.promises.mkdir(inFramesDir, { recursive: true });
  await fs.promises.mkdir(outFramesDir, { recursive: true });

  try {
    onProgress({
      jobId: req.jobId,
      kind: 'upscale',
      stage: 'Extracting frames for AI upscale...',
      percent: 2,
    });

    const extractArgs = hasTrimBounds
      ? [
          '-ss', extractStartSec,
          '-i', req.inputPath,
          '-t', totalDurationSec.toFixed(6),
          '-vf', `fps=${fpsRate}`,
          '-qscale:v', '2',
          path.join(inFramesDir, 'frame_%06d.jpg'),
        ]
      : ['-i', req.inputPath, '-qscale:v', '2', path.join(inFramesDir, 'frame_%06d.jpg')];

    await runTrackedFfmpegJob({
      jobId: req.jobId,
      kind: 'upscale',
      stage: 'Extracting frames...',
      args: extractArgs,
      totalDurationSec,
      onProgress: (ev) =>
        onProgress({ ...ev, percent: Math.max(2, Math.round(ev.percent * 0.12)) }),
    });

    const frameFiles = (await fs.promises.readdir(inFramesDir))
      .filter((f) => f.endsWith('.jpg'))
      .sort();
    const totalFrames = Math.max(1, frameFiles.length);
    const cfg = resolveUpscaleModelConfig(req.mode);
    let processed = 0;

    for (let i = 0; i < frameFiles.length; i += BATCH_SIZE) {
      if (processWatchdog.isCancelled(req.jobId)) {
        throw new Error(`Job "${req.jobId}" cancelled.`);
      }

      const batchIn = path.join(workDir, 'batch_in');
      const batchOut = path.join(workDir, 'batch_out');
      await fs.promises.rm(batchIn, { recursive: true, force: true });
      await fs.promises.rm(batchOut, { recursive: true, force: true });
      await fs.promises.mkdir(batchIn, { recursive: true });
      await fs.promises.mkdir(batchOut, { recursive: true });

      const slice = frameFiles.slice(i, i + BATCH_SIZE);
      for (const f of slice) {
        await fs.promises.rename(path.join(inFramesDir, f), path.join(batchIn, f));
      }

      await runTrackedCommand(
        req.jobId,
        status.exePath,
        [
          '-i', batchIn,
          '-o', batchOut,
          '-n', cfg.modelName,
          '-s', cfg.modelScale,
          '-f', 'jpg',
          '-j', '2:2:2',
        ],
        { cwd: path.dirname(status.exePath) }
      );

      const outSlice = await fs.promises.readdir(batchOut);
      for (const f of outSlice) {
        await fs.promises.rename(path.join(batchOut, f), path.join(outFramesDir, f));
      }
      await fs.promises.rm(batchIn, { recursive: true, force: true });

      processed += slice.length;
      const pct = 12 + Math.round((processed / totalFrames) * 73);
      onProgress({
        jobId: req.jobId,
        kind: 'upscale',
        stage: `AI Upscaling (${req.mode.toUpperCase()})...`,
        percent: pct,
        detail: `Frame ${processed} / ${totalFrames}`,
      });
    }

    const gpu = await detectGpuAndNvenc();
    const crf = req.crf ?? 16;
    const evenW = Math.floor((meta.width * cfg.outputScale) / 2) * 2;
    const evenH = Math.floor((meta.height * cfg.outputScale) / 2) * 2;

    const encArgs = gpu.hasNvenc
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-pix_fmt', 'yuv420p']
      : ['-c:v', 'libx264', '-preset', 'fast', '-crf', String(crf), '-pix_fmt', 'yuv420p'];

    const muxArgs: string[] = [
      '-framerate', fpsRate,
      '-i', path.join(outFramesDir, 'frame_%06d.jpg'),
    ];
    if (meta.hasAudio) {
      if (hasTrimBounds) {
        muxArgs.push(
          '-ss', extractStartSec,
          '-i', req.inputPath,
          '-t', totalDurationSec.toFixed(6),
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-shortest'
        );
      } else {
        muxArgs.push('-i', req.inputPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'copy');
      }
    }
    muxArgs.push(
      '-vf', `scale=${evenW}:${evenH}:flags=lanczos`,
      ...encArgs,
      '-movflags', '+faststart',
      partOutput
    );

    onProgress({
      jobId: req.jobId,
      kind: 'upscale',
      stage: 'Encoding upscaled MP4...',
      percent: 87,
      detail: `${evenW}×${evenH}`,
    });

    await runTrackedFfmpegJob({
      jobId: req.jobId,
      kind: 'upscale',
      stage: 'Encoding upscaled MP4...',
      args: muxArgs,
      totalDurationSec,
      onProgress: (ev) =>
        onProgress({ ...ev, percent: Math.min(99, 86 + Math.round(ev.percent * 0.14)) }),
    });

    await fs.promises.rm(outputPath, { force: true }).catch(() => undefined);
    await fs.promises.rename(partOutput, outputPath);

    const probe = await probeMediaFile(outputPath);
    onProgress({
      jobId: req.jobId,
      kind: 'upscale',
      stage: 'Upscale complete',
      percent: 100,
      detail: `${probe.width}×${probe.height}`,
    });

    return {
      clipId: req.clipId,
      mode: req.mode,
      outputPath,
      probe,
      ...(hasTrimBounds ? { newSourceInTicks: leadingHandleTicks } : {}),
    };
  } catch (err) {
    await fs.promises.rm(partOutput, { force: true }).catch(() => undefined);
    throw err;
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
