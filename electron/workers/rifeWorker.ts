import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { RifeInterpolateRequest, RifeInterpolateResult } from '../../src/contracts/ipc-types';
import { TICKS_PER_SECOND, snapTicksToFrame, ticksToSeconds } from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { getRifeDir } from './binaryLookup';
import { detectGpuAndNvenc } from './exportWorker';
import { ProgressSink, runTrackedCommand, runTrackedFfmpegJob } from './jobManager';
import { probeMediaFile } from './probeWorker';
import { checkRifeStatus, downloadAndInstallRife, resolveRifeModelDirName } from './rifeInstaller';

export { checkRifeStatus, downloadAndInstallRife };

export function resolveRifeOutputPath(req: RifeInterpolateRequest): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${req.inputPath}|${req.sourceInTicks}|${req.sourceOutTicks}|${req.mode}`)
    .digest('hex')
    .slice(0, 12);
  const dir = resolveProjectAiMediaDir(req.projectFilePath, 'Interpolated');
  return path.join(dir, `rife_${hash}_${req.mode}.mp4`);
}

async function copyInterpolatedTailFrames(
  inFramesDir: string,
  tailOutDir: string,
  finalOutDir: string,
  bodyCount: number
): Promise<void> {
  const inFiles = (await fs.promises.readdir(inFramesDir)).filter((f) => f.endsWith('.jpg')).sort();
  let outIdx = 1;
  for (let i = 0; i < bodyCount && i < inFiles.length; i++) {
    const src = path.join(inFramesDir, inFiles[i]!);
    const dst = path.join(finalOutDir, `${String(outIdx++).padStart(8, '0')}.jpg`);
    await fs.promises.rename(src, dst);
  }
  const tailFiles = (await fs.promises.readdir(tailOutDir)).filter((f) => f.endsWith('.jpg')).sort();
  for (const f of tailFiles) {
    const src = path.join(tailOutDir, f);
    const dst = path.join(finalOutDir, `${String(outIdx++).padStart(8, '0')}.jpg`);
    await fs.promises.rename(src, dst);
  }
}

export async function interpolateClipRife(
  req: RifeInterpolateRequest,
  onProgress: ProgressSink
): Promise<RifeInterpolateResult> {
  const status = await checkRifeStatus();
  if (!status.installed) {
    throw new Error('RIFE Optical-Flow is not installed yet. Click "Install RIFE" first.');
  }

  processWatchdog.clearCancelled(req.jobId);
  const meta = await probeMediaFile(req.inputPath, req.jobId);
  const fpsRate = `${req.fps.num}/${req.fps.den}`;
  const isTailMode = req.mode === 'rife-tail-1s' || req.mode === 'rife-tail-2s';
  const slowFactor = req.mode === 'rife-4x' ? 4 : 2;
  const handleTicks = isTailMode ? 0 : TICKS_PER_SECOND;

  const extractStartTicks = Math.max(0, req.sourceInTicks - handleTicks);
  const extractEndTicks = Math.min(meta.durationTicks, req.sourceOutTicks + handleTicks);
  const extractDurTicks = Math.max(TICKS_PER_SECOND / 10, extractEndTicks - extractStartTicks);
  const leadingHandleTicks = req.sourceInTicks - extractStartTicks;

  const outputPath = resolveRifeOutputPath(req);
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const partOutput = `${outputPath}.part.mp4`;

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-rife-'));
  const inFramesDir = path.join(workDir, 'in_frames');
  const outFramesDir = path.join(workDir, 'out_frames');
  await fs.promises.mkdir(inFramesDir, { recursive: true });
  await fs.promises.mkdir(outFramesDir, { recursive: true });

  try {
    onProgress({
      jobId: req.jobId,
      kind: 'rife',
      stage: 'Extracting source frames...',
      percent: 5,
    });

    await runTrackedFfmpegJob({
      jobId: req.jobId,
      kind: 'rife',
      stage: 'Extracting frames...',
      args: [
        '-ss',
        ticksToSeconds(extractStartTicks).toFixed(6),
        '-i',
        req.inputPath,
        '-t',
        ticksToSeconds(extractDurTicks).toFixed(6),
        '-vf',
        `fps=${fpsRate}`,
        '-qscale:v',
        '2',
        path.join(inFramesDir, '%08d.jpg'),
      ],
      totalDurationSec: Math.max(0.1, ticksToSeconds(extractDurTicks)),
      onProgress: (ev) =>
        onProgress({ ...ev, percent: Math.max(5, Math.min(25, Math.round(ev.percent * 0.25))) }),
    });

    if (processWatchdog.isCancelled(req.jobId)) {
      throw new Error(`Job "${req.jobId}" cancelled.`);
    }

    const inFiles = (await fs.promises.readdir(inFramesDir)).filter((f) => f.endsWith('.jpg')).sort();
    if (inFiles.length < 2) {
      throw new Error('Clip has too few frames for RIFE optical-flow interpolation.');
    }

    const rifeDir = getRifeDir();
    const rifeExe = path.join(rifeDir, 'rife-ncnn-vulkan.exe');
    const modelName = resolveRifeModelDirName(rifeDir);

    onProgress({
      jobId: req.jobId,
      kind: 'rife',
      stage: isTailMode ? 'Interpolating smooth tail frames (RIFE)...' : `Interpolating ${slowFactor}x frames (RIFE)...`,
      percent: 30,
    });

    let addedTimelineTicks = 0;
    if (isTailMode) {
      const fpsVal = req.fps.num / req.fps.den;
      const tailSourceSec = req.mode === 'rife-tail-2s' ? 1.0 : 0.5;
      const tailFrameCount = Math.max(2, Math.min(inFiles.length - 1, Math.round(tailSourceSec * fpsVal)));
      const bodyCount = Math.max(0, inFiles.length - tailFrameCount);
      const tailInDir = path.join(workDir, 'tail_in');
      const tailOutDir = path.join(workDir, 'tail_out');
      await fs.promises.mkdir(tailInDir, { recursive: true });
      await fs.promises.mkdir(tailOutDir, { recursive: true });

      for (let i = 0; i < tailFrameCount; i++) {
        const src = path.join(inFramesDir, inFiles[bodyCount + i]!);
        await fs.promises.rename(src, path.join(tailInDir, `${String(i + 1).padStart(8, '0')}.jpg`));
      }
      const targetTailFrames = tailFrameCount * 3;
      await runTrackedCommand(
        req.jobId,
        rifeExe,
        ['-i', tailInDir, '-o', tailOutDir, '-m', modelName, '-n', String(targetTailFrames), '-f', '%08d.jpg'],
        { cwd: rifeDir }
      );
      await copyInterpolatedTailFrames(inFramesDir, tailOutDir, outFramesDir, bodyCount);
      addedTimelineTicks = snapTicksToFrame(
        (req.mode === 'rife-tail-2s' ? 2 : 1) * TICKS_PER_SECOND,
        req.fps
      );
    } else {
      const targetFrames = inFiles.length * slowFactor;
      await runTrackedCommand(
        req.jobId,
        rifeExe,
        ['-i', inFramesDir, '-o', outFramesDir, '-m', modelName, '-n', String(targetFrames), '-f', '%08d.jpg'],
        { cwd: rifeDir }
      );
    }

    if (processWatchdog.isCancelled(req.jobId)) {
      throw new Error(`Job "${req.jobId}" cancelled.`);
    }

    onProgress({
      jobId: req.jobId,
      kind: 'rife',
      stage: 'Encoding interpolated clip...',
      percent: 78,
    });

    const gpu = await detectGpuAndNvenc();
    const videoArgs = gpu.hasNvenc
      ? ['-c:v', 'h264_nvenc', '-preset', 'p5', '-cq', '16', '-pix_fmt', 'yuv420p']
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p'];

    const outFiles = (await fs.promises.readdir(outFramesDir)).filter((f) => f.endsWith('.jpg'));
    const estDurationSec = Math.max(0.1, outFiles.length / (req.fps.num / req.fps.den));

    await runTrackedFfmpegJob({
      jobId: req.jobId,
      kind: 'rife',
      stage: 'Encoding interpolated clip...',
      args: [
        '-framerate',
        fpsRate,
        '-i',
        path.join(outFramesDir, '%08d.jpg'),
        ...videoArgs,
        '-movflags',
        '+faststart',
        partOutput,
      ],
      totalDurationSec: estDurationSec,
      onProgress: (ev) =>
        onProgress({ ...ev, percent: Math.max(78, Math.min(98, 78 + Math.round(ev.percent * 0.2))) }),
    });

    await fs.promises.rename(partOutput, outputPath);
    const outProbe = await probeMediaFile(outputPath, req.jobId);

    onProgress({
      jobId: req.jobId,
      kind: 'rife',
      stage: 'Optical-flow interpolation complete!',
      percent: 100,
    });

    return {
      clipId: req.clipId,
      mode: req.mode,
      outputPath,
      probe: outProbe,
      newSourceInTicks: isTailMode ? 0 : Math.round(leadingHandleTicks * slowFactor),
      addedTimelineTicks,
    };
  } catch (err) {
    await fs.promises.rm(partOutput, { force: true }).catch(() => undefined);
    throw err;
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
