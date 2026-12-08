import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { processWatchdog } from '../main/processWatchdog';

const MAX_REDIRECTS = 6;
const SOCKET_TIMEOUT_MS = 30_000;

export function downloadFileWithRedirects(
  jobId: string,
  url: string,
  destPartPath: string,
  onPct?: (pct: number, detail: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const request = (currentUrl: string, redirectDepth: number): void => {
      if (processWatchdog.isCancelled(jobId)) {
        finishErr(new Error(`Job "${jobId}" cancelled.`));
        return;
      }
      if (redirectDepth > MAX_REDIRECTS) {
        finishErr(new Error('Too many HTTP redirects while downloading model.'));
        return;
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(currentUrl);
      } catch {
        finishErr(new Error(`Invalid download URL: ${currentUrl}`));
        return;
      }
      if (parsedUrl.protocol !== 'https:') {
        finishErr(new Error(`Refusing insecure non-HTTPS redirect: ${parsedUrl.protocol}`));
        return;
      }

      let activeRes: import('http').IncomingMessage | null = null;
      let activeFileStream: fs.WriteStream | null = null;
      let cancelTimer: ReturnType<typeof setInterval> | null = null;

      const failAndCloseStream = (err: Error): void => {
        if (cancelTimer) {
          clearInterval(cancelTimer);
          cancelTimer = null;
        }
        activeRes?.destroy();
        if (!req.destroyed) req.destroy();
        const stream = activeFileStream;
        if (stream && !stream.closed && !stream.destroyed) {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            finishErr(err);
          };
          stream.once('close', finish);
          stream.destroy();
          setTimeout(finish, 500);
          return;
        }
        finishErr(err);
      };

      const req = https.get(parsedUrl, (res) => {
        activeRes = res;
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          if (cancelTimer) {
            clearInterval(cancelTimer);
            cancelTimer = null;
          }
          res.resume();
          try {
            const nextUrl = new URL(res.headers.location, parsedUrl).toString();
            request(nextUrl, redirectDepth + 1);
          } catch (err) {
            finishErr(err instanceof Error ? err : new Error(String(err)));
          }
          return;
        }
        if (res.statusCode !== 200) {
          if (cancelTimer) {
            clearInterval(cancelTimer);
            cancelTimer = null;
          }
          res.resume();
          finishErr(new Error(`Model download failed with HTTP ${res.statusCode ?? 'unknown'}`));
          return;
        }

        const totalBytes = Number(res.headers['content-length'] || 0);
        let downloaded = 0;
        const fileStream = fs.createWriteStream(destPartPath);
        activeFileStream = fileStream;

        res.on('data', (chunk: Buffer) => {
          if (processWatchdog.isCancelled(jobId)) {
            failAndCloseStream(new Error(`Job "${jobId}" cancelled.`));
            return;
          }
          downloaded += chunk.length;
          if (onPct && totalBytes > 0) {
            const pct = Math.min(97, Math.max(2, Math.round((downloaded / totalBytes) * 95)));
            const mb = (downloaded / (1024 * 1024)).toFixed(1);
            const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
            onPct(pct, `${mb} MB / ${totalMb} MB`);
          }
        });

        res.pipe(fileStream);
        fileStream.on('finish', () => {
          fileStream.close(() => {
            if (cancelTimer) {
              clearInterval(cancelTimer);
              cancelTimer = null;
            }
            if (settled) return;
            if (!res.complete || (totalBytes > 0 && downloaded !== totalBytes)) {
              finishErr(
                new Error(
                  `Truncated download (${downloaded} of ${totalBytes || 'unknown'} bytes).`
                )
              );
              return;
            }
            settled = true;
            resolve();
          });
        });
        fileStream.on('error', (err) => failAndCloseStream(err));
        res.on('error', (err) => failAndCloseStream(err));
      });

      cancelTimer = setInterval(() => {
        if (processWatchdog.isCancelled(jobId)) {
          failAndCloseStream(new Error(`Job "${jobId}" cancelled.`));
        }
      }, 250);

      req.setTimeout(SOCKET_TIMEOUT_MS, () => {
        failAndCloseStream(new Error('Download timed out after 30s of inactivity.'));
      });
      req.on('error', (err) => failAndCloseStream(err));
    };

    request(url, 0);
  });
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

export async function atomicDownloadModel(
  jobId: string,
  url: string,
  targetPath: string,
  minBytes: number,
  onPct?: (pct: number, detail: string) => void,
  expectedSha256?: string
): Promise<string> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
  const partPath = `${targetPath}.${process.pid}.${Date.now()}.part`;
  try {
    await downloadFileWithRedirects(jobId, url, partPath, onPct);
    const stat = await fs.promises.stat(partPath);
    if (stat.size < minBytes) {
      throw new Error(`Downloaded model is incomplete (${stat.size} bytes).`);
    }
    if (expectedSha256) {
      const actual = await computeFileSha256(partPath);
      if (actual !== expectedSha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${actual}`);
      }
    }
    await fs.promises.rm(targetPath, { force: true }).catch(() => undefined);
    await fs.promises.rename(partPath, targetPath);
    return targetPath;
  } finally {
    await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
  }
}
