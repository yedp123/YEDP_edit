import React, { useState } from 'react';
import {
  DEFAULT_TRACK_HEIGHT_PX,
  MAX_TRACK_HEIGHT_PX,
  MIN_TRACK_HEIGHT_PX,
  TimelineTrack,
  TrackKind,
} from '../../contracts';
import { useEditorStore } from '../../shared';
import styles from './TrackLabels.module.css';

interface TrackLabelsProps {
  readonly tracks: readonly TimelineTrack[];
  readonly scrollRef: React.RefObject<HTMLDivElement | null>;
  readonly onScroll: () => void;
}

const EXPANDED_AUDIO_HEIGHT_PX = 112;

function nextUniqueTrackName(tracks: readonly TimelineTrack[], kind: TrackKind): string {
  const prefix = kind === 'video' ? 'VIDEO' : 'AUDIO';
  const existing = new Set(tracks.filter((t) => t.kind === kind).map((t) => t.name.trim().toUpperCase()));
  let n = 1;
  while (existing.has(`${prefix} ${String(n).padStart(2, '0')}`)) n += 1;
  return `${prefix} ${String(n).padStart(2, '0')}`;
}

export function TrackLabels({
  tracks,
  scrollRef,
  onScroll,
}: TrackLabelsProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectClips = useEditorStore((s) => s.selectClips);
  const targetVideoTrackId = useEditorStore((s) => s.targetVideoTrackId);
  const targetAudioTrackId = useEditorStore((s) => s.targetAudioTrackId);
  const setTargetTrack = useEditorStore((s) => s.setTargetTrack);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const videoCount = tracks.filter((t) => t.kind === 'video').length;
  const audioCount = tracks.filter((t) => t.kind === 'audio').length;

  const handleAddTrack = (kind: TrackKind): void => {
    const count = kind === 'video' ? videoCount : audioCount;
    dispatch({
      type: 'addTrack',
      trackId: `track-${kind[0]}${count + 1}-${Date.now()}`,
      name: nextUniqueTrackName(tracks, kind),
      kind,
    });
  };

  const commitRenameTrack = (trackId: string): void => {
    const trimmed = draftName.trim();
    if (trimmed) {
      dispatch({ type: 'updateTrackFlags', trackId, name: trimmed });
    }
    setEditingTrackId(null);
  };

  const toggleExpandTrack = (track: TimelineTrack): void => {
    const current = track.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const next = current >= 84 ? DEFAULT_TRACK_HEIGHT_PX : EXPANDED_AUDIO_HEIGHT_PX;
    dispatch({ type: 'setTrackHeight', trackId: track.id, heightPx: next });
  };

  const startResize = (e: React.PointerEvent<HTMLDivElement>, track: TimelineTrack): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const origHeight = track.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let started = false;

    const onMove = (mv: PointerEvent): void => {
      const dy = mv.clientY - startY;
      if (!started && Math.abs(dy) < 2) return;
      if (!started) {
        started = true;
        beginTransaction();
      }
      const nextHeight = Math.max(
        MIN_TRACK_HEIGHT_PX,
        Math.min(MAX_TRACK_HEIGHT_PX, Math.round(origHeight + dy))
      );
      previewCommand({ type: 'setTrackHeight', trackId: track.id, heightPx: nextHeight });
    };

    const onUp = (up: PointerEvent): void => {
      if (target.hasPointerCapture(up.pointerId)) {
        target.releasePointerCapture(up.pointerId);
      }
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      if (started) {
        commitTransaction();
      }
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <div ref={scrollRef} className={styles.trackLabels} onScroll={onScroll}>
      <div className={styles.rulerSpacer}>
        <button
          type="button"
          className={styles.addTrackBtn}
          title="Add Video Track (top)"
          onClick={(e) => {
            e.currentTarget.blur();
            handleAddTrack('video');
          }}
        >
          +V
        </button>
        <button
          type="button"
          className={styles.addTrackBtn}
          title="Add Audio Track (bottom)"
          onClick={(e) => {
            e.currentTarget.blur();
            handleAddTrack('audio');
          }}
        >
          +A
        </button>
      </div>
      {tracks.map((track, idx) => {
        const nextTrack = tracks[idx + 1];
        const isSeam = track.kind === 'video' && nextTrack?.kind === 'audio';
        const canRemove =
          !track.locked && (track.kind === 'video' ? videoCount > 1 : audioCount > 1);
        const trackHeight = track.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
        const isExpanded = trackHeight >= 84;
        const isTargeted =
          track.kind === 'video'
            ? targetVideoTrackId === track.id
            : targetAudioTrackId === track.id;
        return (
          <React.Fragment key={track.id}>
            <div
              className={`${styles.trackLabel} ${isTargeted ? styles.trackLabelTarget : ''}`}
              style={{ height: trackHeight }}
              onClick={() => {
                if (editingTrackId !== track.id) {
                  setTargetTrack(track.kind, isTargeted ? null : track.id);
                }
              }}
              title={`${track.name} — Double-click name to rename • Click header to set Paste (Ctrl+V) target`}
            >
              {editingTrackId === track.id ? (
                <input
                  type="text"
                  autoFocus
                  className={styles.trackRenameInput}
                  value={draftName}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setDraftName(e.target.value)}
                  onBlur={() => commitRenameTrack(track.id)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter') commitRenameTrack(track.id);
                    else if (e.key === 'Escape') setEditingTrackId(null);
                  }}
                />
              ) : (
                <span
                  className={styles.trackName}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingTrackId(track.id);
                    setDraftName(track.name);
                  }}
                >
                  {track.name}
                </span>
              )}
              <div className={styles.trackBtns}>
                {track.kind === 'video' ? (
                  <button
                    type="button"
                    className={`${styles.flagBtn} ${!track.visible ? styles.flagOff : ''}`}
                    title={track.visible ? 'Hide Track' : 'Show Track'}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      dispatch({ type: 'updateTrackFlags', trackId: track.id, visible: !track.visible });
                    }}
                  >
                    👁
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`${styles.flagBtn} ${isExpanded ? styles.flagAccent : ''}`}
                      title={isExpanded ? 'Collapse Audio Track Height' : 'Expand Audio Track Height'}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        toggleExpandTrack(track);
                      }}
                    >
                      ↕
                    </button>
                    <button
                      type="button"
                      className={`${styles.flagBtn} ${track.muted ? styles.flagWarn : ''}`}
                      title={track.muted ? 'Unmute Track' : 'Mute Track'}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        dispatch({ type: 'updateTrackFlags', trackId: track.id, muted: !track.muted });
                      }}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      className={`${styles.flagBtn} ${track.solo ? styles.flagAccent : ''}`}
                      title={track.solo ? 'Unsolo Track' : 'Solo Track'}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        dispatch({ type: 'updateTrackFlags', trackId: track.id, solo: !track.solo });
                      }}
                    >
                      S
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={`${styles.flagBtn} ${track.locked ? styles.flagWarn : ''}`}
                  title={track.locked ? 'Unlock Track' : 'Lock Track'}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    dispatch({ type: 'updateTrackFlags', trackId: track.id, locked: !track.locked });
                  }}
                >
                  🔒
                </button>
                <button
                  type="button"
                  className={`${styles.flagBtn} ${!canRemove ? styles.flagOff : ''}`}
                  disabled={!canRemove}
                  title={
                    track.locked
                      ? 'Unlock track before deleting'
                      : canRemove
                        ? 'Delete Track'
                        : 'Cannot delete last track of this type'
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    const removedClipSet = new Set(track.clips.map((c) => c.id));
                    if (selectedClipIds.some((id) => removedClipSet.has(id))) {
                      selectClips(selectedClipIds.filter((id) => !removedClipSet.has(id)));
                    }
                    if (isTargeted) {
                      setTargetTrack(track.kind, null);
                    }
                    dispatch({ type: 'removeTrack', trackId: track.id });
                  }}
                >
                  ×
                </button>
              </div>
              <div
                className={styles.trackResizeHandle}
                title="Drag to resize track height • Double-click to expand/collapse"
                onPointerDown={(e) => startResize(e, track)}
                onDoubleClick={() => toggleExpandTrack(track)}
              />
            </div>
            {isSeam && <div className={styles.seamBar} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}
