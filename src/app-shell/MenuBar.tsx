import React, { useEffect, useRef, useState } from 'react';
import { RecentProjectEntry } from '../contracts';
import { useEditorStore } from '../shared';
import { EditMenuDropdown } from './EditMenuDropdown';
import { openProjectFromDisk, saveProjectToDisk } from './projectFileActions';
import { RecentProjectsSubmenu } from './RecentProjectsSubmenu';
import styles from './TopBar.module.css';
import { requestGuardedAction } from './unsavedGuard';

interface MenuBarProps {
  readonly onOpenSequenceSettings: () => void;
  readonly onOpenAutoReframe: () => void;
  readonly onOpenCacheSettings: () => void;
  readonly onOpenArchiveProject: () => void;
  readonly onOpenExport: () => void;
  readonly onOpenCommandPalette: () => void;
  readonly onOpenShortcuts: () => void;
}

export function MenuBar({
  onOpenSequenceSettings,
  onOpenAutoReframe,
  onOpenCacheSettings,
  onOpenArchiveProject,
  onOpenExport,
  onOpenCommandPalette,
  onOpenShortcuts,
}: MenuBarProps): React.ReactElement {
  const newProject = useEditorStore((s) => s.newProject);

  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [recentOpen, setRecentOpen] = useState(false);
  const [recentProjects, setRecentProjects] = useState<readonly RecentProjectEntry[]>([]);
  const menuRef = useRef<HTMLElement | null>(null);
  const bridge = window.yedpBridge;

  useEffect(() => {
    if (openMenu !== 'file' || !bridge) return;
    void bridge.project.getRecent().then(setRecentProjects).catch(() => {});
  }, [openMenu, bridge]);

  useEffect(() => {
    if (!openMenu) {
      setRecentOpen(false);
      return;
    }
    const onPointerDown = (e: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const toggleMenu = (name: string): void => {
    setOpenMenu((prev) => (prev === name ? null : name));
  };

  const hoverSwitchMenu = (name: string): void => {
    if (openMenu !== null && openMenu !== name) {
      setOpenMenu(name);
      setRecentOpen(false);
    }
  };

  const handleClearRecent = async (): Promise<void> => {
    if (!bridge) return;
    const updated = await bridge.project.clearRecent();
    setRecentProjects(updated);
    setOpenMenu(null);
  };

  return (
    <nav ref={menuRef} className={styles.menuRow}>
      <div className={styles.menuItem} onMouseEnter={() => hoverSwitchMenu('file')}>
        <button type="button" onClick={() => toggleMenu('file')}>
          File
        </button>
        {openMenu === 'file' && (
          <div className={styles.dropdown}>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                requestGuardedAction(() => newProject());
              }}
            >
              New Project (Ctrl+N)
            </button>
            <button
              type="button"
              disabled={!bridge}
              onClick={() => {
                setOpenMenu(null);
                requestGuardedAction(() => void openProjectFromDisk());
              }}
            >
              Open Project... (Ctrl+O)
            </button>

            <RecentProjectsSubmenu
              open={recentOpen}
              onToggleOpen={setRecentOpen}
              recentProjects={recentProjects}
              onCloseMenu={() => setOpenMenu(null)}
              onClearRecent={handleClearRecent}
            />

            <div className={styles.divider} />
            <button
              type="button"
              disabled={!bridge}
              onClick={() => {
                setOpenMenu(null);
                void saveProjectToDisk(false);
              }}
            >
              Save (Ctrl+S)
            </button>
            <button
              type="button"
              disabled={!bridge}
              onClick={() => {
                setOpenMenu(null);
                void saveProjectToDisk(true);
              }}
            >
              Save As... (Ctrl+Shift+S)
            </button>
            <div className={styles.divider} />
            <button
              type="button"
              disabled={!bridge}
              onClick={() => {
                setOpenMenu(null);
                onOpenArchiveProject();
              }}
            >
              Archive Project...
            </button>
          </div>
        )}
      </div>

      <EditMenuDropdown
        isOpen={openMenu === 'edit'}
        onToggle={() => toggleMenu('edit')}
        onHoverSwitch={() => hoverSwitchMenu('edit')}
        onClose={() => setOpenMenu(null)}
      />

      <div className={styles.menuItem} onMouseEnter={() => hoverSwitchMenu('project')}>
        <button type="button" onClick={() => toggleMenu('project')}>
          Project
        </button>
        {openMenu === 'project' && (
          <div className={styles.dropdown}>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                onOpenSequenceSettings();
              }}
            >
              Sequence / Composition Settings...
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                onOpenAutoReframe();
              }}
            >
              Auto-Reframe Sequence...
            </button>
          </div>
        )}
      </div>

      <div className={styles.menuItem} onMouseEnter={() => hoverSwitchMenu('settings')}>
        <button type="button" onClick={() => toggleMenu('settings')}>
          Settings
        </button>
        {openMenu === 'settings' && (
          <div className={styles.dropdown}>
            <button
              type="button"
              disabled={!bridge}
              onClick={() => {
                setOpenMenu(null);
                onOpenCacheSettings();
              }}
            >
              Cache &amp; Proxy Settings...
            </button>
          </div>
        )}
      </div>

      <div className={styles.menuItem} onMouseEnter={() => hoverSwitchMenu('help')}>
        <button type="button" onClick={() => toggleMenu('help')}>
          Help
        </button>
        {openMenu === 'help' && (
          <div className={styles.dropdown}>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                onOpenCommandPalette();
              }}
            >
              Command Palette... (Ctrl+F)
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                onOpenShortcuts();
              }}
            >
              Keyboard Shortcuts (?)
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        className={styles.exportMenuBtn}
        onClick={() => {
          setOpenMenu(null);
          onOpenExport();
        }}
      >
        ↗ Export
      </button>
    </nav>
  );
}
