import { MediaAsset, ProjectState, WorkflowTab } from '../../contracts';
import { ComparisonMode, getLutCacheRevision, hasScopeSubscribers, publishScopeFrame } from '../../shared';
import { ActiveVideoLayer } from '../playback-engine';

export function buildSourceIdleKey(opts: {
  readonly playheadTicks: number;
  readonly isPlaying: boolean;
  readonly ready: boolean;
  readonly element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null;
  readonly previewAsset: MediaAsset;
  readonly outW: number;
  readonly outH: number;
  readonly canvasW: number;
  readonly canvasH: number;
}): string {
  if (opts.isPlaying) return '';
  const srcMediaTime =
    opts.element instanceof HTMLVideoElement ? opts.element.currentTime.toFixed(4) : 'static';
  return [
    opts.playheadTicks,
    opts.ready ? 1 : 0,
    srcMediaTime,
    opts.previewAsset.id,
    opts.previewAsset.filePath,
    opts.previewAsset.fileSizeBytes,
    opts.previewAsset.mediaRev ?? 0,
    `${opts.outW}x${opts.outH}`,
    `${opts.canvasW}x${opts.canvasH}`,
  ].join('|');
}

export function buildProgramIdleKey(opts: {
  readonly playheadTicks: number;
  readonly isPlaying: boolean;
  readonly seqW: number;
  readonly seqH: number;
  readonly canvasW: number;
  readonly canvasH: number;
  readonly activeTab: WorkflowTab;
  readonly comparisonMode: ComparisonMode;
  readonly wipePosition: number;
  readonly eyedropperClipId: string | null;
  readonly hasRefCanvas: boolean;
  readonly rawLayers: readonly ActiveVideoLayer[];
}): string {
  if (opts.isPlaying) return '';
  const scopeActive = hasScopeSubscribers();
  const layersKey = opts.rawLayers
    .map((l) => {
      const vt = l.element instanceof HTMLVideoElement ? l.element.currentTime.toFixed(4) : 's';
      const mt =
        l.maskElement instanceof HTMLVideoElement ? l.maskElement.currentTime.toFixed(4) : 'm';
      return `${l.clip.id}:${l.asset.id}:${l.asset.fileSizeBytes}:${l.asset.mediaRev ?? 0}:${l.ready ? 1 : 0}:${vt}:${mt}`;
    })
    .join(',');

  return [
    opts.playheadTicks,
    opts.seqW,
    opts.seqH,
    opts.canvasW,
    opts.canvasH,
    opts.activeTab,
    opts.comparisonMode,
    opts.wipePosition.toFixed(4),
    opts.eyedropperClipId ?? '',
    opts.hasRefCanvas ? 1 : 0,
    scopeActive ? 1 : 0,
    getLutCacheRevision(),
    layersKey,
  ].join('|');
}

export function publishViewerScopeSample(
  canvas: HTMLCanvasElement,
  scopeCanvasRef: { current: HTMLCanvasElement | null },
  lastScopeMsRef: { current: number }
): void {
  if (!hasScopeSubscribers()) return;
  const now = performance.now();
  if (now - lastScopeMsRef.current < 90) return;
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

export function buildReferenceFrameKey(opts: {
  readonly activeTab: WorkflowTab;
  readonly viewerMode: string;
  readonly hasSelectedClip: boolean;
  readonly refAsset: MediaAsset | null;
  readonly refClipId: string | null;
  readonly refSourceInTicks: number;
  readonly refDurationTicks: number;
  readonly proxyEnabled: boolean;
  readonly project: ProjectState;
}): string {
  const { activeTab, viewerMode, hasSelectedClip, refAsset, proxyEnabled } = opts;
  if (activeTab !== 'shot-matcher' || viewerMode !== 'program' || !hasSelectedClip || !refAsset) {
    return '';
  }
  return `${refAsset.id}|${refAsset.filePath}|${refAsset.fileSizeBytes}|${refAsset.mediaRev ?? 0}|${refAsset.proxyPath ?? ''}|${opts.refClipId ?? ''}|${opts.refSourceInTicks}|${opts.refDurationTicks}|${proxyEnabled ? 1 : 0}`;
}
