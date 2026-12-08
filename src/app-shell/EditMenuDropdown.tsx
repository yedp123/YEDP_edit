import React from 'react';
import {
  copyGradeFromStoreSelection,
  copySelectedClipsToClipboard,
  cutSelectedClipsToClipboard,
  duplicateSelectedClipsAtTail,
  freezeFrameAtPlayheadAction,
  hasTimelineClipboard,
  pasteClipboardClipsAt,
  pasteGradeToStoreSelection,
  useEditorStore,
} from '../shared';
import { transportClock } from '../systems/playback-engine';
import styles from './TopBar.module.css';

interface EditMenuDropdownProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onHoverSwitch: () => void;
  readonly onClose: () => void;
}

export function EditMenuDropdown({
  isOpen,
  onToggle,
  onHoverSwitch,
  onClose,
}: EditMenuDropdownProps): React.ReactElement {
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const copiedGrade = useEditorStore((s) => s.copiedGrade);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  return (
    <div className={styles.menuItem} onMouseEnter={onHoverSwitch}>
      <button type="button" onClick={onToggle}>
        Edit
      </button>
      {isOpen && (
        <div className={styles.dropdown}>
          <button
            type="button"
            disabled={!canUndo}
            onClick={() => {
              undo();
              onClose();
            }}
          >
            Undo (Ctrl+Z)
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={() => {
              redo();
              onClose();
            }}
          >
            Redo (Ctrl+Y)
          </button>
          <div className={styles.divider} />
          <button
            type="button"
            disabled={selectedClipIds.length === 0}
            onClick={() => {
              cutSelectedClipsToClipboard();
              onClose();
            }}
          >
            Cut Clip (Ctrl+X)
          </button>
          <button
            type="button"
            disabled={selectedClipIds.length === 0}
            onClick={() => {
              copySelectedClipsToClipboard();
              onClose();
            }}
          >
            Copy Clip (Ctrl+C)
          </button>
          <button
            type="button"
            disabled={!hasTimelineClipboard()}
            onClick={() => {
              pasteClipboardClipsAt(transportClock.getPlayheadTicks());
              onClose();
            }}
          >
            Paste Clip (Ctrl+V)
          </button>
          <button
            type="button"
            disabled={selectedClipIds.length === 0}
            onClick={() => {
              duplicateSelectedClipsAtTail();
              onClose();
            }}
          >
            Duplicate at Tail (Ctrl+D)
          </button>
          <button
            type="button"
            disabled={selectedClipIds.length === 0}
            onClick={() => {
              if (selectedClipIds[0]) {
                freezeFrameAtPlayheadAction(selectedClipIds[0], transportClock.getPlayheadTicks());
              }
              onClose();
            }}
          >
            ❄ Freeze Current Frame (Shift+F)
          </button>
          <div className={styles.divider} />
          <button
            type="button"
            disabled={selectedClipIds.length === 0}
            onClick={() => {
              copyGradeFromStoreSelection();
              onClose();
            }}
          >
            Copy Grade (Ctrl+Alt+C)
          </button>
          <button
            type="button"
            disabled={!copiedGrade || selectedClipIds.length === 0}
            onClick={() => {
              pasteGradeToStoreSelection();
              onClose();
            }}
          >
            Paste Grade (Ctrl+Alt+V)
          </button>
        </div>
      )}
    </div>
  );
}
