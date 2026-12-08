import React, { useEffect, useRef } from 'react';
import { MediaAsset, ProjectState, TimelineClip, WorkflowTab, ticksToFrames } from '../../contracts';
import { ComparisonMode, ViewerMode, hasScopeSubscribers, publishScopeFrame } from '../../shared';
import { evaluateClipParamsAtTicks, findAssetById, findClipLocation } from '../core';
import {
  audioPlaybackSync,
  decoderPool,
  sourceTransportClock,
  transportClock,
  webAudioRamPlayer,
} from '../playback-engine';
import {
  clearViewerCanvas,
  drawCanvasMediaLayer,
  drawViewerOverlayText,
  makeSourcePreviewLayer,
} from './canvasRenderer';
import { resolveLayerTransitionState } from './glProgramHelpers';
import { loadReferencePreviewFrame } from './referenceFrameLoader';
import { getCachedTitleCanvas } from './titleTextureRenderer';
import { setLastProgramPlayheadTicks } from './sourceSubclipAction';
import { WebGL2Compositor } from './webglCompositor';

function findPreviousClipOnTrack(project: ProjectState, clip: TimelineClip): TimelineClip | null {
  const loc = findClipLocation(project, clip.id);
  if (!loc || loc.track.kind !== 'video' || loc.clipIndex <= 0) return null;
  return loc.track.clips[loc.clipIndex - 1] ?? null;
}

