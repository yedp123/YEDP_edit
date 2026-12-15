import React, { useEffect, useState } from 'react';
import { RationalFps, TimelineClip, TrackKind } from '../../contracts';
import {
  TimelineTool,
  isClipUpscaling,
  subscribeUpscaleState,
  useEditorStore,
} from '../../shared';
import { isClipAudioCleaning, subscribeAudioCleanup } from '../audio-engine';
import { ClipVisualDragOffset, GroupDragPreview } from './clipGroupDragHelper';
import { ClipFadesAndGainOverlay } from './ClipFadesAndGainOverlay';
import { ClipKeyframeStrip } from './ClipKeyframeStrip';
import { ClipLinkButton } from './ClipLinkButton';
import { ClipTakeBadge } from './ClipTakeBadge';
import { isInternalAssetDrag, parseDraggedAssetIds } from '../../shared';
import {
  ClipPointerContext,
  handleClipItemClick,
  startClipBodyDrag,
  startClipTrimDrag,
} from './clipPointerInteractions';
import { FilmstripCanvas } from './FilmstripCanvas';
import { ticksToPx } from './timelineGeometry';
import { resolveSelectionIds } from './timelineLinkHelpers';
import styles from './TimelineClipItem.module.css';
import titleStyles from './TitleClip.module.css';
import { WaveformCanvas } from './WaveformCanvas';

interface TimelineClipItemProps {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly trackLocked: boolean;
  readonly trackIndex: number;
  readonly trackHeightPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly isSelected: boolean;
  readonly activeTool: TimelineTool;
  readonly viewportStartPx: number;
  readonly viewportEndPx: number;
  readonly dragOffset: ClipVisualDragOffset | null;
  readonly setGroupDragPreview: (p: GroupDragPreview | null) => void;
  readonly onContextMenuClip: (
    e: React.MouseEvent<HTMLDivElement>,
    clip: TimelineClip,
    trackKind: TrackKind
  ) => void;
}

