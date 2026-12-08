import { ProjectState } from '../../contracts';
import { EditorCommand, reduceEditorCommand } from './commands';

export interface HistorySnapshot {
  readonly state: ProjectState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly isDirty: boolean;
  readonly isInTransaction: boolean;
  readonly undoCount: number;
  readonly redoCount: number;
}

export type HistoryListener = (snapshot: HistorySnapshot) => void;

function statesAreIdentical(a: ProjectState, b: ProjectState, cachedBJson?: string | null): boolean {
  if (a === b) return true;
  const bJson = cachedBJson ?? JSON.stringify(b);
  return JSON.stringify(a) === bJson;
}

/**
 * Deterministic Undo/Redo manager with slider drag transaction coalescing
 * (`beginTransaction` -> `previewCommand` x N -> `commitTransaction` = 1 Undo step)
 * and O(1) cached dirty-state snapshots so high-frequency previews and silent
 * background metadata updates never run full-project JSON serialization loops.
 */
export class CommandHistory {
  private past: ProjectState[] = [];
  private future: ProjectState[] = [];
  private currentState: ProjectState;
  private savedState: ProjectState;
  private savedStateJson: string | null = null;
  private dirtyFlag = false;
  private transactionBaseState: ProjectState | null = null;
  private readonly maxHistory: number;
  private readonly listeners = new Set<HistoryListener>();

  constructor(initialState: ProjectState, maxHistory = 200) {
    this.currentState = initialState;
    this.savedState = initialState;
    this.maxHistory = Math.max(1, maxHistory);
  }

  private getSavedJson(): string {
    if (this.savedStateJson === null) {
      this.savedStateJson = JSON.stringify(this.savedState);
    }
    return this.savedStateJson;
  }

  private recomputeDirty(): void {
    if (this.currentState === this.savedState) {
      this.dirtyFlag = false;
      return;
    }
    this.dirtyFlag = !statesAreIdentical(this.currentState, this.savedState, this.getSavedJson());
  }

  get state(): ProjectState {
    return this.currentState;
  }

  get canUndo(): boolean {
    return this.transactionBaseState !== null || this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.transactionBaseState === null && this.future.length > 0;
  }

  get isInTransaction(): boolean {
    return this.transactionBaseState !== null;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  get isDirty(): boolean {
    return this.dirtyFlag;
  }

  getSnapshot(): HistorySnapshot {
    return {
      state: this.currentState,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      isDirty: this.dirtyFlag,
      isInTransaction: this.isInTransaction,
      undoCount: this.past.length,
      redoCount: this.future.length,
    };
  }

  subscribe(listener: HistoryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private pushUndoState(base: ProjectState): void {
    this.past.push(base);
    if (this.past.length > this.maxHistory) {
      this.past.shift();
    }
    this.future = [];
  }

  execute(cmd: EditorCommand): ProjectState {
    if (this.transactionBaseState !== null) {
      this.commitTransaction();
    }
    const next = reduceEditorCommand(this.currentState, cmd);
    if (statesAreIdentical(next, this.currentState)) {
      return this.currentState;
    }
    this.pushUndoState(this.currentState);
    this.currentState = next;
    this.recomputeDirty();
    this.notify();
    return this.currentState;
  }

  beginTransaction(): void {
    if (this.transactionBaseState === null) {
      this.transactionBaseState = this.currentState;
      this.notify();
    }
  }

  previewCommand(cmd: EditorCommand): ProjectState {
    if (this.transactionBaseState === null) {
      this.transactionBaseState = this.currentState;
    }
    const next = reduceEditorCommand(this.currentState, cmd);
    if (next !== this.currentState) {
      this.currentState = next;
      this.dirtyFlag = this.currentState !== this.savedState;
      this.notify();
    }
    return this.currentState;
  }

  commitTransaction(finalCmd?: EditorCommand): ProjectState {
    if (this.transactionBaseState === null) {
      return finalCmd ? this.execute(finalCmd) : this.currentState;
    }
    if (finalCmd) {
      this.currentState = reduceEditorCommand(this.currentState, finalCmd);
    }
    const base = this.transactionBaseState;
    this.transactionBaseState = null;

    if (!statesAreIdentical(this.currentState, base)) {
      this.pushUndoState(base);
    } else {
      this.currentState = base;
    }
    this.recomputeDirty();
    this.notify();
    return this.currentState;
  }

  cancelTransaction(): ProjectState {
    if (this.transactionBaseState !== null) {
      this.currentState = this.transactionBaseState;
      this.transactionBaseState = null;
      this.recomputeDirty();
      this.notify();
    }
    return this.currentState;
  }

  undo(): ProjectState {
    if (this.transactionBaseState !== null) {
      return this.cancelTransaction();
    }
    const previous = this.past.pop();
    if (!previous) return this.currentState;

    this.future.push(this.currentState);
    this.currentState = previous;
    this.recomputeDirty();
    this.notify();
    return this.currentState;
  }

  redo(): ProjectState {
    if (this.transactionBaseState !== null) return this.currentState;
    const next = this.future.pop();
    if (!next) return this.currentState;

    this.past.push(this.currentState);
    this.currentState = next;
    this.recomputeDirty();
    this.notify();
    return this.currentState;
  }

  markSaved(): void {
    if (this.transactionBaseState !== null) {
      this.commitTransaction();
    }
    this.savedState = this.currentState;
    this.savedStateJson = null;
    this.dirtyFlag = false;
    this.notify();
  }

  applySilentMetadata(cmd: EditorCommand): ProjectState {
    const next = reduceEditorCommand(this.currentState, cmd);
    if (next === this.currentState) return this.currentState;
    if (!this.dirtyFlag && this.currentState === this.savedState) {
      this.currentState = next;
      this.savedState = next;
      this.savedStateJson = null;
    } else {
      this.currentState = next;
      const updatedSaved = reduceEditorCommand(this.savedState, cmd);
      if (updatedSaved !== this.savedState) {
        this.savedState = updatedSaved;
        this.savedStateJson = null;
      }
    }
    if (this.transactionBaseState !== null) {
      this.transactionBaseState = reduceEditorCommand(this.transactionBaseState, cmd);
    }
    this.notify();
    return this.currentState;
  }

  markDirtyFromRecovery(): void {
    this.savedState = {
      ...this.currentState,
      updatedAtIso: '__unsaved_recovery__',
    };
    this.savedStateJson = null;
    this.dirtyFlag = true;
    this.notify();
  }

  reset(newState: ProjectState): void {
    this.past = [];
    this.future = [];
    this.transactionBaseState = null;
    this.currentState = newState;
    this.savedState = newState;
    this.savedStateJson = null;
    this.dirtyFlag = false;
    this.notify();
  }
}
