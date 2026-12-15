import { create } from 'zustand';
import { GradeParams, ProjectState, Ticks, WorkflowTab } from '../contracts';
import {
  CommandHistory,
  EditorCommand,
  HistorySnapshot,
  createEmptyProject,
} from '../systems/core';
import { verifyAndHealProjectProxies } from './proxyHealService';

export type TimelineTool = 'select' | 'blade' | 'trim' | 'ripple' | 'slip';
export type ViewerMode = 'program' | 'source';
export type ComparisonMode = 'split-wipe' | 'before-after' | 'side-by-side' | 'off';

export interface EditorStoreState {
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isDirty: boolean;
  readonly selectedAssetId: string | null;
  readonly selectedClipIds: readonly string[];
  readonly activeTab: WorkflowTab;
  readonly activeTool: TimelineTool;
  readonly viewerMode: ViewerMode;
  readonly previewAssetId: string | null;
  readonly proxyEnabled: boolean;
  readonly snapEnabled: boolean;
  readonly linkEnabled: boolean;
  readonly timelineZoom: number;
  readonly targetVideoTrackId: string | null;
  readonly targetAudioTrackId: string | null;
  readonly copiedGrade: GradeParams | null;
  readonly comparisonMode: ComparisonMode;
  readonly wipePosition: number;
  readonly eyedropperClipId: string | null;
  readonly selectedMaskId: string | null;
  readonly revealAssetRequest: { readonly assetId: string; readonly nonce: number } | null;
  readonly sourceMarksByAsset: Record<
    string,
    { readonly inTicks: Ticks | null; readonly outTicks: Ticks | null }
  >;
  readonly dispatch: (cmd: EditorCommand) => void;
  readonly dispatchSilentMetadata: (cmd: EditorCommand) => void;
  readonly beginTransaction: () => void;
  readonly previewCommand: (cmd: EditorCommand) => void;
  readonly commitTransaction: () => void;
  readonly cancelTransaction: () => void;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly markSaved: () => void;
  readonly markDirtyRecovery: () => void;
  readonly setProjectFilePath: (filePath: string | null) => void;
  readonly loadProjectState: (project: ProjectState, filePath: string | null) => void;
  readonly newProject: () => void;
  readonly selectAsset: (assetId: string | null) => void;
  readonly selectClips: (clipIds: readonly string[]) => void;
  readonly setActiveTab: (tab: WorkflowTab) => void;
  readonly setActiveTool: (tool: TimelineTool) => void;
  readonly openAssetPreview: (assetId: string) => void;
  readonly setViewerMode: (mode: ViewerMode) => void;
  readonly toggleProxy: () => void;
  readonly toggleSnap: () => void;
  readonly toggleLink: () => void;
  readonly setTimelineZoom: (zoom: number) => void;
  readonly setTargetTrack: (kind: 'video' | 'audio', trackId: string | null) => void;
  readonly setCopiedGrade: (grade: GradeParams) => void;
  readonly setComparisonMode: (mode: ComparisonMode) => void;
  readonly setWipePosition: (pos: number) => void;
  readonly setEyedropperClipId: (clipId: string | null) => void;
  readonly setSelectedMaskId: (maskId: string | null) => void;
  readonly requestRevealAsset: (assetId: string) => void;
  readonly setSourceAssetMark: (
    assetId: string,
    patch: { readonly inTicks?: Ticks | null; readonly outTicks?: Ticks | null }
  ) => void;
}

const initialProject = createEmptyProject({ projectName: 'Untitled Project' });
let history = new CommandHistory(initialProject);

function syncFromHistory(snap: HistorySnapshot): Partial<EditorStoreState> {
  return {
    project: snap.state,
    canUndo: snap.canUndo,
    canRedo: snap.canRedo,
    isDirty: snap.isDirty,
  };
}

