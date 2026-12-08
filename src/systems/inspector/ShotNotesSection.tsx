import React, { useEffect, useState } from 'react';
import { TimelineClip } from '../../contracts';
import { CollapsibleSection, useEditorStore } from '../../shared';
import { findAssetById } from '../core';
import styles from './InspectorPanel.module.css';

interface ShotNotesSectionProps {
  readonly clip: TimelineClip;
}

export function ShotNotesSection({ clip }: ShotNotesSectionProps): React.ReactElement | null {
  const project = useEditorStore((s) => s.project);
  const dispatch = useEditorStore((s) => s.dispatch);
  const asset = findAssetById(project, clip.assetId);
  const meta = asset?.generationMeta;

  const [notesDraft, setNotesDraft] = useState(meta?.notes ?? '');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setNotesDraft(meta?.notes ?? '');
    setCopied(false);
  }, [asset?.id, meta?.notes]);

  if (!asset) return null;

  const hasAiData = Boolean(meta?.prompt || meta?.negativePrompt || meta?.seed || meta?.model);
  const hasAny = hasAiData || Boolean(meta?.notes?.trim());

  const handleCopyPrompt = (): void => {
    if (!meta?.prompt) return;
    void navigator.clipboard?.writeText(meta.prompt).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const commitNotes = (): void => {
    if ((meta?.notes ?? '') === notesDraft) return;
    dispatch({ type: 'updateAssetNotes', assetId: asset.id, notes: notesDraft });
  };

  return (
    <CollapsibleSection
      title="Shot Notes & AI Prompt"
      defaultOpen={hasAiData}
      hasActiveEdits={hasAny}
    >
      {meta?.model && (
        <div className={styles.row}>
          <span>Model</span>
          <span className={styles.hint}>{meta.model}</span>
        </div>
      )}
      {meta?.seed && (
        <div className={styles.row}>
          <span>Seed</span>
          <span className={styles.hint}>{meta.seed}</span>
        </div>
      )}
      {meta?.prompt && (
        <>
          <div className={styles.hint} style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>
            {meta.prompt}
          </div>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={handleCopyPrompt}
            title="Copy embedded AI prompt to clipboard"
          >
            {copied ? '✓ Prompt Copied' : 'Copy Prompt'}
          </button>
        </>
      )}
      {meta?.negativePrompt && (
        <div className={styles.hint} style={{ whiteSpace: 'pre-wrap', opacity: 0.78 }}>
          Neg: {meta.negativePrompt}
        </div>
      )}
      <textarea
        className={styles.input}
        rows={3}
        placeholder="Add shot notes (searchable in Project Assets)..."
        value={notesDraft}
        onChange={(e) => setNotesDraft(e.target.value)}
        onBlur={commitNotes}
        style={{ resize: 'vertical', width: '100%', fontFamily: 'inherit' }}
      />
    </CollapsibleSection>
  );
}