export function useViewerRenderLoop(opts: {
  readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly glRef: React.MutableRefObject<WebGL2Compositor | null>;
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly activeTab: WorkflowTab;
  readonly comparisonMode: ComparisonMode;
  readonly wipePosition: number;
  readonly viewerMode: ViewerMode;
  readonly previewAsset: MediaAsset | null;
  readonly proxyEnabled: boolean;
  readonly selectedClip: TimelineClip | null;
  readonly eyedropperClipId: string | null;
}): void {
  const {
    canvasRef,
    glRef,
    project,
    projectFilePath,
    activeTab,
    comparisonMode,
    wipePosition,
    viewerMode,
    previewAsset,
    proxyEnabled,
    selectedClip,
    eyedropperClipId,
  } = opts;

  const refCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastScopeMsRef = useRef(0);
  const liveRefs = useRef({ activeTab, comparisonMode, wipePosition, eyedropperClipId });
  liveRefs.current = { activeTab, comparisonMode, wipePosition, eyedropperClipId };

  useEffect(() => {
    let rafId = 0;
    let lastIdleProgramKey = '';
    let lastIdleSourceKey = '';
    const renderLoop = (): void => {
      const canvas = canvasRef.current;
      const glComp = glRef.current;
      if (canvas) {
        const snap = transportClock.getSnapshot();
        const rawAspect = project.sequence.width / Math.max(1, project.sequence.height);
        const seqW =
          rawAspect >= 1
            ? Math.min(1280, project.sequence.width)
            : Math.round(Math.min(1080, project.sequence.height) * rawAspect);
        const seqH =
          rawAspect >= 1
            ? Math.round(seqW / rawAspect)
            : Math.min(1080, project.sequence.height);

        if (viewerMode === 'source' && previewAsset) {
          const srcSnap = sourceTransportClock.getSnapshot();
          webAudioRamPlayer.stopAll();
          audioPlaybackSync.pauseAll();
          const srcW = previewAsset.width > 0 ? previewAsset.width : project.sequence.width;
          const srcH = previewAsset.height > 0 ? previewAsset.height : project.sequence.height;
          const srcAspect = srcW / Math.max(1, srcH);
          const outW =
            srcAspect >= 1
              ? Math.min(1280, srcW)
              : Math.round(Math.min(1080, srcH) * srcAspect);
          const outH =
            srcAspect >= 1
              ? Math.round(outW / srcAspect)
              : Math.min(1080, srcH);
          const { element, ready } = decoderPool.syncSourcePreview(
            previewAsset,
            srcSnap.playheadTicks,
            srcSnap.isPlaying,
            proxyEnabled,
            srcSnap.playbackRate
          );
          const srcMediaTime =
            element instanceof HTMLVideoElement ? element.currentTime.toFixed(4) : 'static';
          const srcIdleKey = !srcSnap.isPlaying
            ? `${srcSnap.playheadTicks}|${ready ? 1 : 0}|${srcMediaTime}|${outW}x${outH}|${canvas.width}x${canvas.height}`
            : '';
          if (!srcSnap.isPlaying && srcIdleKey === lastIdleSourceKey) {
            rafId = requestAnimationFrame(renderLoop);
            return;
          }
          if (glComp) {
            if (element && ready) {
              glComp.renderLayers(
                [makeSourcePreviewLayer(previewAsset, element)],
                outW,
                outH,
                false,
                undefined,
                undefined,
                undefined,
                srcW,
                srcH
              );
              lastIdleSourceKey = srcIdleKey;
            } else if (previewAsset.isOffline || previewAsset.kind === 'audio' || !element) {
              glComp.renderLayers([], outW, outH);
              lastIdleSourceKey = srcIdleKey;
            }
          } else {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              if (previewAsset.isOffline) {
                clearViewerCanvas(ctx, canvas.width, canvas.height);
                drawViewerOverlayText(ctx, canvas.width, canvas.height, 'MEDIA OFFLINE');
              } else if (previewAsset.kind === 'audio') {
                clearViewerCanvas(ctx, canvas.width, canvas.height);
                drawViewerOverlayText(ctx, canvas.width, canvas.height, `AUDIO • ${previewAsset.name}`);
              } else if (element && ready) {
                clearViewerCanvas(ctx, canvas.width, canvas.height);
                drawCanvasMediaLayer(ctx, canvas.width, canvas.height, element);
              }
            }
          }
        } else {
          setLastProgramPlayheadTicks(snap.playheadTicks);
          const ramAudioIds = webAudioRamPlayer.sync(
            project,
            projectFilePath,
            snap.playheadTicks,
            snap.isPlaying,
            snap.playbackRate
          );
          const rawLayers = decoderPool.syncProgramFrame(
            project,
            snap.playheadTicks,
            snap.isPlaying,
            proxyEnabled,
            snap.playbackRate,
            ramAudioIds
          );
          audioPlaybackSync.sync(
            project,
            snap.playheadTicks,
            snap.isPlaying,
            proxyEnabled,
            snap.playbackRate,
            ramAudioIds
          );

          const live = liveRefs.current;
          const scopeActive = hasScopeSubscribers();
          const progIdleKey = !snap.isPlaying
            ? [
                snap.playheadTicks,
                seqW,
                seqH,
                canvas.width,
                canvas.height,
                live.activeTab,
                live.comparisonMode,
                live.wipePosition.toFixed(4),
                live.eyedropperClipId ?? '',
                refCanvasRef.current ? 1 : 0,
                scopeActive ? 1 : 0,
                rawLayers
                  .map((l) => {
                    const vt =
                      l.element instanceof HTMLVideoElement ? l.element.currentTime.toFixed(4) : 's';
                    const mt =
                      l.maskElement instanceof HTMLVideoElement
                        ? l.maskElement.currentTime.toFixed(4)
                        : 'm';
                    return `${l.clip.id}:${l.ready ? 1 : 0}:${vt}:${mt}`;
                  })
                  .join(','),
              ].join('|')
            : '';

          if (!snap.isPlaying && progIdleKey === lastIdleProgramKey) {
            rafId = requestAnimationFrame(renderLoop);
            return;
          }

          const layers = rawLayers.map((l) => {
            const trs = project.tracks.find((t) => t.id === l.trackId)?.transitions ?? [];
            const trState =
              l.isOutgoingHandle || l.isMorphBridge
                ? {
                  alpha: 1,
                  fadeAlpha: 1,
                  transAlpha: 1,
                  transKindId: -1,
                  transProg: 0,
                  isIncoming: false,
                }
              : resolveLayerTransitionState(l.clip, trs, snap.playheadTicks);
            const evalTicks = l.isOutgoingHandle
              ? Math.max(l.clip.timelineStartTicks, l.clip.timelineStartTicks + l.clip.durationTicks - 1)
              : snap.playheadTicks;
            const resolvedElement = l.clip.title
              ? getCachedTitleCanvas(
                  l.clip.id,
                  l.clip.title,
                  project.sequence.width,
                  project.sequence.height
                )
              : l.element;
            return {
              ...l,
              clip: {
                ...l.clip,
                params: evaluateClipParamsAtTicks(l.clip, evalTicks),
              },
              element: resolvedElement,
              transitionAlpha: trState.alpha,
              fadeAlpha: trState.fadeAlpha,
              transAlpha: trState.transAlpha,
              transKindId: trState.transKindId,
              transProg: trState.transProg,
              transIn: trState.isIncoming,
            };
          });

          const readyLayers = layers.filter((l) => (l.element || l.clip.isAdjustment) && l.ready);
          if (glComp) {
            if (readyLayers.length > 0 || layers.length === 0) {
              const useCmp = live.activeTab === 'shot-matcher' && live.comparisonMode !== 'off';
              const frameSeed = ticksToFrames(snap.playheadTicks, project.sequence.fps) % 10000;
              glComp.renderLayers(
                readyLayers,
                seqW,
                seqH,
                false,
                useCmp
                  ? { mode: live.comparisonMode, wipePos: live.wipePosition, refSource: refCanvasRef.current }
                  : undefined,
                project.sequence.backgroundColor,
                live.eyedropperClipId,
                project.sequence.width,
                project.sequence.height,
                frameSeed
              );
              lastIdleProgramKey = progIdleKey;
            }
          } else {
            const ctx = canvas.getContext('2d');
            if (ctx && (readyLayers.length > 0 || layers.length === 0)) {
              clearViewerCanvas(ctx, canvas.width, canvas.height);
              for (const layer of readyLayers) {
                if (layer.element) {
                  drawCanvasMediaLayer(ctx, canvas.width, canvas.height, layer.element, layer.clip.params);
                }
              }
              lastIdleProgramKey = progIdleKey;
            }
          }
          if (hasScopeSubscribers()) {
            const now = performance.now();
            if (now - lastScopeMsRef.current >= 90) {
              lastScopeMsRef.current = now;
              if (!scopeCanvasRef.current) {
                scopeCanvasRef.current = document.createElement('canvas');
                scopeCanvasRef.current.width = 128;
                scopeCanvasRef.current.height = 72;
              }
              const sCtx = scopeCanvasRef.current.getContext('2d', { willReadFrequently: true });
              if (sCtx) {
                sCtx.drawImage(canvas, 0, 0, 128, 72);
                const img = sCtx.getImageData(0, 0, 128, 72);
                publishScopeFrame({ width: 128, height: 72, data: img.data });
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(renderLoop);
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, [canvasRef, glRef, project, projectFilePath, viewerMode, previewAsset, proxyEnabled]);

  const sm = selectedClip?.params.shotMatch;
  const fallbackPrev = selectedClip ? findPreviousClipOnTrack(project, selectedClip) : null;
  const refClipId = sm?.referenceClipId ?? fallbackPrev?.id ?? null;
  const refLoc = refClipId ? findClipLocation(project, refClipId) : null;
  const refAsset = refLoc
    ? findAssetById(project, refLoc.clip.assetId)
    : sm?.referenceAssetId
      ? findAssetById(project, sm.referenceAssetId)
      : project.assets.find((a) => a.hasVideo || a.kind === 'image') ?? null;

  const refKey =
    activeTab === 'shot-matcher' && viewerMode === 'program' && selectedClip && refAsset
      ? `${refAsset.id}|${refAsset.filePath}|${refAsset.proxyPath ?? ''}|${refLoc?.clip.id ?? ''}|${refLoc?.clip.sourceInTicks ?? 0}|${refLoc?.clip.durationTicks ?? 0}|${proxyEnabled ? 1 : 0}`
      : '';

  useEffect(() => {
    if (!refKey || !refAsset) {
      refCanvasRef.current = null;
      return;
    }
    let cancelled = false;
    void loadReferencePreviewFrame(refAsset, refLoc?.clip ?? null, proxyEnabled).then((c) => {
      if (!cancelled) refCanvasRef.current = c;
    });
    return () => {
      cancelled = true;
    };
    // Keyed strictly by refKey so live grade slider retouching never re-decodes the reference frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey]);
}
