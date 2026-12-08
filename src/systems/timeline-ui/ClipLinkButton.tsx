import React from 'react';
import { TimelineClip, TrackKind } from '../../contracts';
import { useEditorStore } from '../../shared';
import { findAlignedPartnerClip } from './timelineLinkHelpers';
import styles from './TimelineClipItem.module.css';

interface ClipLinkButtonProps {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
}

export function ClipLinkButton({ clip, trackKind }: ClipLinkButtonProps): React.ReactElement | null {
  const tracks = useEditorStore((s) => s.project.tracks);
  const dispatch = useEditorStore((s) => s.dispatch);

  const isLinked = clip.linkedClipId !== null;
  const alignedPartner = !isLinked ? findAlignedPartnerClip(tracks, clip, trackKind) : null;

  if (!isLinked && !alignedPartner) return null;

  return (
    <button
      type="button"
      className={`${styles.linkBtn} ${isLinked ? styles.linkBtnLinked : styles.linkBtnUnlinked}`}
      title={
        isLinked
          ? 'Linked — click to unlink this clip pair'
          : 'Unlinked — click to re-link with aligned clip'
      }
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        dispatch({
          type: 'setClipLink',
          clipId: clip.id,
          linkedClipId: isLinked ? null : alignedPartner!.id,
        });
      }}
    >
      {isLinked ? '🔗' : '⛓'}
    </button>
  );
}
