import React from 'react';
import { DEFAULT_GRADE, TimelineClip } from '../../contracts';
import { CollapsibleSection, useEditorStore } from '../../shared';
import { ShotMatcherPanel } from '../shot-matcher';
import { GradeClipboardSection } from './GradeClipboardSection';
import { GradeControlsSection } from './GradeControlsSection';
import { VideoScopeCard } from './VideoScopeCard';
import styles from './InspectorPanel.module.css';

interface TabProps {
  readonly clip: TimelineClip;
}

export function ShotMatcherTab({ clip }: TabProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);

  return (
    <>
      <VideoScopeCard />
      <ShotMatcherPanel clip={clip} />
      <CollapsibleSection
        title="Fine-Tune Grade (Live Retouch)"
        rightSlot={
          <button
            type="button"
            className={styles.linkJumpBtn}
            onClick={() =>
              dispatch({
                type: 'updateClipParams',
                clipId: clip.id,
                params: { grade: { ...DEFAULT_GRADE } },
              })
            }
            title="Reset clip color grade to neutral"
          >
            Reset
          </button>
        }
      >
        <GradeControlsSection clip={clip} embedded />
      </CollapsibleSection>
      <GradeClipboardSection clip={clip} />
    </>
  );
}
