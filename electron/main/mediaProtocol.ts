import { protocol } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';

const MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
};

const CHUNK_BYTES = 256 * 1024;

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

export function registerMediaSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

function createZeroLeakRangeStream(
  filePath: string,
  start: number,
  end: number,
  signal: AbortSignal
): ReadableStream<Uint8Array> {
  let handle: fs.promises.FileHandle | null = null;
  let inFlightRead: Promise<unknown> | null = null;
  let position = start;
  let closed = false;

  const closeHandle = async (): Promise<void> => {
    closed = true;
    signal.removeEventListener('abort', onAbort);
    const pendingRead = inFlightRead;
    if (pendingRead) {
      try {
        await pendingRead;
      } catch {
        // ignore read error during abort
      }
    }
    const h = handle;
    handle = null;
    if (h) {
      try {
        await h.close();
      } catch {
        // ignore if already closed
      }
    }
  };

  const onAbort = (): void => {
    void closeHandle();
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      if (signal.aborted) {
        closed = true;
        controller.close();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const opened = await fs.promises.open(filePath, 'r');
        if (closed || signal.aborted) {
          try {
            await opened.close();
          } catch {
            // ignore
          }
          controller.close();
          return;
        }
        handle = opened;
      } catch (err) {
        await closeHandle();
        if (!signal.aborted) controller.error(err);
      }
    },
    async pull(controller) {
      if (closed || !handle || signal.aborted) {
        await closeHandle();
        try {
          controller.close();
        } catch {
          // ignore
        }
        return;
      }
      const remaining = end - position + 1;
      if (remaining <= 0) {
        await closeHandle();
        controller.close();
        return;
      }
      const toRead = Math.min(CHUNK_BYTES, remaining);
      const buf = Buffer.allocUnsafe(toRead);
      try {
        const readOp = handle.read(buf, 0, toRead, position);
        inFlightRead = readOp;
        const { bytesRead } = await readOp;
        inFlightRead = null;
        if (bytesRead <= 0 || closed || signal.aborted) {
          await closeHandle();
          try {
            controller.close();
          } catch {
            // ignore
          }
          return;
        }
        position += bytesRead;
        controller.enqueue(buf.subarray(0, bytesRead));
        if (position > end) {
          await closeHandle();
          controller.close();
        }
      } catch (err) {
        inFlightRead = null;
        await closeHandle();
        if (!signal.aborted) controller.error(err);
      }
    },
    async cancel() {
      await closeHandle();
    },
  });
}

export function parseByteRangeHeader(
  rangeHeader: string,
  fileSize: number
): { start: number; end: number } | null {
  if (fileSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  if (!rawStart && rawEnd) {
    // Suffix byte-range: last N bytes (RFC 9110 §14.1.2)
    const suffixLen = parseInt(rawEnd, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    const start = Math.max(0, fileSize - suffixLen);
    return { start, end: fileSize - 1 };
  }

  const start = parseInt(rawStart ?? '', 10);
  const end = rawEnd ? Math.min(fileSize - 1, parseInt(rawEnd, 10)) : fileSize - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || start > end) {
    return null;
  }
  return { start, end };
}

const CACHE_JSON_BASENAME_RE =
  /^(?:(?:thumbs|poster)_[a-f0-9]{8,}\.json|(?:peaks_)?[a-f0-9]{8,}\.peaks\.json)$/i;

export function isAllowedMediaProtocolPath(decodedPath: string): boolean {
  if (!decodedPath || decodedPath.includes('\0')) return false;
  const normalizedSlashes = decodedPath.replace(/\\/g, '/');
  if (normalizedSlashes.startsWith('//')) return false;
  const ext = path.extname(decodedPath).toLowerCase();
  if (!(ext in MIME_MAP)) return false;
  if (ext === '.json' && !CACHE_JSON_BASENAME_RE.test(path.basename(decodedPath))) {
    return false;
  }
  return true;
}

export function registerMediaProtocol(): void {
  protocol.handle('media', async (request) => {
    try {
      const urlObj = new URL(request.url);
      if (urlObj.hostname !== 'local') {
        return new Response('Forbidden host', { status: 403 });
      }
      const rawEncoded = urlObj.pathname.startsWith('/') ? urlObj.pathname.slice(1) : urlObj.pathname;
      const decodedPath = decodeURIComponent(rawEncoded);
      if (!isAllowedMediaProtocolPath(decodedPath)) {
        return new Response('Forbidden media path or extension', { status: 403 });
      }
      const stat = await fs.promises.stat(decodedPath);
      if (!stat.isFile()) {
        return new Response('Not a regular file', { status: 404 });
      }
      const fileSize = stat.size;
      const mimeType = getMimeType(decodedPath);
      const rangeHeader = request.headers.get('range');

      if (rangeHeader) {
        const parsed = parseByteRangeHeader(rangeHeader, fileSize);
        if (!parsed) {
          return new Response(null, {
            status: 416,
            headers: {
              'Content-Range': `bytes */${fileSize}`,
              'Cache-Control': 'no-store',
            },
          });
        }
        const { start, end } = parsed;
        const chunkSize = end - start + 1;
        const stream = createZeroLeakRangeStream(decodedPath, start, end, request.signal);
        return new Response(stream, {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': mimeType,
            'Cache-Control': 'no-store',
          },
        });
      }

      if (fileSize === 0) {
        return new Response(new Uint8Array(0), {
          status: 200,
          headers: { 'Content-Length': '0', 'Content-Type': mimeType },
        });
      }

      const stream = createZeroLeakRangeStream(decodedPath, 0, fileSize - 1, request.signal);
      return new Response(stream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
          'Content-Type': mimeType,
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response('Media file not found', { status: 404 });
    }
  });
}
