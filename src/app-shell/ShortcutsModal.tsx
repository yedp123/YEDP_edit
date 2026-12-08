import React, { useEffect } from 'react';
import styles from './CommandPaletteModal.module.css';

interface ShortcutsModalProps {
  readonly onClose: () => void;
}

const SHORTCUT_GROUPS: readonly {
  readonly title: string;
  readonly rows: readonly { readonly action: string; readonly keys: string }[];
}[] = [
  {
    title: 'Playback & Source Monitor',
    rows: [
      { action: 'Play / Pause', keys: 'Space' },
      { action: 'Shuttle Back / Stop / Forward', keys: 'J / K / L' },
      { action: 'Step -1 / +1 Frame', keys: '← / →' },
      { action: 'Jump Start / End', keys: 'Home / End' },
      { action: 'Mark In / Out / Clear', keys: 'I / O / Alt+X' },
      { action: 'Source Insert / Overwrite', keys: ', (F9) / . (F10)' },
    ],
  },
  {
    title: 'Timeline Editing',
    rows: [
      { action: 'Select / Blade / Slip Tool', keys: 'V / C / Y' },
      { action: 'Split at Playhead', keys: 'S' },
      { action: 'Slip Edit (Clip Body)', keys: 'Alt+Shift+Drag' },
      { action: 'Rolling Edit (Cut Seam)', keys: 'Alt+Drag' },
      { action: 'Cycle Clip Takes', keys: '[ / ]' },
      { action: 'Add Title / Marker', keys: 'T / M' },
      { action: 'Delete / Ripple Delete', keys: 'Del / Shift+Del' },
    ],
  },
  {
    title: 'Grade, Clipboard & App',
    rows: [
      { action: 'Command Palette (Find)', keys: 'Ctrl+F' },
      { action: 'Keyboard Shortcuts', keys: '?' },
      { action: 'Undo / Redo', keys: 'Ctrl+Z / Ctrl+Y' },
      { action: 'Copy / Paste / Duplicate Clip', keys: 'Ctrl+C / V / D' },
      { action: 'Copy / Paste Grade', keys: 'Ctrl+Alt+C / V' },
      { action: 'Save / Save As', keys: 'Ctrl+S / Ctrl+Shift+S' },
    ],
  },
];

export function ShortcutsModal({ onClose }: ShortcutsModalProps): React.ReactElement {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      data-yedp-modal="true"
      className={styles.backdrop}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.palette} style={{ width: 'min(760px, 94vw)' }}>
        <div
          className={styles.searchInput}
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>Keyboard Shortcuts Cheat-Sheet</span>
          <button type="button" className={styles.kbd} onClick={onClose}>
            Esc
          </button>
        </div>
        <div className={styles.shortcutsGrid}>
          {SHORTCUT_GROUPS.map((grp) => (
            <div key={grp.title}>
              <div className={styles.groupTitle}>{grp.title}</div>
              {grp.rows.map((r) => (
                <div key={r.action} className={styles.keyRow}>
                  <span>{r.action}</span>
                  <span className={styles.kbd}>{r.keys}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
