import React, { useEffect, useRef, useState } from 'react';
import { TimelineClip, TrackKind } from '../../contracts';
import {
  copyGradeFromStoreSelection,
  copySelectedClipsToClipboard,
  duplicateSelectedClipsAtTail,
  freezeFrameAtPlayheadAction,
  pasteGradeToStoreSelection,
  useEditorStore,
} from '../../shared';
import { transportClock } from '../playback-engine';
import { ClipContextSubmenus } from './ClipContextSubmenus';
import { detectAndSplitSceneCuts } from './detectSceneCutsAction';
import {
  analyzeSeamlessCutPair,
  applySeamlessCutRecommendation,
  findAdjacentSeamPair,
} from './seamlessCutAction';
import { findAlignedPartnerClip } from './timelineLinkHelpers';
import styles from './TimelinePopovers.module.css';

interface ClipContextMenuProps {
  readonly x: number;
  readonly y: number;
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly onSplitAtPlayhead: () => void;
  readonly onDelete: (ripple: boolean) => void;
  readonly onClose: () => void;
}

export function ClipContextMenu({
  x,
  y,
  clip,
  trackKind,
  onSplitAtPlayhead,
  onDelete,
  onClose,
}: ClipContextMenuProps): React.ReactElement {
  const tracks = useEditorStore((s) => s.project.tracks);
  const project = useEditorStore((s) => s.project);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const copiedGrade = useEditorStore((s) => s.copiedGrade);
  const dispatch = useEditorStore((s) => s.dispatch);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [openSub, setOpenSub] = useState<'speed' | 'conform' | 'audio' | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const alignedPartner =
    clip.linkedClipId === null ? findAlignedPartnerClip(tracks, clip, trackKind) : null;
  const canToggleLink = clip.linkedClipId !== null || alignedPartner !== null;
  const clipTrack = tracks.find((t) => t.id === clip.trackId);
  const adjacentSeam =
    trackKind === 'video' && clipTrack && !clip.title && !clip.isAdjustment
      ? findAdjacentSeamPair(clipTrack, clip.id)
      : null;

  const left = Math.min(x, window.innerWidth - 224);
  const top = Math.min(y, window.innerHeight - 280);

  return (
    <div
      ref={menuRef}
      className={styles.contextMenu}
      style={{ left, top }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        type="button"
        onClick={() => {
          onSplitAtPlayhead();
          onClose();
        }}
      >
        <span>Split at Playhead</span>
        <span>S</span>
      </button>
      {trackKind === 'video' && (
        <button
          type="button"
          onClick={() => {
            freezeFrameAtPlayheadAction(clip.id, transportClock.getPlayheadTicks());
            onClose();
          }}
        >
          <span>❄ Freeze Current Frame</span>
          <span>Shift+F</span>
        </button>
      )}
      {trackKind === 'video' && !clip.title && !clip.isAdjustment && (
        <button
          type="button"
          onClick={() => {
            void detectAndSplitSceneCuts(clip);
            onClose();
          }}
        >
          <span>🎬 Detect Scene Cuts...</span>
          <span>AI/FF</span>
        </button>
      )}
      {adjacentSeam && (
        <button
          type="button"
          onClick={() => {
            void analyzeSeamlessCutPair(
              project,
              adjacentSeam.left,
              adjacentSeam.right,
              proxyEnabled
            ).then((rec) => {
              if (rec) applySeamlessCutRecommendation(rec);
            });
            onClose();
          }}
        >
          <span>✨ Find Seamless Cut Point</span>
          <span>Match</span>
        </button>
      )}
      <ClipContextSubmenus
        clip={clip}
        trackKind={trackKind}
        fps={project.sequence.fps}
        openSub={openSub}
        onOpenSub={setOpenSub}
        onClose={onClose}
      />
      {canToggleLink && (
        <button
          type="button"
          onClick={() => {
            dispatch({
              type: 'setClipLink',
              clipId: clip.id,
              linkedClipId: clip.linkedClipId !== null ? null : alignedPartner!.id,
            });
            onClose();
          }}
        >
          <span>{clip.linkedClipId !== null ? 'Unlink Audio / Video' : 'Re-Link Audio / Video'}</span>
          <span>🔗</span>
        </button>
      )}
      {clip.takes && clip.takes.length > 1 && (
        <>
          <div className={styles.contextDivider} />
          <button
            type="button"
            onClick={() => {
              const nextIdx = ((clip.activeTakeIndex ?? 0) + 1) % clip.takes!.length;
              dispatch({ type: 'switchClipTake', clipId: clip.id, takeIndex: nextIdx });
              onClose();
            }}
          >
            <span>
              Switch Take (v{(((clip.activeTakeIndex ?? 0) + 1) % clip.takes.length) + 1})
            </span>
            <span>]</span>
          </button>
        </>
      )}
      <div className={styles.contextDivider} />
      <button
        type="button"
        onClick={() => {
          copySelectedClipsToClipboard();
          onClose();
        }}
      >
        <span>Copy Clip</span>
        <span>Ctrl+C</span>
      </button>
      <button
        type="button"
        onClick={() => {
          duplicateSelectedClipsAtTail();
          onClose();
        }}
      >
        <span>Duplicate at Tail</span>
        <span>Ctrl+D</span>
      </button>
      {trackKind === 'video' && (
        <>
          <button
            type="button"
            onClick={() => {
              copyGradeFromStoreSelection();
              onClose();
            }}
          >
            <span>Copy Grade</span>
            <span>Ctrl+Alt+C</span>
          </button>
          <button
            type="button"
            disabled={!copiedGrade}
            onClick={() => {
              pasteGradeToStoreSelection();
              onClose();
            }}
          >
            <span>Paste Grade</span>
            <span>Ctrl+Alt+V</span>
          </button>
        </>
      )}
      <div className={styles.contextDivider} />
      <button
        type="button"
        className={styles.contextDanger}
        onClick={() => {
          onDelete(false);
          onClose();
        }}
      >
        <span>Delete</span>
        <span>Del</span>
      </button>
      <button
        type="button"
        className={styles.contextDanger}
        onClick={() => {
          onDelete(true);
          onClose();
        }}
      >
        <span>Ripple Delete</span>
        <span>Shift+Del</span>
      </button>
    </div>
  );
}
