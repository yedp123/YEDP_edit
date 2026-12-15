import React, { useEffect, useState } from 'react';
import {
  DEFAULT_TRACK_HEIGHT_PX,
  ProjectState,
  TimelineClip,
  TimelineTrack,
  TrackKind,
} from '../../contracts';
import {
  TimelineTool,
  extractDroppedFilePaths,
  importMediaPaths,
  isInternalAssetDrag,
  parseDraggedAssetIds,
} from '../../shared';
import { EditorCommand, findAssetById } from '../core';
import { GroupDragPreview } from './clipGroupDragHelper';
import { CutSeamGhostBoxes } from './CutSeamGhostBoxes';
import { TimelineClipItem } from './TimelineClipItem';
import overlayStyles from './TimelineOverlays.module.css';
import styles from './TimelinePanel.module.css';
import { TransitionPill } from './TransitionPill';
import { TrackGapRange, pxToTicks, ticksToPx } from './timelineGeometry';
import { buildBatchItemsFromAssets } from './timelineLinkHelpers';

interface TimelineTrackLaneListProps {
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly pxPerSec: number;
  readonly tracksScrollRef: React.RefObject<HTMLDivElement | null>;
  readonly activeTool: TimelineTool;
  readonly selectedClipIds: readonly string[];
  readonly selectedTransitionId: string | null;
  readonly selectedGap: TrackGapRange | null;
  readonly selectClips: (ids: readonly string[]) => void;
  readonly dispatch: (cmd: EditorCommand) => void;
  readonly onSelectTransition: (id: string, cx: number, cy: number) => void;
  readonly onOpenClipMenu: (
    e: React.MouseEvent,
    clip: TimelineClip,
    kind: TrackKind
  ) => void;
}

const VIEWPORT_OVERSCAN_PX = 800;
const VIEWPORT_QUANTIZE_PX = 400;

