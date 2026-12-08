import { MediaAsset, TimelineClip, pathToMediaUrl, ticksToSeconds } from '../../contracts';

const PREVIEW_W = 640;
const PREVIEW_H = 360;

function makeMockRefCanvas(assetId: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PREVIEW_W;
  canvas.height = PREVIEW_H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, PREVIEW_W, PREVIEW_H);
    grad.addColorStop(0, '#3a4a5e');
    grad.addColorStop(1, '#1b222c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
    ctx.fillStyle = 'rgba(220, 230, 255, 0.25)';
    ctx.font = '600 16px system-ui, sans-serif';
    ctx.fillText(`REF • ${assetId}`, 20, 34);
  }
  return canvas;
}

export async function loadReferencePreviewFrame(
  asset: MediaAsset,
  clip: TimelineClip | null,
  proxyEnabled: boolean
): Promise<HTMLCanvasElement> {
  const chosen = proxyEnabled && asset.proxyPath ? asset.proxyPath : asset.filePath;
  if (asset.isOffline || !chosen || chosen.startsWith('mock://')) {
    return makeMockRefCanvas(asset.name);
  }

  const url = pathToMediaUrl(chosen);
  const canvas = document.createElement('canvas');
  canvas.width = PREVIEW_W;
  canvas.height = PREVIEW_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return makeMockRefCanvas(asset.name);

  if (asset.kind === 'image') {
    const img = new Image();
    const ok = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });
    if (!ok) return makeMockRefCanvas(asset.name);
    ctx.drawImage(img, 0, 0, PREVIEW_W, PREVIEW_H);
    return canvas;
  }

  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  try {
    const loaded = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), 2500);
      video.addEventListener('loadeddata', () => done(true), { once: true });
      video.addEventListener('error', () => done(false), { once: true });
      video.src = `${url}?refprev=${Date.now()}`;
      video.load();
    });
    if (!loaded) return makeMockRefCanvas(asset.name);

    const startSec = clip ? ticksToSeconds(clip.sourceInTicks) : 0;
    const durSec = clip ? ticksToSeconds(clip.durationTicks) : ticksToSeconds(asset.durationTicks);
    const targetSec = Math.max(0, Math.min((video.duration || 10) - 0.04, startSec + Math.max(0.04, durSec - 0.04)));

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 700);
      video.addEventListener('seeked', done, { once: true });
      video.currentTime = targetSec;
    });

    ctx.drawImage(video, 0, 0, PREVIEW_W, PREVIEW_H);
    return canvas;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
