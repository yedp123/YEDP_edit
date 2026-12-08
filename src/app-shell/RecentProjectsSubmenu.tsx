import React from 'react';
import { RecentProjectEntry } from '../contracts';
import { openRecentProjectFromDisk } from './projectFileActions';
import styles from './TopBar.module.css';
import { requestGuardedAction, showAppNotice } from './unsavedGuard';

interface RecentProjectsSubmenuProps {
  readonly open: boolean;
  readonly onToggleOpen: (open: boolean) => void;
  readonly recentProjects: readonly RecentProjectEntry[];
  readonly onCloseMenu: () => void;
  readonly onClearRecent: () => Promise<void>;
}

export function RecentProjectsSubmenu({
  open,
  onToggleOpen,
  recentProjects,
  onCloseMenu,
  onClearRecent,
}: RecentProjectsSubmenuProps): React.ReactElement {
  const bridge = window.yedpBridge;

  const handleOpenRecent = (entry: RecentProjectEntry): void => {
    onCloseMenu();
    requestGuardedAction(async () => {
      const res = await openRecentProjectFromDisk(entry.filePath);
      if (!res.ok && res.error) {
        showAppNotice(res.error);
      }
    });
  };

  return (
    <div
      className={styles.submenuWrap}
      onMouseEnter={() => onToggleOpen(true)}
      onMouseLeave={() => onToggleOpen(false)}
    >
      <button
        type="button"
        className={styles.submenuTrigger}
        disabled={!bridge}
        onClick={() => onToggleOpen(!open)}
      >
        <span>Open Recent</span>
        <span className={styles.chevron}>▸</span>
      </button>
      {open && bridge && (
        <div className={styles.submenu}>
          {recentProjects.length === 0 ? (
            <button type="button" disabled>
              (No Recent Projects)
            </button>
          ) : (
            recentProjects.map((entry) => (
              <button
                key={entry.filePath}
                type="button"
                title={entry.filePath}
                onClick={() => handleOpenRecent(entry)}
              >
                <span className={styles.recentName}>{entry.name}</span>
                <span className={styles.recentPath}>{entry.filePath}</span>
              </button>
            ))
          )}
          <div className={styles.divider} />
          <button
            type="button"
            disabled={recentProjects.length === 0}
            onClick={() => void onClearRecent()}
          >
            Clear Recent Projects
          </button>
        </div>
      )}
    </div>
  );
}
