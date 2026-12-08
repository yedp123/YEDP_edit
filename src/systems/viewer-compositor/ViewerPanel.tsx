import React, { useMemo, useRef, useState } from 'react';
import { WorkflowTab } from '../../contracts';
import { blurFocusedControlIfCanvasClick, useEditorStore } from '../../shared';
import { findAssetById, findClipLocation, getEffectiveClipMasks, getTimelineDurationTicks } from '../core';
import { CompositionGizmoOverlay } from './CompositionGizmoOverlay';
import { MaskPathOverlay } from './MaskPathOverlay';
import { SourceScrubberBar } from './SourceScrubberBar';
import { useViewerPanelActions } from './useViewerPanelActions';
import { useViewerRenderLoop } from './useViewerRenderLoop';
import { useViewerZoomPan } from './useViewerZoomPan';
import { ViewerComparisonBar } from './ViewerComparisonBar';
import ctrlStyles from './ViewerControls.module.css';
import { DEFAULT_VIEWER_GUIDES, ViewerGuideFlags, ViewerGuidesOverlay } from './ViewerGuidesOverlay';
import { ViewerInlineTitleEditor } from './ViewerInlineTitleEditor';
import styles from './ViewerPanel.module.css';
import { ViewerTopBarControls } from './ViewerTopBarControls';
import { ViewerTransportBar } from './ViewerTransportBar';
import { WebGL2Compositor } from './webglCompositor';
import { WipeOverlay } from './WipeOverlay';
import { YEDP_SUBCLIP_MIME, resolveActiveSourceSubclipRange } from './sourceSubclipAction';
import { YEDP_ASSETS_MIME, YEDP_ASSET_SINGLE_MIME } from '../../shared';

const WORKFLOW_TABS: readonly { readonly id: WorkflowTab; readonly label: string }[] = [
  { id: 'composition', label: 'Composition' },
  { id: 'shot-matcher', label: 'Shot Matcher' },
  { id: 'color', label: 'Color' },
];

