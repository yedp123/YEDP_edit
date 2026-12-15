import React, { useEffect, useState } from 'react';
import {
  PanelErrorBoundary,
  ResizableSplitter,
  registerAudioCleanupHandler,
  registerSeamFinderHandler,
  useEditorStore,
} from '../shared';
import { VuMeter, requestClipAudioCleanup } from '../systems/audio-engine';
import { InspectorPanel } from '../systems/inspector';
import { transportClock } from '../systems/playback-engine';
import { ProjectAssetsPanel } from '../systems/project-assets';
import { findSeamlessCutForPair } from '../systems/shot-matcher';
import { TimelinePanel } from '../systems/timeline-ui';
import { ViewerPanel } from '../systems/viewer-compositor';
import styles from './App.module.css';
import { AutosaveRecoveryModal } from './AutosaveRecoveryModal';
import { createGlobalShortcutHandler } from './globalShortcuts';
import { TopBar } from './TopBar';
import { useAutosaveRecovery } from './useAutosaveRecovery';

registerSeamFinderHandler(findSeamlessCutForPair);
registerAudioCleanupHandler(requestClipAudioCleanup);

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function App(): React.ReactElement {
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const newProject = useEditorStore((s) => s.newProject);

  const [leftWidth, setLeftWidth] = useState(245);
  const [rightWidth, setRightWidth] = useState(285);
  const [timelineHeight, setTimelineHeight] = useState(265);
  const maxTimelineHeight =
    typeof window !== 'undefined' ? Math.max(480, window.innerHeight - 130) : 900;
  const effectiveTimelineHeight = clamp(timelineHeight, 170, maxTimelineHeight);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const { recoverySnapshot, restoreRecovery, discardRecovery } = useAutosaveRecovery();

  useEffect(() => {
    const onKeyDown = createGlobalShortcutHandler({
      undo,
      redo,
      newProject,
      onOpenCommandPalette: () => setShowCommandPalette(true),
      onOpenShortcuts: () => setShowShortcuts(true),
    });
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, newProject]);

  return (
    <div
      className={styles.app}
      style={{ gridTemplateRows: `58px 1fr 4px ${effectiveTimelineHeight}px` }}
    >
      <TopBar
        showCommandPalette={showCommandPalette}
        showShortcuts={showShortcuts}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        onCloseCommandPalette={() => setShowCommandPalette(false)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onCloseShortcuts={() => setShowShortcuts(false)}
      />

      <main
        className={styles.main}
        style={{ gridTemplateColumns: `${leftWidth}px 4px minmax(420px, 1fr) 4px ${rightWidth}px` }}
      >
        <PanelErrorBoundary systemName="Project Assets">
          <ProjectAssetsPanel />
        </PanelErrorBoundary>

        <ResizableSplitter
          orientation="vertical"
          ariaLabel="Resize Project panel"
          onDelta={(dx) => setLeftWidth((w) => clamp(w + dx, 180, 420))}
        />

        <PanelErrorBoundary systemName="Viewer">
          <ViewerPanel />
        </PanelErrorBoundary>

        <ResizableSplitter
          orientation="vertical"
          ariaLabel="Resize Inspector panel"
          onDelta={(dx) => setRightWidth((w) => clamp(w - dx, 230, 440))}
        />

        <PanelErrorBoundary systemName="Inspector">
          <InspectorPanel />
        </PanelErrorBoundary>
      </main>

      <ResizableSplitter
        orientation="horizontal"
        ariaLabel="Resize Timeline"
        onDelta={(dy) => setTimelineHeight((h) => clamp(h - dy, 170, maxTimelineHeight))}
      />

      <PanelErrorBoundary systemName="Timeline">
        <TimelinePanel
          vuMeterSlot={
            <PanelErrorBoundary systemName="VU Meter">
              <VuMeter transport={transportClock} />
            </PanelErrorBoundary>
          }
        />
      </PanelErrorBoundary>

      <AutosaveRecoveryModal
        snapshot={recoverySnapshot}
        onRestore={restoreRecovery}
        onDiscard={discardRecovery}
      />
    </div>
  );
}