export const useEditorStore = create<EditorStoreState>((set) => {
  history.subscribe((snap) => {
    set(syncFromHistory(snap));
  });

  return {
    project: history.state,
    projectFilePath: null,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    isDirty: history.isDirty,
    selectedAssetId: null,
    selectedClipIds: [],
    activeTab: 'composition',
    activeTool: 'select',
    viewerMode: 'program',
    previewAssetId: null,
    proxyEnabled: true,
    snapEnabled: true,
    linkEnabled: true,
    timelineZoom: 45,
    targetVideoTrackId: null,
    targetAudioTrackId: null,
    copiedGrade: null,
    comparisonMode: 'split-wipe',
    wipePosition: 0.5,
    eyedropperClipId: null,
    selectedMaskId: null,
    revealAssetRequest: null,
    sourceMarksByAsset: {},

    dispatch: (cmd) => {
      history.execute(cmd);
    },
    dispatchSilentMetadata: (cmd) => {
      history.applySilentMetadata(cmd);
    },
    beginTransaction: () => {
      history.beginTransaction();
    },
    previewCommand: (cmd) => {
      history.previewCommand(cmd);
    },
    commitTransaction: () => {
      history.commitTransaction();
    },
    cancelTransaction: () => {
      history.cancelTransaction();
    },
    undo: () => {
      history.undo();
    },
    redo: () => {
      history.redo();
    },
    markSaved: () => {
      history.markSaved();
    },
    markDirtyRecovery: () => {
      history.markDirtyFromRecovery();
    },
    setProjectFilePath: (projectFilePath) => set({ projectFilePath }),
    loadProjectState: (project, projectFilePath) => {
      history = new CommandHistory(project);
      history.subscribe((snap) => set(syncFromHistory(snap)));
      set({
        ...syncFromHistory(history.getSnapshot()),
        projectFilePath,
        selectedAssetId: project.assets[0]?.id ?? null,
        selectedClipIds: [],
        viewerMode: 'program',
        previewAssetId: null,
        targetVideoTrackId: null,
        targetAudioTrackId: null,
        eyedropperClipId: null,
        selectedMaskId: null,
        sourceMarksByAsset: {},
      });
    },
    newProject: () => {
      const empty = createEmptyProject({ projectName: 'Untitled Project' });
      history = new CommandHistory(empty);
      history.subscribe((snap) => set(syncFromHistory(snap)));
      set({
        ...syncFromHistory(history.getSnapshot()),
        projectFilePath: null,
        selectedAssetId: null,
        selectedClipIds: [],
        viewerMode: 'program',
        previewAssetId: null,
        targetVideoTrackId: null,
        targetAudioTrackId: null,
        eyedropperClipId: null,
        selectedMaskId: null,
        sourceMarksByAsset: {},
      });
    },
    selectAsset: (assetId) => set({ selectedAssetId: assetId }),
    selectClips: (clipIds) =>
      set((s) => ({
        selectedClipIds: clipIds,
        selectedMaskId: s.selectedClipIds[0] === clipIds[0] ? s.selectedMaskId : null,
      })),
    setActiveTab: (activeTab) => set({ activeTab }),
    setActiveTool: (activeTool) => set({ activeTool }),
    openAssetPreview: (assetId) =>
      set({ viewerMode: 'source', previewAssetId: assetId, selectedAssetId: assetId }),
    setViewerMode: (viewerMode) => set({ viewerMode }),
    toggleProxy: () => {
      const next = !useEditorStore.getState().proxyEnabled;
      set({ proxyEnabled: next });
      if (next) {
        const st = useEditorStore.getState();
        void verifyAndHealProjectProxies(st.project, st.projectFilePath, true);
      }
    },
    toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
    toggleLink: () => set((s) => ({ linkEnabled: !s.linkEnabled })),
    setTimelineZoom: (timelineZoom) => set({ timelineZoom }),
    setTargetTrack: (kind, trackId) =>
      set(kind === 'video' ? { targetVideoTrackId: trackId } : { targetAudioTrackId: trackId }),
    setCopiedGrade: (copiedGrade) => set({ copiedGrade: { ...copiedGrade } }),
    setComparisonMode: (comparisonMode) => set({ comparisonMode }),
    setWipePosition: (pos) => set({ wipePosition: Math.max(0.02, Math.min(0.98, pos)) }),
    setEyedropperClipId: (eyedropperClipId) => set({ eyedropperClipId }),
    setSelectedMaskId: (selectedMaskId) => set({ selectedMaskId }),
    requestRevealAsset: (assetId) =>
      set((s) => ({
        revealAssetRequest: { assetId, nonce: (s.revealAssetRequest?.nonce ?? 0) + 1 },
      })),
    setSourceAssetMark: (assetId, patch) =>
      set((s) => {
        const prev = s.sourceMarksByAsset[assetId] ?? { inTicks: null, outTicks: null };
        return {
          sourceMarksByAsset: {
            ...s.sourceMarksByAsset,
            [assetId]: {
              inTicks: patch.inTicks !== undefined ? patch.inTicks : prev.inTicks,
              outTicks: patch.outTicks !== undefined ? patch.outTicks : prev.outTicks,
            },
          },
        };
      }),
  };
});
