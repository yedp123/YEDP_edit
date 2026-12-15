import React, { useEffect, useMemo, useState } from 'react';
import { QwertyKeyboard } from './QwertyKeyboard';
import { ALL_SHORTCUTS, SHORTCUT_CATEGORIES, ShortcutEntry } from './shortcutsData';
import styles from './ShortcutsModal.module.css';

interface ShortcutsModalProps {
  readonly onClose: () => void;
}

export function ShortcutsModal({ onClose }: ShortcutsModalProps): React.ReactElement {
  const [hoveredId, setHoveredId] = useState<string | null>(ALL_SHORTCUTS[0]?.id ?? null);
  const [hoveredKeyId, setHoveredKeyId] = useState<string | null>(null);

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

  const usedKeys = useMemo(() => {
    const set = new Set<string>();
    for (const s of ALL_SHORTCUTS) {
      for (const k of s.highlightKeys) set.add(k);
    }
    return set;
  }, []);

  const activeEntry: ShortcutEntry | null = useMemo(() => {
    if (hoveredKeyId) {
      return ALL_SHORTCUTS.find((s) => s.highlightKeys.includes(hoveredKeyId)) ?? null;
    }
    return ALL_SHORTCUTS.find((s) => s.id === hoveredId) ?? null;
  }, [hoveredId, hoveredKeyId]);

  const activeKeys = useMemo(() => {
    if (hoveredKeyId) return new Set([hoveredKeyId]);
    return new Set(activeEntry?.highlightKeys ?? []);
  }, [activeEntry, hoveredKeyId]);

  return (
    <div
      data-yedp-modal="true"
      className={styles.backdrop}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.modal}>
        <div className={styles.header}>
          <span>Keyboard Shortcuts &amp; Interactive Guide</span>
          <button type="button" className={styles.escBtn} onClick={onClose}>
            Esc
          </button>
        </div>

        <QwertyKeyboard
          activeKeys={activeKeys}
          usedKeys={usedKeys}
          onHoverKey={setHoveredKeyId}
        />

        <div className={styles.spotlight}>
          {activeEntry ? (
            <>
              <div className={styles.spotlightLeft}>
                <div className={styles.spotlightTitle}>
                  <span>{activeEntry.action}</span>
                  {activeEntry.mouseHint && (
                    <span className={styles.mousePill}>{activeEntry.mouseHint}</span>
                  )}
                </div>
                <div className={styles.spotlightDesc}>{activeEntry.description}</div>
              </div>
              <span className={styles.kbd}>{activeEntry.keysLabel}</span>
            </>
          ) : (
            <div className={styles.spotlightDesc}>
              Hover any command below or any highlighted key above to inspect its shortcut.
            </div>
          )}
        </div>

        <div className={styles.commandsGrid}>
          {SHORTCUT_CATEGORIES.map((cat) => {
            const rows = ALL_SHORTCUTS.filter((s) => s.category === cat);
            return (
              <div key={cat}>
                <div className={styles.groupTitle}>{cat}</div>
                {rows.map((r) => {
                  const isMatch = hoveredKeyId
                    ? r.highlightKeys.includes(hoveredKeyId)
                    : r.id === hoveredId;
                  return (
                    <div
                      key={r.id}
                      className={`${styles.cmdRow} ${isMatch ? styles.cmdRowActive : ''}`}
                      onMouseEnter={() => {
                        setHoveredKeyId(null);
                        setHoveredId(r.id);
                      }}
                    >
                      <span>{r.action}</span>
                      <span className={styles.kbd}>{r.keysLabel}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
