import React, { useEffect, useRef, useState } from 'react';
import { PanelErrorBoundary, useEditorStore } from '../shared';
import { ExportModal } from '../systems/export-engine';
import { transportClock } from '../systems/playback-engine';
import { ArchiveProjectModal } from './ArchiveProjectModal';
import { CacheSettingsModal } from './CacheSettingsModal';
import { CommandPaletteModal } from './CommandPaletteModal';
import { MenuBar } from './MenuBar';
import { SequenceSettingsModal } from './SequenceSettingsModal';
import { AutoReframeModal } from './AutoReframeModal';
import { ShortcutsModal } from './ShortcutsModal';
import styles from './TopBar.module.css';
import { UnsavedChangesModal } from './UnsavedChangesModal';
import { requestGuardedAction } from './unsavedGuard';

interface TopBarProps {
  readonly showCommandPalette: boolean;
  readonly showShortcuts: boolean;
  readonly onOpenCommandPalette: () => void;
  readonly onCloseCommandPalette: () => void;
  readonly onOpenShortcuts: () => void;
  readonly onCloseShortcuts: () => void;
}

export function TopBar({
  showCommandPalette,
  showShortcuts,
  onOpenCommandPalette,
  onCloseCommandPalette,
  onOpenShortcuts,
  onCloseShortcuts,
}: TopBarProps): React.ReactElement {
  const projectName = useEditorStore((s) => s.project.projectName);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const isDirty = useEditorStore((s) => s.isDirty);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [isRenaming, setIsRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(projectName);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const [showSequenceModal, setShowSequenceModal] = useState(false);
  const [showAutoReframeModal, setShowAutoReframeModal] = useState(false);
  const [showCacheModal, setShowCacheModal] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const bridge = window.yedpBridge;

  useEffect(() => {
    if (!isRenaming) setNameDraft(projectName);
  }, [projectName, isRenaming]);

  useEffect(() => {
    if (isRenaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [isRenaming]);

  const commitRename = (): void => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== projectName) {
      dispatch({ type: 'renameProject', projectName: trimmed });
    }
    setIsRenaming(false);
  };

  const openExport = (): void => {
    transportClock.pause();
    setShowExportModal(true);
  };

  return (
    <>
      <header className={styles.topbar}>
        <div className={styles.titleRow}>
          <div className={styles.brand}>
            <img src="./icon.png" alt="" className={styles.brandLogo} />
            <span>YEDP</span> EDIT
          </div>

          <div className={styles.centerTitle}>
            {isRenaming ? (
              <input
                ref={renameInputRef}
                type="text"
                className={styles.renameInput}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') {
                    setNameDraft(projectName);
                    setIsRenaming(false);
                  }
                }}
              />
            ) : (
              <div
                className={styles.projectName}
                title={`${projectFilePath ?? (isDirty ? 'Unsaved changes' : 'Saved')} — Double-click to rename`}
                onDoubleClick={() => {
                  setNameDraft(projectName);
                  setIsRenaming(true);
                }}
              >
                <span>{projectName}</span>
                {isDirty ? <span className={styles.dirty}> *</span> : null}
              </div>
            )}
          </div>

          <div className={styles.rightControls}>
            {bridge && (
              <div className={styles.winControls}>
                <button
                  type="button"
                  title="Minimize"
                  onClick={() => void bridge.windowControls.minimize()}
                >
                  ─
                </button>
                <button
                  type="button"
                  title="Maximize"
                  onClick={() => void bridge.windowControls.toggleMaximize()}
                >
                  □
                </button>
                <button
                  type="button"
                  className={styles.closeBtn}
                  title="Close"
                  onClick={() => requestGuardedAction(() => void bridge.windowControls.close())}
                >
                  ×
                </button>
              </div>
            )}
          </div>
        </div>

        <MenuBar
          onOpenSequenceSettings={() => setShowSequenceModal(true)}
          onOpenAutoReframe={() => setShowAutoReframeModal(true)}
          onOpenCacheSettings={() => setShowCacheModal(true)}
          onOpenArchiveProject={() => setShowArchiveModal(true)}
          onOpenExport={openExport}
          onOpenCommandPalette={onOpenCommandPalette}
          onOpenShortcuts={onOpenShortcuts}
        />
      </header>

      {showSequenceModal && <SequenceSettingsModal onClose={() => setShowSequenceModal(false)} />}
      {showAutoReframeModal && <AutoReframeModal onClose={() => setShowAutoReframeModal(false)} />}
      {showCacheModal && <CacheSettingsModal onClose={() => setShowCacheModal(false)} />}
      {showArchiveModal && (
        <PanelErrorBoundary systemName="Archive Project">
          <ArchiveProjectModal onClose={() => setShowArchiveModal(false)} />
        </PanelErrorBoundary>
      )}
      {showExportModal && (
        <PanelErrorBoundary systemName="Export Dialog">
          <ExportModal onClose={() => setShowExportModal(false)} />
        </PanelErrorBoundary>
      )}
      {showCommandPalette && (
        <CommandPaletteModal
          onClose={onCloseCommandPalette}
          onOpenExport={openExport}
          onOpenSequenceSettings={() => setShowSequenceModal(true)}
          onOpenCacheSettings={() => setShowCacheModal(true)}
          onOpenArchiveProject={() => setShowArchiveModal(true)}
          onOpenShortcuts={onOpenShortcuts}
        />
      )}
      {showShortcuts && <ShortcutsModal onClose={onCloseShortcuts} />}
      <UnsavedChangesModal />
    </>
  );
}