export function TimelineTrackLaneList({
  project,
  projectFilePath,
  pxPerSec,
  tracksScrollRef,
  activeTool,
  selectedClipIds,
  selectedTransitionId,
  selectedGap,
  selectClips,
  dispatch,
  onSelectTransition,
  onOpenClipMenu,
}: TimelineTrackLaneListProps): React.ReactElement {
  const [viewport, setViewport] = useState<{ startPx: number; endPx: number }>({
    startPx: 0,
    endPx: 2800,
  });
  const [groupDragPreview, setGroupDragPreview] = useState<GroupDragPreview | null>(null);

  useEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const syncBounds = (): void => {
      const left = el.scrollLeft;
      const width = el.clientWidth || 1200;
      const startPx = Math.max(
        0,
        Math.floor((left - VIEWPORT_OVERSCAN_PX) / VIEWPORT_QUANTIZE_PX) * VIEWPORT_QUANTIZE_PX
      );
      const endPx =
        Math.ceil((left + width + VIEWPORT_OVERSCAN_PX) / VIEWPORT_QUANTIZE_PX) *
        VIEWPORT_QUANTIZE_PX;
      setViewport((prev) =>
        prev.startPx === startPx && prev.endPx === endPx ? prev : { startPx, endPx }
      );
    };
    syncBounds();
    el.addEventListener('scroll', syncBounds, { passive: true });
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncBounds()) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', syncBounds);
      ro?.disconnect();
    };
  }, [pxPerSec, tracksScrollRef]);
  const handleDropOnLane = async (
    e: React.DragEvent<HTMLDivElement>,
    track: TimelineTrack
  ): Promise<void> => {
    e.preventDefault();
    if (track.locked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const startTicks = pxToTicks(x, pxPerSec, project.sequence.fps);
    const baseId = Date.now();
    const overwrite = e.altKey;

    if (isInternalAssetDrag(e.dataTransfer)) {
      const subclipRaw = e.dataTransfer.getData('application/x-yedp-subclip');
      if (subclipRaw) {
        try {
          const parsed = JSON.parse(subclipRaw) as {
            assetId?: string;
            sourceInTicks?: number;
            durationTicks?: number;
          };
          if (parsed.assetId && typeof parsed.durationTicks === 'number') {
            const clipId = `sub-${baseId}`;
            dispatch({
              type: 'placeSourceSubclip',
              assetId: parsed.assetId,
              startTicks,
              sourceInTicks: parsed.sourceInTicks ?? 0,
              durationTicks: parsed.durationTicks,
              mode: e.shiftKey ? 'insert' : 'overwrite',
              targetVideoTrackId: track.kind === 'video' ? track.id : undefined,
              targetAudioTrackId: track.kind === 'audio' ? track.id : undefined,
              videoClipId: clipId,
              audioClipId: `${clipId}-a`,
            });
            selectClips([clipId]);
            return;
          }
        } catch {
          // Fallback to regular asset placement
        }
      }
      const assets = parseDraggedAssetIds(e.dataTransfer).map((id) => findAssetById(project, id));
      const items = buildBatchItemsFromAssets(assets, baseId);
      if (items.length === 0) return;

      dispatch({ type: 'placeClipsBatch', targetTrackId: track.id, startTicks, items, overwrite });
      selectClips(items.map((it) => it.clipId));
      return;
    }

    const filePaths = extractDroppedFilePaths(e.dataTransfer);
    if (filePaths.length === 0) return;

    const added = await importMediaPaths({ filePaths, folderId: null, projectFilePath, dispatch });
    const items = buildBatchItemsFromAssets(added, Date.now());
    if (items.length === 0) return;

    dispatch({ type: 'placeClipsBatch', targetTrackId: track.id, startTicks, items, overwrite });
    selectClips(items.map((it) => it.clipId));
  };

  return (
    <>
      {project.tracks.map((track, trackIdx) => {
        const nextTrack = project.tracks[trackIdx + 1];
        const isSeam = track.kind === 'video' && nextTrack?.kind === 'audio';
        const trackHeight = track.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
        return (
          <React.Fragment key={track.id}>
            <div
              data-lane-bg="true"
              data-track-id={track.id}
              className={styles.lane}
              style={{ height: trackHeight }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => void handleDropOnLane(e, track)}
            >
              {selectedGap?.trackId === track.id && (
                <div
                  className={overlayStyles.gapHighlight}
                  style={{
                    left: ticksToPx(selectedGap.startTicks, pxPerSec),
                    width: Math.max(
                      8,
                      ticksToPx(selectedGap.endTicks - selectedGap.startTicks, pxPerSec)
                    ),
                  }}
                >
                  <span className={overlayStyles.gapLabel}>Gap • Del to close</span>
                </div>
              )}
              {track.clips.map((clip) => {
                const clipLeftPx = ticksToPx(clip.timelineStartTicks, pxPerSec);
                const clipRightPx = clipLeftPx + Math.max(8, ticksToPx(clip.durationTicks, pxPerSec));
                const isSelected = selectedClipIds.includes(clip.id);
                const isMoving = groupDragPreview?.movingClipIds.has(clip.id) ?? false;
                if (!isSelected && !isMoving && (clipRightPx < viewport.startPx || clipLeftPx > viewport.endPx)) {
                  return null;
                }
                const dragOffset =
                  isMoving && groupDragPreview
                    ? {
                        dxPx: groupDragPreview.dxPx,
                        dyPx: groupDragPreview.dyByClipId.get(clip.id) ?? 0,
                        overwrite: groupDragPreview.overwrite,
                      }
                    : null;
                return (
                  <TimelineClipItem
                    key={clip.id}
                    clip={clip}
                    trackKind={track.kind}
                    trackLocked={track.locked}
                    trackIndex={trackIdx}
                    trackHeightPx={trackHeight}
                    pxPerSec={pxPerSec}
                    fps={project.sequence.fps}
                    isSelected={selectedClipIds.includes(clip.id)}
                    activeTool={activeTool}
                    viewportStartPx={viewport.startPx}
                    viewportEndPx={viewport.endPx}
                    dragOffset={dragOffset}
                    setGroupDragPreview={setGroupDragPreview}
                    onContextMenuClip={(e, targetClip, kind) => {
                      if (!track.locked) {
                        onOpenClipMenu(e, targetClip, kind);
                      }
                    }}
                  />
                );
              })}
              {track.transitions.map((tr) => (
                <TransitionPill
                  key={tr.id}
                  transition={tr}
                  track={track}
                  pxPerSec={pxPerSec}
                  fps={project.sequence.fps}
                  isSelected={selectedTransitionId === tr.id}
                  onSelect={onSelectTransition}
                />
              ))}
              <CutSeamGhostBoxes
                track={track}
                pxPerSec={pxPerSec}
                fps={project.sequence.fps}
                onCreatedTransition={onSelectTransition}
              />
            </div>
            {isSeam && <div className={styles.seamBar} data-lane-bg="true" />}
          </React.Fragment>
        );
      })}
    </>
  );
}
