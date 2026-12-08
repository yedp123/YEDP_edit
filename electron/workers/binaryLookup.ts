import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';

const DEV_SHOT_MATCHER_BIN = 'e:\\_AI_TOOLS\\Shot_Matcher\\bin';

function getBundledBinDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'bin');
  }
  return path.join(process.cwd(), 'bin');
}

export function getWritableBinDir(): string {
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'bin');
  }
  return path.join(process.cwd(), 'bin');
}

function resolveExecutable(exeName: string, staticPkg: 'ffmpeg-static' | 'ffprobe-static'): string {
  const bundled = path.join(getBundledBinDir(), exeName);
  if (fs.existsSync(bundled)) return bundled;

  if (!app.isPackaged) {
    const devFallback = path.join(DEV_SHOT_MATCHER_BIN, exeName);
    if (fs.existsSync(devFallback)) return devFallback;
  }

  try {
    if (staticPkg === 'ffmpeg-static') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const bin = require('ffmpeg-static') as string;
      if (bin && fs.existsSync(bin)) return bin;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('ffprobe-static') as { path?: string };
      if (mod?.path && fs.existsSync(mod.path)) return mod.path;
    }
  } catch {
    // fallback to PATH
  }

  return exeName.replace(/\.exe$/i, '');
}

export function getFfmpegPath(): string {
  return resolveExecutable('ffmpeg.exe', 'ffmpeg-static');
}

export function getFfprobePath(): string {
  return resolveExecutable('ffprobe.exe', 'ffprobe-static');
}

export function getUpscalerDir(): string {
  const writable = path.join(getWritableBinDir(), 'realesrgan');
  if (fs.existsSync(path.join(writable, 'realesrgan-ncnn-vulkan.exe'))) {
    return writable;
  }
  const bundled = path.join(getBundledBinDir(), 'realesrgan');
  if (fs.existsSync(path.join(bundled, 'realesrgan-ncnn-vulkan.exe'))) {
    return bundled;
  }
  if (!app.isPackaged) {
    const devFallback = path.join(DEV_SHOT_MATCHER_BIN, 'realesrgan');
    if (fs.existsSync(path.join(devFallback, 'realesrgan-ncnn-vulkan.exe'))) {
      return devFallback;
    }
  }
  return writable;
}

export function getRifeDir(): string {
  const writable = path.join(getWritableBinDir(), 'rife');
  if (fs.existsSync(path.join(writable, 'rife-ncnn-vulkan.exe'))) {
    return writable;
  }
  const bundled = path.join(getBundledBinDir(), 'rife');
  if (fs.existsSync(path.join(bundled, 'rife-ncnn-vulkan.exe'))) {
    return bundled;
  }
  return writable;
}

export function getModelsDir(): string {
  return path.join(getWritableBinDir(), 'models');
}

export function getModelSearchDirs(): string[] {
  const dirs = [path.join(getWritableBinDir(), 'models')];
  const bundledModels = path.join(getBundledBinDir(), 'models');
  if (!dirs.includes(bundledModels)) dirs.push(bundledModels);
  if (!app.isPackaged) {
    dirs.push(path.join(DEV_SHOT_MATCHER_BIN, 'models'));
  }
  return dirs;
}

function resolveModelFile(fileName: string): string {
  for (const dir of getModelSearchDirs()) {
    const candidate = path.join(dir, fileName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(getModelsDir(), fileName);
}

export function getAiMaskModelPath(): string {
  return resolveModelFile('rvm_mobilenetv3_fp32.onnx');
}

export function getStemModelPath(): string {
  return resolveModelFile('UVR-MDX-NET-Voc_FT.onnx');
}

export function getInpaintModelPath(): string {
  return resolveModelFile('lama_fp32.onnx');
}

export function pathToMediaUrl(filePath: string): string {
  if (filePath.startsWith('media://')) return filePath;
  const normalized = filePath.replace(/\\/g, '/');
  return `media://local/${encodeURIComponent(normalized)}`;
}

export function hashFileKey(filePath: string, sizeBytes?: number, mtimeMs?: number): string {
  const normalized = path.resolve(filePath).toLowerCase();
  const payload = `${normalized}|${sizeBytes ?? 0}|${Math.floor(mtimeMs ?? 0)}`;
  return crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
}
