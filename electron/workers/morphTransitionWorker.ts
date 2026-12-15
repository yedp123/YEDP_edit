import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  MorphCutGenerateRequest,
  MorphCutGenerateResult,
  clampMorphCutFrames,
} from '../../src/contracts';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { getFfmpegPath } from './binaryLookup';
import { ProgressSink } from './jobManager';

function runFfmpegJob(
  jobId: string,
  args: readonly string[],
  label: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (processWatchdog.isCancelled(jobId)) {
      reject(new Error(`Job "${jobId}" cancelled.`));
      return;
    }
    const proc: ChildProcess = spawn(getFfmpegPath(), [...args], { windowsHide: true });
    processWatchdog.register(jobId, proc);

    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.once('error', (err) => {
      reject(err);
    });
    proc.once('close', (code) => {
      if (processWatchdog.isCancelled(jobId)) {
        reject(new Error(`Job "${jobId}" cancelled.`));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${label} failed (code ${code}): ${stderr.trim()}`));
      }
    });
  });
}

function computeEvenSize(w: number, h: number): { readonly width: number; readonly height: number } {
  const aspect = Math.max(1, w) / Math.max(1, h);
  const targetW = aspect >= 1 ? Math.min(1280, Math.max(64, w)) : Math.round(Math.min(720, Math.max(64, h)) * aspect);
  const targetH = Math.round(targetW / aspect);
  return {
    width: Math.max(2, targetW & ~1),
    height: Math.max(2, targetH & ~1),
  };
}

export function resolveMorphOutputPath(
  cacheRoot: string,
  cacheKey: string,
  projectFilePath?: string | null
): string {
  const safeKey = cacheKey.replace(/[^a-f0-9]/gi, '').toLowerCase() || '00000000';
  const dir =
    projectFilePath !== undefined
      ? resolveProjectAiMediaDir(projectFilePath, 'Transitions')
      : path.join(cacheRoot, 'transitions');
  return path.join(dir, `morph_${safeKey}.mp4`);
}

export async function generateMorphCutTransition(
  req: MorphCutGenerateRequest,
  onProgress: ProgressSink
): Promise<MorphCutGenerateResult> {
  const outputPath = resolveMorphOutputPath(req.cacheRoot, req.cacheKey, req.projectFilePath ?? null);
  processWatchdog.clearCancelled(req.jobId);
  try {
    const existing = await fs.promises.stat(outputPath);
    if (existing.isFile() && existing.size > 0) {
      onProgress({
        jobId: req.jobId,
        kind: 'morph-cut',
        stage: 'Loaded cached Morph Cut',
        percent: 100,
      });
      return {
        transitionId: req.transitionId,
        cacheKey: req.cacheKey,
        outputPath,
        cached: true,
      };
    }
  } catch {
    // not cached yet
  }

  const frames = clampMorphCutFrames(req.frameCount);
  const { width, height } = computeEvenSize(req.width, req.height);
  const fpsRate = Math.max(1, req.fps.num / Math.max(1, req.fps.den));
  const outDir = path.dirname(outputPath);
  const partPath = `${outputPath}.part.mp4`;
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-morph-'));

  try {
    await fs.promises.mkdir(outDir, { recursive: true });
    onProgress({
      jobId: req.jobId,
      kind: 'morph-cut',
      stage: 'Extracting seam frames...',
      percent: 15,
    });

    const scaleVf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`;
    const frameAPath = path.join(tmpDir, 'img_1.png');
    const frameBPath = path.join(tmpDir, 'img_2.png');

    await runFfmpegJob(
      req.jobId,
      [
        '-y',
        '-ss',
        Math.max(0, req.outgoingEndSecA).toFixed(4),
        '-i',
        req.inputPathA,
        '-frames:v',
        '1',
        '-vf',
        scaleVf,
        frameAPath,
      ],
      'Extract Morph Cut Frame A'
    );

    await runFfmpegJob(
      req.jobId,
      [
        '-y',
        '-ss',
        Math.max(0, req.incomingStartSecB).toFixed(4),
        '-i',
        req.inputPathB,
        '-frames:v',
        '1',
        '-vf',
        scaleVf,
        frameBPath,
      ],
      'Extract Morph Cut Frame B'
    );

    onProgress({
      jobId: req.jobId,
      kind: 'morph-cut',
      stage: `Synthesizing ${frames} optical-flow frames...`,
      percent: 55,
    });

    // 2 input frames at 1 fps -> interpolate to `frames` fps -> exact `frames` output frames at sequence fps
    const vf = `minterpolate=fps=${frames}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,setpts=N/(${fpsRate.toFixed(6)}*TB)`;
    await runFfmpegJob(
      req.jobId,
      [
        '-y',
        '-framerate',
        '1',
        '-i',
        path.join(tmpDir, 'img_%d.png'),
        '-vf',
        vf,
        '-r',
        fpsRate.toFixed(6),
        '-frames:v',
        String(frames),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '16',
        '-g',
        '1',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        partPath,
      ],
      'Morph Cut Optical-Flow Encode'
    );

    await fs.promises.rename(partPath, outputPath);

    onProgress({
      jobId: req.jobId,
      kind: 'morph-cut',
      stage: 'Morph Cut ready',
      percent: 100,
    });

    return {
      transitionId: req.transitionId,
      cacheKey: req.cacheKey,
      outputPath,
      cached: false,
    };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(partPath, { force: true }).catch(() => {});
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
