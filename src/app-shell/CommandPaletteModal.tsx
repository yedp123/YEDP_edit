import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCommandPaletteItems,
  filterPaletteCommands,
} from './commandPaletteItems';
import styles from './CommandPaletteModal.module.css';

interface CommandPaletteModalProps {
  readonly onClose: () => void;
  readonly onOpenExport: () => void;
  readonly onOpenSequenceSettings: () => void;
  readonly onOpenCacheSettings: () => void;
  readonly onOpenArchiveProject: () => void;
  readonly onOpenShortcuts: () => void;
}

export function CommandPaletteModal({
  onClose,
  onOpenExport,
  onOpenSequenceSettings,
  onOpenCacheSettings,
  onOpenArchiveProject,
  onOpenShortcuts,
}: CommandPaletteModalProps): React.ReactElement {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const allItems = useMemo(
    () =>
      buildCommandPaletteItems({
        onOpenExport,
        onOpenSequenceSettings,
        onOpenCacheSettings,
        onOpenArchiveProject,
        onOpenShortcuts,
      }),
    [onOpenExport, onOpenSequenceSettings, onOpenCacheSettings, onOpenArchiveProject, onOpenShortcuts]
  );

  const filtered = useMemo(() => filterPaletteCommands(allItems, query), [allItems, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0));
      return;
    }
    if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      const target = filtered[activeIdx]!;
      onClose();
      target.run();
    }
  };

  return (
    <div
      data-yedp-modal="true"
      className={styles.backdrop}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.palette}>
        <input
          ref={inputRef}
          type="text"
          className={styles.searchInput}
          placeholder="Search commands, tools, presets, or clips... (Esc to close)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className={styles.list}>
          {filtered.length === 0 ? (
            <div className={styles.empty}>No matching commands or clips.</div>
          ) : (
            filtered.slice(0, 40).map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`${styles.item} ${idx === activeIdx ? styles.itemActive : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onClose();
                  item.run();
                }}
              >
                <span className={styles.itemLeft}>
                  <span className={styles.cat}>{item.category}</span>
                  <span>{item.label}</span>
                </span>
                {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