export function ViewerPanel(): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const activeTab = useEditorStore((s) => s.activeTab);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const viewerMode = useEditorStore((s) => s.viewerMode);
  const previewAssetId = useEditorStore((s) => s.previewAssetId);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const toggleProxy = useEditorStore((s) => s.toggleProxy);
  const comparisonMode = useEditorStore((s) => s.comparisonMode);
  const wipePosition = useEditorStore((s) => s.wipePosition);
  const eyedropperClipId = useEditorStore((s) => s.eyedropperClipId);
  const setEyedropperClipId = useEditorStore((s) => s.setEyedropperClipId);
  const selectedMaskId = useEditorStore((s) => s.selectedMaskId);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [guides, setGuides] = useState<ViewerGuideFlags>(DEFAULT_VIEWER_GUIDES);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const timelineDuration = useMemo(() => getTimelineDurationTicks(project), [project]);
  const previewAsset = useMemo(
    () => (previewAssetId ? findAssetById(project, previewAssetId) ?? null : null),
    [project, previewAssetId]
  );
  const activeAspectW =
    viewerMode === 'source' && previewAsset && previewAsset.width > 0
      ? previewAsset.width
      : project.sequence.width;
  const activeAspectH =
    viewerMode === 'source' && previewAsset && previewAsset.height > 0
      ? previewAsset.height
      : project.sequence.height;
  const {
    viewerRef,
    frameSize,
    viewZoom,
    viewPan,
    setZoomLevel,
    resetView,
    handleWheel,
    handlePanPointerDown,
  } = useViewerZoomPan(activeAspectW, activeAspectH);
  const timecodeRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<WebGL2Compositor | null>(null);

  const selectedClip = useMemo(() => {
    const firstId = selectedClipIds[0];
    if (!firstId) return null;
    const loc = findClipLocation(project, firstId);
    if (!loc) return null;
    if (loc.track.kind === 'video') return loc.clip;
    if (loc.clip.linkedClipId) {
      const linked = findClipLocation(project, loc.clip.linkedClipId);
      if (linked && linked.track.kind === 'video') return linked.clip;
    }
    return null;
  }, [project, selectedClipIds]);

  const selectedClipAsset = useMemo(
    () => (selectedClip ? findAssetById(project, selectedClip.assetId) : null),
    [project, selectedClip]
  );
  const activeDuration =
    viewerMode === 'source' && previewAsset ? previewAsset.durationTicks : timelineDuration;

  const {
    isPlaying,
    snapState,
    handleToggleProxy,
    handleEyedropperPick,
    handleSaveSnapshot,
  } = useViewerPanelActions({
    project,
    projectFilePath,
    activeDuration,
    viewerMode,
    previewAssetId,
    previewAsset,
    proxyEnabled,
    toggleProxy,
    eyedropperClipId,
    setEyedropperClipId,
    dispatch,
    canvasRef,
    glRef,
    timecodeRef,
  });

  useViewerRenderLoop({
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
  });

  const headerLabel =
    viewerMode === 'source' && previewAsset
      ? `SOURCE • ${previewAsset.name.toUpperCase()}`
      : `PROGRAM • ${(selectedClip?.name ?? 'TIMELINE').toUpperCase()}`;

  const fpsLabel = Math.round((project.sequence.fps.num / project.sequence.fps.den) * 100) / 100;
  const activeMaskLayer = useMemo(() => {
    if (!selectedClip) return null;
    const masks = getEffectiveClipMasks(selectedClip.params);
    return masks.find((m) => m.id === selectedMaskId) ?? masks[0] ?? null;
  }, [selectedClip, selectedMaskId]);
  const customMaskEditing =
    activeTab === 'composition' &&
    viewerMode === 'program' &&
    selectedClip !== null &&
    !eyedropperClipId &&
    activeMaskLayer !== null &&
    activeMaskLayer.enabled &&
    (activeMaskLayer.shape === 'polygon' || activeMaskLayer.shape === 'lasso');

  return (
    <section
      className={styles.center}
      onPointerDownCapture={(e) => blurFocusedControlIfCanvasClick(e.target)}
    >
      <div className={styles.workflowTabs} role="tablist" aria-label="Workflow Tabs">
        {WORKFLOW_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`${styles.tabBtn} ${activeTab === tab.id ? styles.tabActive : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {activeTab === 'shot-matcher' && viewerMode === 'program' && (
        <ViewerComparisonBar matchScore={selectedClip?.params.shotMatch.matchScore ?? null} />
      )}

      <div
        ref={viewerRef}
        className={styles.viewer}
        onWheel={handleWheel}
        onPointerDownCapture={handlePanPointerDown}
      >
        <div className={styles.viewerLabel}>{headerLabel}</div>
        <ViewerTopBarControls
          viewZoom={viewZoom}
          guides={guides}
          onSelectZoom={setZoomLevel}
          onResetView={resetView}
          onToggleGuide={(key) => setGuides((g) => ({ ...g, [key]: !g[key] }))}
        />

        <div
          className={ctrlStyles.viewportStage}
          style={{
            transform: `translate(${viewPan.x}px, ${viewPan.y}px) scale(${viewZoom})`,
            transformOrigin: 'center center',
          }}
        >
          <div
            className={styles.frameViewport}
            draggable={viewerMode === 'source' && Boolean(previewAsset)}
            onDragStart={(e) => {
              if (viewerMode !== 'source' || !previewAsset) return;
              const range = resolveActiveSourceSubclipRange();
              if (!range) return;
              e.dataTransfer.setData(YEDP_ASSETS_MIME, JSON.stringify([previewAsset.id]));
              e.dataTransfer.setData(YEDP_ASSET_SINGLE_MIME, previewAsset.id);
              e.dataTransfer.setData(YEDP_SUBCLIP_MIME, JSON.stringify(range));
              e.dataTransfer.effectAllowed = 'copyMove';
            }}
            style={{
              width: `${frameSize.width}px`,
              height: `${frameSize.height}px`,
            }}
            onDoubleClick={() => {
              if (viewerMode === 'program' && selectedClip?.title) {
                setEditingTitleId(selectedClip.id);
              }
            }}
          >
            <canvas ref={canvasRef} width={960} height={540} className={styles.canvas} />
            <ViewerGuidesOverlay
              guides={guides}
              seqWidth={project.sequence.width}
              seqHeight={project.sequence.height}
            />
            {activeTab === 'shot-matcher' && viewerMode === 'program' && <WipeOverlay />}
            {activeTab === 'composition' && viewerMode === 'program' && selectedClip && !customMaskEditing && !eyedropperClipId && (
              <CompositionGizmoOverlay
                clip={selectedClip}
                seqWidth={project.sequence.width}
                seqHeight={project.sequence.height}
                mediaWidth={selectedClip.title ? project.sequence.width : selectedClipAsset?.width}
                mediaHeight={selectedClip.title ? project.sequence.height : selectedClipAsset?.height}
              />
            )}
            {customMaskEditing && selectedClip && (
              <MaskPathOverlay
                clip={selectedClip}
                seqWidth={project.sequence.width}
                seqHeight={project.sequence.height}
                mediaWidth={selectedClip.title ? project.sequence.width : selectedClipAsset?.width}
                mediaHeight={selectedClip.title ? project.sequence.height : selectedClipAsset?.height}
              />
            )}
            {viewerMode === 'program' &&
              selectedClip?.title &&
              editingTitleId === selectedClip.id && (
                <ViewerInlineTitleEditor
                  clip={selectedClip}
                  onClose={() => setEditingTitleId(null)}
                />
              )}
            {eyedropperClipId && (
              <div className={styles.eyedropperOverlay} onPointerDown={handleEyedropperPick}>
                <span className={styles.eyedropperBadge}>
                  💧 Click pixel in Viewer to sample Key Color (Esc to cancel)
                </span>
              </div>
            )}
          </div>
        </div>

        <div ref={timecodeRef} className={styles.viewerTime}>
          00:00:00:00
        </div>
        <div className={styles.status}>
          <button
            type="button"
            className={`${styles.proxyBtn} ${proxyEnabled ? styles.proxyBtnOn : ''}`}
            onClick={handleToggleProxy}
            title="Toggle 720p short-GOP proxy playback"
          >
            Proxy: {proxyEnabled ? 'ON' : 'OFF'}
          </button>
          &nbsp; • &nbsp; {project.sequence.width} × {project.sequence.height} &nbsp; • &nbsp;{' '}
          {fpsLabel} fps &nbsp; • &nbsp; WebGL2
        </div>
      </div>

      {viewerMode === 'source' && previewAsset && (
        <SourceScrubberBar asset={previewAsset} fallbackFps={project.sequence.fps} />
      )}

      <ViewerTransportBar
        isPlaying={isPlaying}
        snapState={snapState}
        seqWidth={project.sequence.width}
        seqHeight={project.sequence.height}
        onSaveSnapshot={() => void handleSaveSnapshot()}
      />
    </section>
  );
}
