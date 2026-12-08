import React, { useEffect, useRef, useState } from 'react';
import { TimelineClip } from '../../contracts';
import { useEditorStore } from '../../shared';
import styles from './ViewerInlineTitleEditor.module.css';

interface ViewerInlineTitleEditorProps {
  readonly clip: TimelineClip;
  readonly onClose: () => void;
}

export function ViewerInlineTitleEditor({
  clip,
  onClose,
}: ViewerInlineTitleEditorProps): React.ReactElement | null {
  const title = clip.title;
  const [text, setText] = useState(title?.text ?? '');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const finishedRef = useRef(false);

  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const cancelTransaction = useEditorStore((s) => s.cancelTransaction);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.focus();
      el.select();
    }
    return () => {
      if (!finishedRef.current) {
        commitTransaction();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!title) return null;

  const commitAndClose = (): void => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    commitTransaction();
    onClose();
  };

  const cancelAndClose = (): void => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    cancelTransaction();
    onClose();
  };

  const handleChange = (nextText: string): void => {
    setText(nextText);
    previewCommand({
      type: 'updateClipTitle',
      clipId: clip.id,
      patch: { text: nextText },
    });
  };

  return (
    <div
      className={styles.overlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          commitAndClose();
        }
      }}
    >
      <div className={styles.editorBox} onPointerDown={(e) => e.stopPropagation()}>
        <textarea
          ref={textareaRef}
          className={styles.textarea}
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelAndClose();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              commitAndClose();
            }
          }}
        />
        <div className={styles.hint}>
          <span>Ctrl+Enter or click outside to apply • Esc to cancel</span>
          <button type="button" className={styles.doneBtn} onClick={commitAndClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