export function TimelineClipItem({
  clip,
  trackKind,
  trackLocked,
  trackIndex,
  trackHeightPx,
  pxPerSec,
  fps,
  isSelected,
  activeTool,
  viewportStartPx,
  viewportEndPx,
  dragOffset,
  setGroupDragPreview,
  onContextMenuClip,
}: TimelineClipItemProps): React.ReactElement {
  const tracks = useEditorStore((s) => s.project.tracks);
  const markers = useEditorStore((s) => s.project.markers);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const asset = useEditorStore(
    (s) => s.project.assets.find((a) => a.id === clip.assetId) ?? null
  );
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const linkEnabled = useEditorStore((s) => s.linkEnabled);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectClips = useEditorStore((s) => s.selectClips);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const [isCleaning, setIsCleaning] = useState(() => isClipAudioCleaning(clip.id));
  const [isUpscaling, setIsUpscaling] = useState(() => isClipUpscaling(clip.id));

  useEffect(() => {
    setIsCleaning(isClipAudioCleaning(clip.id));
    return subscribeAudioCleanup(() => setIsCleaning(isClipAudioCleaning(clip.id)));
  }, [clip.id]);

  useEffect(() => {
    setIsUpscaling(isClipUpscaling(clip.id));
    return subscribeUpscaleState(() => setIsUpscaling(isClipUpscaling(clip.id)));
  }, [clip.id]);

  const left = ticksToPx(clip.timelineStartTicks, pxPerSec);
  const width = Math.max(8, ticksToPx(clip.durationTicks, pxPerSec));
  const isBlade = activeTool === 'blade';

  const ptrCtx: ClipPointerContext = {
    clip,
    trackKind,
    trackLocked,
    trackIndex,
    tracks,
    markers,
    pxPerSec,
    fps,
    activeTool,
    snapEnabled,
    linkEnabled,
    selectedClipIds,
    selectClips,
    setGroupDragPreview,
    dispatch,
    beginTransaction,
    previewCommand,
    commitTransaction,
  };

  const cls = [
    !trackLocked && !isBlade ? 'yedp-clip-hover' : '',
    trackKind === 'audio' ? styles.audioClip : styles.clip,
    trackKind === 'video' && trackIndex > 0 ? styles.clipAlt : '',
    clip.title ? titleStyles.titleClip : '',
    clip.isAdjustment ? styles.adjClip : '',
    isSelected ? styles.clipSelected : '',
    dragOffset?.overwrite ? styles.clipOverwrite : '',
    trackLocked ? styles.clipLocked : isBlade ? styles.bladeCursor : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={cls}
      style={{
        left,
        width,
        transform: dragOffset
          ? `translate(${dragOffset.dxPx}px, ${dragOffset.dyPx}px)`
          : undefined,
        zIndex: dragOffset ? 5 : undefined,
        opacity: dragOffset ? 0.9 : undefined,
      }}
      onClick={(e) => handleClipItemClick(e, ptrCtx)}
      onPointerDown={(e) => startClipBodyDrag(e, ptrCtx)}
      onDragOver={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.altKey &&
          !trackLocked &&
          !clip.title &&
          !clip.isAdjustment &&
          isInternalAssetDrag(e.dataTransfer)
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (
          !(e.ctrlKey || e.metaKey) ||
          !e.altKey ||
          trackLocked ||
          clip.title ||
          clip.isAdjustment ||
          !isInternalAssetDrag(e.dataTransfer)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const ids = parseDraggedAssetIds(e.dataTransfer);
        if (ids[0]) {
          dispatch({
            type: 'addClipTake',
            clipId: clip.id,
            assetId: ids[0],
            switchToNew: true,
            addToLinked: true,
          });
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!isSelected) {
          selectClips(resolveSelectionIds(clip, linkEnabled, e.altKey));
        }
        onContextMenuClip(e, clip, trackKind);
      }}
      title={trackLocked ? `${clip.name} (Track Locked)` : clip.name}
    >
      {!trackLocked && !isBlade && (
        <div
          className={styles.trimHandleLeft}
          onPointerDown={(e) => startClipTrimDrag(e, 'in', ptrCtx)}
        />
      )}
      {trackKind === 'audio' ? (
        <div className={styles.wave}>
          <WaveformCanvas
            asset={asset}
            sourceInTicks={clip.sourceInTicks}
            durationTicks={clip.durationTicks}
            volumeDb={clip.params.audio.volumeDb}
            muted={clip.params.audio.muted}
            widthPx={width}
            heightPx={Math.max(24, trackHeightPx - 10)}
            visibleStartPx={Math.max(0, viewportStartPx - left)}
            visibleEndPx={Math.min(width, viewportEndPx - left)}
            projectFilePath={projectFilePath}
          />
          <span className={styles.audioTitle}>{clip.name}</span>
          {!isBlade && !trackLocked && <ClipLinkButton clip={clip} trackKind={trackKind} />}
          {dragOffset?.overwrite && <span className={styles.overwriteBadge}>OVERWRITE</span>}
          {isCleaning && <span className={styles.cleanSpinner} title="Cleaning audio..." />}
        </div>
      ) : (
        <>
          {!clip.title && !clip.isAdjustment && asset && (asset.kind === 'video' || asset.kind === 'image') && (
            <FilmstripCanvas
              asset={asset}
              sourceInTicks={clip.sourceInTicks}
              durationTicks={clip.durationTicks}
              speed={clip.params.speed ?? 1}
              reversed={Boolean(clip.params.reversed)}
              freezeFrame={Boolean(clip.params.freezeFrame)}
              clipWidthPx={width}
              clipHeightPx={Math.max(24, trackHeightPx - 8)}
              visibleStartPx={Math.max(0, viewportStartPx - left)}
              visibleEndPx={Math.min(width, viewportEndPx - left)}
              projectFilePath={projectFilePath}
            />
          )}
          <span className={styles.clipTitle}>
            {clip.title ? <span className={titleStyles.titleBadge}>T</span> : null}
            {clip.isAdjustment ? <span className={styles.adjBadge}>ADJ</span> : null}
            {clip.params.freezeFrame && !clip.title && !clip.isAdjustment ? '❄ ' : ''}
            {clip.params.reversed ? '⇄ ' : ''}
            {Math.abs((clip.params.speed ?? 1) - 1) > 0.02 ? `${clip.params.speed.toFixed(2)}x ` : ''}
            {clip.name}
          </span>
          <ClipTakeBadge clip={clip} trackLocked={trackLocked} />
          {!isBlade && !trackLocked && <ClipLinkButton clip={clip} trackKind={trackKind} />}
          {dragOffset?.overwrite && <span className={styles.overwriteBadge}>OVERWRITE</span>}
          {clip.originalAssetId && clip.assetId !== clip.originalAssetId && (
            <span
              className={styles.aiBadge}
              title={`AI Active: ${
                clip.upscaledVariants?.find((v) => v.assetId === clip.assetId)?.label ?? 'Variant'
              }`}
            >
              AI
            </span>
          )}
          {(isCleaning || isUpscaling) && (
            <span
              className={styles.cleanSpinner}
              title={isUpscaling ? 'AI Upscaling in background...' : 'Cleaning audio...'}
            />
          )}
        </>
      )}
      {!trackLocked && !isBlade && (
        <div
          className={styles.trimHandleRight}
          onPointerDown={(e) => startClipTrimDrag(e, 'out', ptrCtx)}
        />
      )}
      <ClipFadesAndGainOverlay
        clip={clip}
        trackKind={trackKind}
        trackLocked={trackLocked}
        activeTool={activeTool}
        widthPx={width}
        pxPerSec={pxPerSec}
        fps={fps}
      />
      {isSelected && (
        <ClipKeyframeStrip
          clip={clip}
          trackLocked={trackLocked}
          activeTool={activeTool}
          pxPerSec={pxPerSec}
          fps={fps}
        />
      )}
    </div>
  );
}
