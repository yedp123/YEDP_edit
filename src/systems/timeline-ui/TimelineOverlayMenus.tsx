import React from 'react';
import { ProjectState, TimelineClip, TrackKind } from '../../contracts';
import { EditorCommand } from '../core';
import { ClipContextMenu } from './ClipContextMenu';
import { TransitionPickerPopover } from './TransitionPickerPopover';
import { dedupeLinkedClips } from './timelineLinkHelpers';
import { splitTimelineAtPlayhead } from './useTimelineShortcutsAndZoom';

interface TimelineOverlayMenusProps {
  readonly project: ProjectState;
  readonly selectedClipIds: readonly string[];
  readonly selectedTransitionId: string | null;
  readonly linkEnabled: boolean;
  readonly clipMenu: {
    readonly x: number;
    readonly y: number;
    readonly clip: TimelineClip;
    readonly trackKind: TrackKind;
  } | null;
  readonly transitionPicker: {
    readonly transitionId: string;
    readonly x: number;
    readonly y: number;
  } | null;
  readonly selectClips: (ids: readonly string[]) => void;
  readonly setSelectedTransitionId: (id: string | null) => void;
  readonly onCloseClipMenu: () => void;
  readonly onCloseTransitionPicker: () => void;
  readonly dispatch: (cmd: EditorCommand) => void;
}

export function TimelineOverlayMenus(props: TimelineOverlayMenusProps): React.ReactElement {
  const {
    project,
    selectedClipIds,
    selectedTransitionId,
    linkEnabled,
    clipMenu,
    transitionPicker,
    selectClips,
    setSelectedTransitionId,
    onCloseClipMenu,
    onCloseTransitionPicker,
    dispatch,
  } = props;

  let activeTrNode: React.ReactNode = null;
  if (transitionPicker) {
    for (const trk of project.tracks) {
      const trObj = trk.transitions.find((t) => t.id === transitionPicker.transitionId);
      if (trObj) {
        activeTrNode = (
          <TransitionPickerPopover
            transition={trObj}
            trackKind={trk.kind}
            x={transitionPicker.x}
            y={transitionPicker.y}
            fps={project.sequence.fps}
            onUpdate={(patch) =>
              dispatch({ type: 'updateTransition', transitionId: trObj.id, ...patch })
            }
            onDelete={() => {
              dispatch({ type: 'removeTransition', transitionId: trObj.id });
              if (selectedTransitionId === trObj.id) setSelectedTransitionId(null);
            }}
            onClose={onCloseTransitionPicker}
          />
        );
        break;
      }
    }
  }

  return (
    <>
      {clipMenu && (
        <ClipContextMenu
          x={clipMenu.x}
          y={clipMenu.y}
          clip={clipMenu.clip}
          trackKind={clipMenu.trackKind}
          onSplitAtPlayhead={() =>
            splitTimelineAtPlayhead({ project, selectedClipIds, linkEnabled, dispatch })
          }
          onDelete={(ripple) => {
            const selectedClips = project.tracks.flatMap((t) =>
              t.clips.filter((c) => selectedClipIds.includes(c.id))
            );
            for (const c of dedupeLinkedClips(selectedClips, linkEnabled)) {
              dispatch({
                type: ripple ? 'rippleDeleteClip' : 'deleteClip',
                clipId: c.id,
                deleteLinked: linkEnabled,
              });
            }
            selectClips([]);
          }}
          onClose={onCloseClipMenu}
        />
      )}
      {activeTrNode}
    </>
  );
}
