import React, { useMemo } from 'react';
import {
  AnimatablePropertyKey,
  DEFAULT_AUDIO_PARAMS,
  DEFAULT_COLOR_KEY,
  DEFAULT_CROP,
  DEFAULT_GRADE,
  DEFAULT_MASK,
  DEFAULT_TRANSFORM,
  WorkflowTab,
} from '../../contracts';
import { PanelErrorBoundary, useEditorStore } from '../../shared';
import { requestClipAudioCleanup } from '../audio-engine';
import { findClipLocation } from '../core';
import { ColorTab } from './ColorTab';
import { CompositionTab } from './CompositionTab';
import styles from './InspectorPanel.module.css';
import { ShotMatcherTab } from './ShotMatcherTab';
import { SoundEditTab } from './SoundEditTab';

const TAB_TITLES: Record<WorkflowTab, string> = {
  composition: 'Properties',
  'shot-matcher': 'Shot Matcher',
  color: 'Color',
};

export function InspectorPanel(): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const activeTab = useEditorStore((s) => s.activeTab);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);

  const primaryLocation = useMemo(() => {
    const id = selectedClipIds[0];
    if (!id) return null;
    return findClipLocation(project, id);
  }, [project, selectedClipIds]);

  const isSoundMode = primaryLocation?.track.kind === 'audio';
  const selectedClip = primaryLocation?.clip ?? null;
  const headerTitle = isSoundMode ? 'Sound Properties' : TAB_TITLES[activeTab];

  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const clearKfProps = (clipId: string, props: readonly AnimatablePropertyKey[]): void => {
    for (const p of props) {
      previewCommand({ type: 'clearPropertyKeyframes', clipId, property: p });
    }
  };

  const handleResetTab = (): void => {
    if (!selectedClip) return;
    if (isSoundMode) {
      requestClipAudioCleanup(
        selectedClip,
        undefined,
        projectFilePath,
        DEFAULT_AUDIO_PARAMS,
        () => {}
      );
      beginTransaction();
      clearKfProps(selectedClip.id, ['audio.volumeDb']);
      previewCommand({
        type: 'updateClipParams',
        clipId: selectedClip.id,
        params: { audio: { ...DEFAULT_AUDIO_PARAMS } },
      });
      commitTransaction();
      return;
    }

    if (activeTab === 'composition') {
      useEditorStore.getState().setEyedropperClipId(null);
      beginTransaction();
      clearKfProps(selectedClip.id, [
        'opacity',
        'transform.positionX',
        'transform.positionY',
        'transform.scaleX',
        'transform.scaleY',
        'transform.rotationDeg',
        'crop.left',
        'crop.top',
        'crop.right',
        'crop.bottom',
      ]);
      previewCommand({ type: 'setClipMasks', clipId: selectedClip.id, masks: [] });
      previewCommand({
        type: 'updateClipParams',
        clipId: selectedClip.id,
        params: {
          opacity: 100,
          blendMode: 'normal',
          transform: { ...DEFAULT_TRANSFORM },
          crop: { ...DEFAULT_CROP },
          mask: { ...DEFAULT_MASK, points: [] },
          colorKey: { ...DEFAULT_COLOR_KEY },
        },
      });
      commitTransaction();
    } else if (activeTab === 'color' || activeTab === 'shot-matcher') {
      beginTransaction();
      clearKfProps(selectedClip.id, [
        'grade.exposure',
        'grade.contrast',
        'grade.saturation',
        'grade.temperature',
      ]);
      previewCommand({
        type: 'updateClipParams',
        clipId: selectedClip.id,
        params: { grade: { ...DEFAULT_GRADE } },
      });
      commitTransaction();
    }
  };

  return (
    <aside className={styles.panel}>
      <div className={styles.header}>
        <span>{headerTitle}</span>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.iconBtn}
            title={`Reset ${headerTitle}`}
            onClick={handleResetTab}
            disabled={!selectedClip}
          >
            ↺
          </button>
        </div>
      </div>

      <div className={styles.content}>
        {!selectedClip ? (
          <div className={styles.empty}>
            Select a video or audio clip on the timeline to inspect and edit its {headerTitle}{' '}
            settings.
          </div>
        ) : isSoundMode ? (
          <PanelErrorBoundary systemName="Sound Properties">
            <SoundEditTab clip={selectedClip} />
          </PanelErrorBoundary>
        ) : activeTab === 'composition' ? (
          <PanelErrorBoundary systemName="Properties">
            <CompositionTab clip={selectedClip} />
          </PanelErrorBoundary>
        ) : activeTab === 'shot-matcher' ? (
          <PanelErrorBoundary systemName="Shot Matcher">
            <ShotMatcherTab clip={selectedClip} />
          </PanelErrorBoundary>
        ) : (
          <PanelErrorBoundary systemName="Color">
            <ColorTab clip={selectedClip} />
          </PanelErrorBoundary>
        )}
      </div>
    </aside>
  );
}
