import { MediaAsset, Ticks, TimelineClip, computeClipSourceTicks, pathToMediaUrl } from '../../contracts';

const MAX_EXPORT_DECODERS = 8;

export class ExportMediaPool {
  private readonly videos = new Map<string, { video: HTMLVideoElement; lastFrameUsed: number }>();
  private readonly images = new Map<string, HTMLImageElement>();

  constructor(private readonly jobId: string) {}

  private releaseVideoEl(v: HTMLVideoElement): void {
    v.pause();
    v.removeAttribute('src');
    v.load();
  }

  getVideoForPath(
    slotKey: string,
    filePath: string,
    frameIdx: number,
    protectedKeys: ReadonlySet<string>
  ): HTMLVideoElement {
    const existing = this.videos.get(slotKey);
    if (existing) {
      existing.lastFrameUsed = frameIdx;
      return existing.video;
    }
    if (this.videos.size >= MAX_EXPORT_DECODERS) {
      let evictKey: string | null = null;
      let oldestFrame = Infinity;
      for (const [k, entry] of this.videos.entries()) {
        if (!protectedKeys.has(k) && entry.lastFrameUsed < oldestFrame) {
          oldestFrame = entry.lastFrameUsed;
          evictKey = k;
        }
      }
      if (evictKey) {
        const evicted = this.videos.get(evictKey);
        if (evicted) this.releaseVideoEl(evicted.video);
        this.videos.delete(evictKey);
      }
    }
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = `${pathToMediaUrl(filePath)}?exp=${encodeURIComponent(this.jobId)}_${encodeURIComponent(slotKey)}`;
    v.load();
    this.videos.set(slotKey, { video: v, lastFrameUsed: frameIdx });
    return v;
  }

  async getImage(asset: MediaAsset): Promise<HTMLImageElement> {
    let img = this.images.get(asset.id);
    if (!img) {
      img = new Image();
      img.src = pathToMediaUrl(asset.filePath);
      this.images.set(asset.id, img);
    }
    if (!img.complete) {
      await new Promise<void>((resolve) => {
        img!.onload = () => resolve();
        img!.onerror = () => resolve();
      });
    }
    return img;
  }

  dispose(): void {
    for (const entry of this.videos.values()) {
      this.releaseVideoEl(entry.video);
    }
    this.videos.clear();
    this.images.clear();
  }
}

export function computeExportHandleSourceTicks(
  clip: TimelineClip,
  playheadTicks: Ticks,
  asset: MediaAsset
): Ticks {
  if (clip.params.freezeFrame) {
    return computeClipSourceTicks(clip, clip.timelineStartTicks);
  }
  const speed = Number.isFinite(clip.params.speed) && clip.params.speed > 0 ? clip.params.speed : 1;
  const elapsedTicks = Math.max(0, playheadTicks - clip.timelineStartTicks);
  const offset = Math.round(elapsedTicks * speed);
  if (clip.params.reversed) {
    const totalSrc = Math.round(clip.durationTicks * speed);
    return Math.max(0, clip.sourceInTicks + totalSrc - offset);
  }
  const maxSrc = asset.durationTicks > 0 ? Math.max(0, asset.durationTicks - 1) : Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.min(maxSrc, clip.sourceInTicks + offset));
}
