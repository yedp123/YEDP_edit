import React from 'react';
import { ComparisonMode, useEditorStore } from '../../shared';
import styles from './ViewerComparisonBar.module.css';

interface ViewerComparisonBarProps {
  readonly matchScore: number | null;
}

const MODES: readonly { readonly id: ComparisonMode; readonly label: string }[] = [
  { id: 'split-wipe', label: 'Split Wipe' },
  { id: 'before-after', label: 'Before / After' },
  { id: 'side-by-side', label: 'Side-by-Side' },
  { id: 'off', label: 'Off' },
];

export function ViewerComparisonBar({ matchScore }: ViewerComparisonBarProps): React.ReactElement {
  const comparisonMode = useEditorStore((s) => s.comparisonMode);
  const setComparisonMode = useEditorStore((s) => s.setComparisonMode);

  return (
    <div className={styles.subHeaderBar} role="toolbar" aria-label="Shot Matcher Comparison">
      <span className={styles.subHeaderLabel}>Compare:</span>
      <div className={styles.pillGroup}>
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`${styles.modeBtn} ${comparisonMode === m.id ? styles.modeBtnActive : ''}`}
            onClick={() => setComparisonMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {matchScore !== null && <span className={styles.scoreBadge}>{matchScore}% Matched</span>}
    </div>
  );
}
