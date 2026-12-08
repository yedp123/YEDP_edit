import { create } from 'zustand';
import { useEditorStore } from '../shared';

export type PendingGuardedAction = () => Promise<void> | void;

interface UnsavedGuardState {
  readonly pendingAction: PendingGuardedAction | null;
  readonly noticeMessage: string | null;
  readonly setPendingAction: (action: PendingGuardedAction | null) => void;
  readonly setNoticeMessage: (msg: string | null) => void;
}

export const useUnsavedGuardStore = create<UnsavedGuardState>((set) => ({
  pendingAction: null,
  noticeMessage: null,
  setPendingAction: (pendingAction) => set({ pendingAction }),
  setNoticeMessage: (noticeMessage) => set({ noticeMessage }),
}));

export function requestGuardedAction(action: PendingGuardedAction): void {
  if (!useEditorStore.getState().isDirty) {
    void action();
    return;
  }
  useUnsavedGuardStore.getState().setPendingAction(action);
}

export function showAppNotice(message: string): void {
  useUnsavedGuardStore.getState().setNoticeMessage(message);
}
