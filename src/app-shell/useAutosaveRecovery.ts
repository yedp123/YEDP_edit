import { useEffect, useState } from 'react';
import { AutosaveSnapshot } from '../contracts';
import { useEditorStore } from '../shared';
import {
  deserializeProject,
  getProjectDirFromFilePath,
  resolveProjectPaths,
  serializeProject,
} from '../systems/core';

const AUTOSAVE_INTERVAL_MS = 60_000;

export function useAutosaveRecovery(): {
  readonly recoverySnapshot: AutosaveSnapshot | null;
  readonly restoreRecovery: () => void;
  readonly discardRecovery: () => void;
} {
  const [recoverySnapshot, setRecoverySnapshot] = useState<AutosaveSnapshot | null>(null);

  useEffect(() => {
    const bridge = window.yedpBridge;
    if (!bridge) return;

    let cancelled = false;
    void bridge.project
      .readAutosave()
      .then((snap) => {
        if (!cancelled && snap) {
          setRecoverySnapshot(snap);
        }
      })
      .catch(() => {});

    const timer = window.setInterval(() => {
      const state = useEditorStore.getState();
      if (!state.isDirty) return;
      const snapshot: AutosaveSnapshot = {
        projectJson: serializeProject(state.project),
        projectFilePath: state.projectFilePath,
        projectName: state.project.projectName,
        savedAtIso: new Date().toISOString(),
      };
      void bridge.project.writeAutosave(snapshot).catch(() => {});
    }, AUTOSAVE_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const restoreRecovery = (): void => {
    if (!recoverySnapshot) return;
    try {
      const rawProject = deserializeProject(recoverySnapshot.projectJson);
      const project = recoverySnapshot.projectFilePath
        ? resolveProjectPaths(rawProject, getProjectDirFromFilePath(recoverySnapshot.projectFilePath))
        : rawProject;
      const store = useEditorStore.getState();
      store.loadProjectState(project, recoverySnapshot.projectFilePath);
      // Keep recovered session marked dirty AND retain autosave until user saves or explicitly discards!
      store.markDirtyRecovery();
    } catch {
      void window.yedpBridge?.project.clearAutosave().catch(() => {});
    }
    setRecoverySnapshot(null);
  };

  const discardRecovery = (): void => {
    setRecoverySnapshot(null);
    void window.yedpBridge?.project.clearAutosave().catch(() => {});
  };

  return { recoverySnapshot, restoreRecovery, discardRecovery };
}
