import {
  ExportProgressEvent,
  ExportRequest,
  ExportResult,
  TimelineClip,
  TimelineTrack,
  framesToTicks,
  ticksToFrames,
} from '../../contracts';
import { ensureProjectCubeLutsLoaded } from '../../shared';
import { getTimelineDurationTicks } from '../core';
import {
  CompositorLayerInput,
  WebGL2Compositor,
  isTwoClipOverlapTransition,
} from '../viewer-compositor';
import { resolveExportLayer, tryResolveExportMorphLayer } from './exportLayerResolver';
import { ExportMediaPool } from './exportMediaPool';

export { projectNeedsCompositorPipe } from './exportLayerResolver';

export async function runCompositorFramePipeExport(
  req: ExportRequest,
  onProgress: (ev: ExportProgressEvent) => void,
  isCancelled: () => boolean
): Promise<ExportResult> {
  const bridge = window.yedpBridge;
  if (!bridge) return { ok: false, error: 'Electron bridge unavailable.' };

  const rangeStartTicks = Math.max(0, req.rangeStartTicks ?? 0);
  const rangeEndTicks =
    req.rangeEndTicks !== undefined && req.rangeEndTicks > rangeStartTicks
      ? req.rangeEndTicks
      : getTimelineDurationTicks(req.project);
  const totalTicks = Math.max(0, rangeEndTicks - rangeStartTicks);
  const totalFrames = Math.max(1, ticksToFrames(totalTicks, req.fps));
  const w = Math.max(2, Math.floor(req.width / 2) * 2);
  const h = Math.max(2, Math.floor(req.height / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const compositor = new WebGL2Compositor(canvas);
  const pool = new ExportMediaPool(req.jobId);
  let pipeOpened = false;
  let pipeCompleted = false;

  try {
    await ensureProjectCubeLutsLoaded(req.project);
    const startRes = await bridge.exportMedia.startFramePipe(req);
    if (!startRes.ok) {
      return { ok: false, error: startRes.error ?? 'Failed to start export pipe.' };
    }
    pipeOpened = true;

    const startMs = Date.now();
    const visibleTracks = req.project.tracks.filter((t) => t.kind === 'video' && t.visible).reverse();

    for (let f = 0; f < totalFrames; f++) {
      if (isCancelled()) {
        pipeCompleted = true;
        await bridge.exportMedia.cancelExport(req.jobId);
        return { ok: false, cancelled: true, error: 'Export cancelled by user.' };
      }

      const playheadTicks = rangeStartTicks + framesToTicks(f, req.fps);
      const entries: { track: TimelineTrack; clip: TimelineClip; isOutgoingHandle: boolean }[] = [];
      for (const track of visibleTracks) {
        const clip = track.clips.find(
          (c) =>
            playheadTicks >= c.timelineStartTicks &&
            playheadTicks < c.timelineStartTicks + c.durationTicks
        );
        if (!clip) continue;
        const localTicks = playheadTicks - clip.timelineStartTicks;
        const overlapTr = track.transitions.find(
          (tr) =>
            tr.toClipId === clip.id &&
            isTwoClipOverlapTransition(tr) &&
            localTicks >= 0 &&
            localTicks < Math.max(1, tr.durationTicks)
        );
        if (overlapTr?.fromClipId) {
          const fromClip = track.clips.find((c) => c.id === overlapTr.fromClipId);
          if (fromClip) entries.push({ track, clip: fromClip, isOutgoingHandle: true });
        }
        entries.push({ track, clip, isOutgoingHandle: false });
      }

      const protectedClipIds = new Set<string>();
      for (const m of entries) {
        protectedClipIds.add(m.clip.id);
        if (m.clip.params.mask.aiMattePath && m.clip.params.mask.aiMatteEnabled) {
          protectedClipIds.add(`matte:${m.clip.id}`);
        }
      }

      const activeLayers: CompositorLayerInput[] = [];
      for (const entry of entries) {
        if (!entry.isOutgoingHandle) {
          const localTicks = playheadTicks - entry.clip.timelineStartTicks;
          const morphTr = entry.track.transitions.find(
            (tr) =>
              tr.kind === 'morph-cut' &&
              tr.toClipId === entry.clip.id &&
              tr.fromClipId !== null &&
              localTicks >= 0 &&
              localTicks < Math.max(1, tr.durationTicks)
          );
          const fromClip = morphTr?.fromClipId
            ? entry.track.clips.find((c) => c.id === morphTr.fromClipId)
            : undefined;
          if (morphTr && fromClip) {
            const morphLayer = await tryResolveExportMorphLayer({
              req,
              pool,
              track: entry.track,
              transition: morphTr,
              fromClip,
              toClip: entry.clip,
              playheadTicks,
              frameIdx: f,
              protectedClipIds,
            });
            if (morphLayer) {
              activeLayers.pop(); // remove outgoing handle pushed right before
              activeLayers.push(morphLayer);
              continue;
            }
          }
        }
        const layer = await resolveExportLayer({
          req,
          pool,
          track: entry.track,
          clip: entry.clip,
          playheadTicks,
          frameIdx: f,
          protectedClipIds,
          isOutgoingHandle: entry.isOutgoingHandle,
        });
        if (layer) activeLayers.push(layer);
      }

      const frameSeed = ticksToFrames(playheadTicks, req.project.sequence.fps) % 10000;
      compositor.renderLayers(
        activeLayers,
        w,
        h,
        true,
        undefined,
        req.project.sequence.backgroundColor,
        undefined,
        req.project.sequence.width,
        req.project.sequence.height,
        frameSeed
      );
      const rgba = compositor.readPixelsRGBA();
      const okWrite = await bridge.exportMedia.writeFrame(req.jobId, rgba);
      if (!okWrite) break;

      const pct = Math.min(99, Math.max(1, Math.round(((f + 1) / totalFrames) * 100)));
      const elapsedSec = (Date.now() - startMs) / 1000;
      const ratio = (f + 1) / totalFrames;
      const etaSeconds =
        elapsedSec > 0.6 && ratio > 0.02
          ? Math.max(0, Math.round((elapsedSec / ratio) * (1 - ratio)))
          : null;

      onProgress({
        jobId: req.jobId,
        stage: 'WebGL2 Compositor Parity Render',
        percent: pct,
        currentFrame: f + 1,
        totalFrames,
        etaSeconds,
      });
    }

    pipeCompleted = true;
    return await bridge.exportMedia.finishFramePipe(req.jobId);
  } finally {
    if (pipeOpened && !pipeCompleted) {
      void bridge.exportMedia.cancelExport(req.jobId).catch(() => {});
    }
    compositor.dispose();
    pool.dispose();
  }
}
