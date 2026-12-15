import {
  MediaAsset,
  ProjectState,
  Ticks,
  formatTimecode,
  pathToMediaUrl,
  ticksToFrames,
  ticksToSeconds,
} from '../../contracts';
import { ViewerMode, ensureProjectCubeLutsLoaded } from '../../shared';
import { makeSourcePreviewLayer } from './canvasRenderer';
import { CompositorLayerInput } from './glLayerUniforms';
import { isTwoClipOverlapTransition } from './glProgramHelpers';
import {
  buildTrackClipLayer,
  canvasToPngBytes,
  loadTempImage,
  seekTempVideo,
} from './snapshotLayerHelpers';
import { WebGL2Compositor } from './webglCompositor';

export async function saveCurrentFrameSnapshotPng(opts: {
  readonly project: ProjectState;
  readonly playheadTicks: Ticks;
  readonly viewerMode: ViewerMode;
  readonly previewAsset: MediaAsset | null;
}): Promise<string | null> {
  const bridge = window.yedpBridge;
  if (!bridge) return null;

  const { project, playheadTicks, viewerMode, previewAsset } = opts;
  const seqW = Math.max(2, project.sequence.width);
  const seqH = Math.max(2, project.sequence.height);

  const canvas = document.createElement('canvas');
  canvas.width = seqW;
  canvas.height = seqH;
  const compositor = new WebGL2Compositor(canvas);
  const tempVideos: HTMLVideoElement[] = [];

  try {
    await ensureProjectCubeLutsLoaded(project);
    const layers: CompositorLayerInput[] = [];

    if (viewerMode === 'source' && previewAsset && !previewAsset.isOffline && !previewAsset.filePath.startsWith('mock://')) {
      const url = pathToMediaUrl(previewAsset.filePath);
      if (previewAsset.kind === 'image') {
        const img = await loadTempImage(url);
        if (img) layers.push(makeSourcePreviewLayer(previewAsset, img));
      } else if (previewAsset.hasVideo) {
        const v = document.createElement('video');
        v.muted = true;
        v.preload = 'auto';
        tempVideos.push(v);
        if (await seekTempVideo(v, url, ticksToSeconds(playheadTicks))) {
          layers.push(makeSourcePreviewLayer(previewAsset, v));
        }
      }
    } else {
      const visibleTracks = project.tracks.filter((t) => t.kind === 'video' && t.visible).reverse();
      for (const track of visibleTracks) {
        const clip = track.clips.find(
          (c) => playheadTicks >= c.timelineStartTicks && playheadTicks < c.timelineStartTicks + c.durationTicks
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
          if (fromClip) {
            const outLayer = await buildTrackClipLayer({
              project,
              track,
              clip: fromClip,
              playheadTicks,
              isOutgoingHandle: true,
              tempVideos,
            });
            if (outLayer) layers.push(outLayer);
          }
        }
        const mainLayer = await buildTrackClipLayer({
          project,
          track,
          clip,
          playheadTicks,
          isOutgoingHandle: false,
          tempVideos,
        });
        if (mainLayer) layers.push(mainLayer);
      }
    }

    const frameSeed = ticksToFrames(playheadTicks, project.sequence.fps) % 10000;
    compositor.renderLayers(
      layers,
      seqW,
      seqH,
      false,
      undefined,
      project.sequence.backgroundColor,
      undefined,
      project.sequence.width,
      project.sequence.height,
      frameSeed
    );
    const pngBytes = await canvasToPngBytes(canvas);
    if (!pngBytes) return null;

    const tc = formatTimecode(playheadTicks, project.sequence.fps).replace(/:/g, '-');
    const defaultName = `${project.projectName}_${tc}`;
    return await bridge.exportMedia.savePngSnapshot(defaultName, pngBytes);
  } finally {
    compositor.dispose();
    for (const v of tempVideos) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }
}
