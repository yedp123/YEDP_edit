import * as fs from 'node:fs';
import * as path from 'node:path';
import { ArchiveProjectRequest, ArchiveProjectResult } from '../../src/contracts/archive-ipc-types';
import { ProjectState } from '../../src/contracts/project-types';
import { serializeProject } from '../../src/systems/core/serializer';
import { assertSafeWorkerPaths, sanitizeDialogBaseName } from '../main/ipcSecurityHelpers';
import { processWatchdog } from '../main/processWatchdog';
import { buildArchivePlan, buildArchivedProjectState } from './archivePlanBuilder';
import { ProgressSink, runTrackedCommand } from './jobManager';

function isSameOrInsideDir(candidatePath: string, parentDir: string): boolean {
  const c = path.resolve(candidatePath).toLowerCase();
  const p = path.resolve(parentDir).toLowerCase();
  return c === p || c.startsWith(p + path.sep.toLowerCase());
}

async function copyFileStreamCancellable(
  jobId: string,
  src: string,
  dst: string,
  onChunk: (bytes: number) => void
): Promise<void> {
  if (processWatchdog.isCancelled(jobId)) {
    throw new Error(`Archive job "${jobId}" cancelled.`);
  }
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  const partPath = `${dst}.${process.pid}.${Date.now()}.part`;
  await new Promise<void>((resolve, reject) => {
    const rs = fs.createReadStream(src, { highWaterMark: 1024 * 1024 });
    const ws = fs.createWriteStream(partPath);
    let settled = false;
    const abort = (err: Error): void => {
      if (settled) return;
      settled = true;
      rs.destroy();
      ws.destroy();
      reject(err);
    };
    rs.on('data', (chunk: Buffer | string) => {
      if (processWatchdog.isCancelled(jobId)) {
        abort(new Error(`Archive job "${jobId}" cancelled.`));
        return;
      }
      onChunk(typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length);
    });
    rs.on('error', abort);
    ws.on('error', abort);
    ws.on('finish', () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
    rs.pipe(ws);
  }).catch(async (err) => {
    await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
    throw err;
  });
  await fs.promises.rm(dst, { force: true }).catch(() => undefined);
  await fs.promises.rename(partPath, dst);
}

async function writeAtomicJson(targetPath: string, content: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const partPath = `${targetPath}.${process.pid}.${Date.now()}.part`;
  await fs.promises.writeFile(partPath, content, 'utf-8');
  await fs.promises.rm(targetPath, { force: true }).catch(() => undefined);
  await fs.promises.rename(partPath, targetPath);
}

export async function runProjectArchiveJob(opts: {
  readonly req: ArchiveProjectRequest;
  readonly activeCacheRoot: string | null;
  readonly onProgress: ProgressSink;
}): Promise<ArchiveProjectResult> {
  const { req, activeCacheRoot, onProgress } = opts;
  const project = req.project as ProjectState;
  const { options } = req;

  assertSafeWorkerPaths(options.destinationParentDir);
  if (req.projectFilePath) assertSafeWorkerPaths(req.projectFilePath);

  const safeArchiveName = sanitizeDialogBaseName(options.archiveName || project.projectName, 'Archive');
  const destParent = path.resolve(options.destinationParentDir);
  if (req.projectFilePath) {
    const projectDir = path.dirname(path.resolve(req.projectFilePath));
    if (isSameOrInsideDir(destParent, projectDir)) {
      throw new Error('Archive destination cannot be inside the current project folder.');
    }
  }

  processWatchdog.clearCancelled(req.jobId);
  onProgress({ jobId: req.jobId, kind: 'archive', stage: 'Analyzing project files...', percent: 2 });

  const plan = await buildArchivePlan({
    project,
    projectFilePath: req.projectFilePath,
    activeCacheRoot,
    includeUnusedAssets: options.includeUnusedAssets,
    includeCache: options.includeCache,
  });

  const isZip = options.format === 'zip';
  const stageRoot = isZip ? path.join(destParent, `.yedp-archive-stage-${Date.now()}`) : null;
  const archiveRoot = isZip
    ? path.join(stageRoot!, safeArchiveName)
    : path.join(destParent, safeArchiveName);
  const finalZipPath = path.join(destParent, `${safeArchiveName}.zip`);
  const zipPartPath = path.join(destParent, `.${safeArchiveName}.${process.pid}.${Date.now()}.part.zip`);

  let completedSuccessfully = false;
  try {
    await fs.promises.mkdir(archiveRoot, { recursive: true });

    const totalBytes = Math.max(1, plan.analysis.totalBytes);
    let copiedBytes = 0;
    const copyMaxPct = isZip ? 75 : 95;

    for (let i = 0; i < plan.items.length; i++) {
      const item = plan.items[i]!;
      const dst = path.join(archiveRoot, item.destRelativePath);
      await copyFileStreamCancellable(req.jobId, item.sourcePath, dst, (chunkBytes) => {
        copiedBytes += chunkBytes;
        const pct = Math.min(copyMaxPct, Math.max(3, Math.round((copiedBytes / totalBytes) * copyMaxPct)));
        onProgress({
          jobId: req.jobId,
          kind: 'archive',
          stage: `Copying (${i + 1}/${plan.items.length}): ${path.basename(item.sourcePath)}`,
          percent: pct,
        });
      });
    }

    if (processWatchdog.isCancelled(req.jobId)) {
      throw new Error(`Archive job "${req.jobId}" cancelled.`);
    }

    onProgress({ jobId: req.jobId, kind: 'archive', stage: 'Writing portable project file...', percent: copyMaxPct + 3 });
    const archivedProject = buildArchivedProjectState(
      project,
      plan,
      archiveRoot,
      options.includeUnusedAssets,
      options.includeCache
    );
    const projectJsonFileName = `${safeArchiveName}.yedp.json`;
    const projectJsonPath = path.join(archiveRoot, projectJsonFileName);
    await writeAtomicJson(projectJsonPath, serializeProject(archivedProject));

    const manifest = {
      schemaVersion: 1,
      archivedAtIso: new Date().toISOString(),
      sourceProjectName: project.projectName,
      sourceProjectFilePath: req.projectFilePath,
      format: options.format,
      includeUnusedAssets: options.includeUnusedAssets,
      includeCache: options.includeCache,
      counts: {
        mediaFiles: plan.analysis.mediaFiles,
        aiFiles: plan.analysis.aiFiles,
        cacheFiles: plan.analysis.cacheFiles,
        totalBytes: plan.analysis.totalBytes,
      },
      missingFiles: plan.analysis.missingFiles,
      files: plan.items.map((it) => ({
        destRelativePath: it.destRelativePath,
        bucket: it.bucket,
        bytes: it.bytes,
      })),
    };
    await writeAtomicJson(path.join(archiveRoot, 'ARCHIVE_MANIFEST.json'), JSON.stringify(manifest, null, 2));

    if (isZip) {
      onProgress({ jobId: req.jobId, kind: 'archive', stage: 'Compressing .zip archive...', percent: 85 });
      const tarCmd = process.platform === 'win32' ? 'tar.exe' : 'tar';
      await runTrackedCommand(
        req.jobId,
        tarCmd,
        ['--format=zip', '-c', '-f', zipPartPath, '-C', stageRoot!, safeArchiveName]
      );
      await fs.promises.rm(finalZipPath, { force: true }).catch(() => undefined);
      await fs.promises.rename(zipPartPath, finalZipPath);
    }

    onProgress({ jobId: req.jobId, kind: 'archive', stage: 'Archive complete', percent: 100 });
    completedSuccessfully = true;
    return {
      outputPath: isZip ? finalZipPath : archiveRoot,
      projectJsonPath: isZip ? finalZipPath : projectJsonPath,
      format: options.format,
      copiedFiles: plan.items.length,
      totalBytes: plan.analysis.totalBytes,
      missingFiles: plan.analysis.missingFiles,
    };
  } finally {
    if (stageRoot) {
      await fs.promises.rm(stageRoot, { recursive: true, force: true }).catch(() => undefined);
    }
    if (!completedSuccessfully) {
      if (isZip) {
        await fs.promises.rm(zipPartPath, { force: true }).catch(() => undefined);
      } else {
        await fs.promises.rm(archiveRoot, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }
}
