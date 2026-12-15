import {
  copyGradeFromStoreSelection,
  copySelectedClipsToClipboard,
  cutSelectedClipsToClipboard,
  duplicateSelectedClipsAtTail,
  isAnyModalOpen,
  isRangeSliderTarget,
  isTextEditingTarget,
  pasteClipboardClipsAt,
  pasteGradeToStoreSelection,
  useEditorStore,
} from '../shared';
import { sourceTransportClock, transportClock } from '../systems/playback-engine';
import { createTitleClipAtPlayhead } from '../systems/timeline-ui';
import { placeSourceMonitorSubclip } from '../systems/viewer-compositor';
import { openProjectFromDisk, saveProjectToDisk } from './projectFileActions';
import { requestGuardedAction } from './unsavedGuard';

export function createGlobalShortcutHandler(actions: {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly newProject: () => void;
  readonly onOpenCommandPalette: () => void;
  readonly onOpenShortcuts: () => void;
}): (e: KeyboardEvent) => void {
  return (e: KeyboardEvent): void => {
    if (isAnyModalOpen()) return;

    const inInput = isTextEditingTarget(e.target);
    const keyLower = e.key.toLowerCase();

    if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 's') {
      e.preventDefault();
      void saveProjectToDisk(e.shiftKey);
      return;
    }

    if (inInput) return;

    if ((e.ctrlKey || e.metaKey) && e.altKey) {
      if (keyLower === 'c' || e.code === 'KeyC') {
        e.preventDefault();
        copyGradeFromStoreSelection();
        return;
      }
      if (keyLower === 'v' || e.code === 'KeyV') {
        e.preventDefault();
        pasteGradeToStoreSelection();
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'f') {
      e.preventDefault();
      actions.onOpenCommandPalette();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '?') {
      e.preventDefault();
      actions.onOpenShortcuts();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'n') {
      e.preventDefault();
      requestGuardedAction(() => actions.newProject());
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'o') {
      e.preventDefault();
      requestGuardedAction(() => void openProjectFromDisk());
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (keyLower === 'z' || e.code === 'KeyZ')) {
      e.preventDefault();
      if (e.shiftKey) actions.redo();
      else actions.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (keyLower === 'y' || e.code === 'KeyY')) {
      e.preventDefault();
      actions.redo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (keyLower === 'c') {
        e.preventDefault();
        copySelectedClipsToClipboard();
        return;
      }
      if (keyLower === 'x') {
        e.preventDefault();
        cutSelectedClipsToClipboard();
        return;
      }
      if (keyLower === 'v') {
        e.preventDefault();
        pasteClipboardClipsAt(transportClock.getPlayheadTicks());
        return;
      }
      if (keyLower === 'd') {
        e.preventDefault();
        duplicateSelectedClipsAtTail();
        return;
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && keyLower === 'x') {
      e.preventDefault();
      const st = useEditorStore.getState();
      if (st.viewerMode === 'source' && st.previewAssetId) {
        st.setSourceAssetMark(st.previewAssetId, { inTicks: null, outTicks: null });
      } else {
        st.dispatch({
          type: 'setInOutRange',
          inPointTicks: null,
          outPointTicks: null,
        });
      }
      return;
    }

    const activeClock = (): typeof transportClock => {
      const st = useEditorStore.getState();
      return st.viewerMode === 'source' && st.previewAssetId ? sourceTransportClock : transportClock;
    };

    if (e.code === 'Space') {
      e.preventDefault();
      activeClock().togglePlay();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === ',' || e.key === 'F9')) {
      const st = useEditorStore.getState();
      if (st.viewerMode === 'source' && st.previewAssetId) {
        e.preventDefault();
        placeSourceMonitorSubclip('insert');
      }
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '.' || e.key === 'F10')) {
      const st = useEditorStore.getState();
      if (st.viewerMode === 'source' && st.previewAssetId) {
        e.preventDefault();
        placeSourceMonitorSubclip('overwrite');
      }
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && keyLower === 't') {
      e.preventDefault();
      createTitleClipAtPlayhead();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && keyLower === 'i') {
      e.preventDefault();
      const st = useEditorStore.getState();
      if (st.viewerMode === 'source' && st.previewAssetId) {
        st.setSourceAssetMark(st.previewAssetId, { inTicks: sourceTransportClock.getPlayheadTicks() });
      } else {
        st.dispatch({
          type: 'setInOutRange',
          inPointTicks: transportClock.getPlayheadTicks(),
        });
      }
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && keyLower === 'o') {
      e.preventDefault();
      const st = useEditorStore.getState();
      if (st.viewerMode === 'source' && st.previewAssetId) {
        st.setSourceAssetMark(st.previewAssetId, { outTicks: sourceTransportClock.getPlayheadTicks() });
      } else {
        st.dispatch({
          type: 'setInOutRange',
          outPointTicks: transportClock.getPlayheadTicks(),
        });
      }
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'j' || e.key === 'J')) {
      e.preventDefault();
      activeClock().shuttleBackward();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      activeClock().pause();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      activeClock().shuttleForward();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Home') {
      if (isRangeSliderTarget(e.target)) return;
      e.preventDefault();
      activeClock().seekToStart();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'End') {
      if (isRangeSliderTarget(e.target)) return;
      e.preventDefault();
      activeClock().seekToEnd();
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'ArrowLeft') {
      if (isRangeSliderTarget(e.target)) return;
      e.preventDefault();
      activeClock().stepFrames(-1);
    } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'ArrowRight') {
      if (isRangeSliderTarget(e.target)) return;
      e.preventDefault();
      activeClock().stepFrames(1);
    }
  };
}
