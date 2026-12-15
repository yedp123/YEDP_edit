import React from 'react';
import { AssetSortMode } from './projectAssetsHelpers';
import styles from './ProjectAssetsPanel.module.css';

interface ProjectAssetsHeaderProps {
  readonly selectedCount: number;
  readonly search: string;
  readonly sortMode: AssetSortMode;
  readonly onImportClick: () => void;
  readonly onCreateFolder: () => void;
  readonly onRemoveSelected: () => void;
  readonly onSearchChange: (value: string) => void;
  readonly onSortChange: (mode: AssetSortMode) => void;
}

export function ProjectAssetsHeader({
  selectedCount,
  search,
  sortMode,
  onImportClick,
  onCreateFolder,
  onRemoveSelected,
  onSearchChange,
  onSortChange,
}: ProjectAssetsHeaderProps): React.ReactElement {
  return (
    <>
      <div className={styles.header}>
        <span>Project</span>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.iconBtn}
            title="Import Media"
            onClick={onImportClick}
          >
            ⇪
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            title="Create Folder"
            onClick={onCreateFolder}
          >
            ＋
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            disabled={selectedCount === 0}
            title="Remove Selected from Project (Delete)"
            onClick={onRemoveSelected}
          >
            🗑
          </button>
        </div>
      </div>

      <div className={styles.searchWrap} style={{ display: 'flex', gap: 4 }}>
        <input
          type="search"
          className={styles.searchInput}
          style={{ flex: 1, minWidth: 0 }}
          placeholder="Filter assets..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        <select
          aria-label="Sort project assets"
          title="Sort assets & folders"
          value={sortMode}
          onChange={(e) => onSortChange(e.target.value as AssetSortMode)}
          style={{
            background: '#17181b',
            color: '#cbd5e1',
            border: '1px solid var(--line)',
            borderRadius: 4,
            fontSize: 10,
            padding: '0 4px',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          <option value="added">Added</option>
          <option value="name-asc">Name A–Z</option>
          <option value="name-desc">Name Z–A</option>
          <option value="kind">Type</option>
          <option value="duration-desc">Longest</option>
          <option value="duration-asc">Shortest</option>
        </select>
      </div>
    </>
  );
}
