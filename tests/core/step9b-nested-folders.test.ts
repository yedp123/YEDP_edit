import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  serializeProject,
} from '../../src/systems/core';
import { resolveEffectiveFolderColor } from '../../src/systems/project-assets/folderColorPalette';
import { computeVisibleAssetIds } from '../../src/systems/project-assets/projectAssetsHelpers';

function makeAsset(id: string, folderId: string | null): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId,
    kind: 'video',
    durationTicks: framesToTicks(24, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 1000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 9B: Nested Project Folders & Color Labels', () => {
  it('moves folders 3 levels deep, back to root, round-trips JSON, and supports 1-step Undo/Redo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'Folders' }));
    history.execute({ type: 'createFolder', folderId: 'f1', name: 'Scene 1', parentId: null });
    history.execute({ type: 'createFolder', folderId: 'f2', name: 'VFX', parentId: null });
    history.execute({ type: 'createFolder', folderId: 'f3', name: 'Comps', parentId: null });

    history.execute({ type: 'moveFolder', folderId: 'f2', targetParentId: 'f1' });
    history.execute({ type: 'moveFolder', folderId: 'f3', targetParentId: 'f2' });

    const f3 = history.state.folders.find((f) => f.id === 'f3')!;
    expect(f3.parentId).toBe('f2');

    const roundTripped = deserializeProject(serializeProject(history.state));
    expect(roundTripped.folders.find((f) => f.id === 'f3')?.parentId).toBe('f2');

    history.undo();
    expect(history.state.folders.find((f) => f.id === 'f3')?.parentId).toBeNull();
    history.redo();
    expect(history.state.folders.find((f) => f.id === 'f3')?.parentId).toBe('f2');

    history.execute({ type: 'moveFolder', folderId: 'f3', targetParentId: null });
    expect(history.state.folders.find((f) => f.id === 'f3')?.parentId).toBeNull();
  });

  it('prevents circular folder moves into self, child, or grandchild', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'Cycles' }));
    history.execute({ type: 'createFolder', folderId: 'f1', name: 'RootA', parentId: null });
    history.execute({ type: 'createFolder', folderId: 'f2', name: 'ChildB', parentId: 'f1' });
    history.execute({ type: 'createFolder', folderId: 'f3', name: 'GrandchildC', parentId: 'f2' });

    const before = history.state;
    history.execute({ type: 'moveFolder', folderId: 'f1', targetParentId: 'f1' });
    expect(history.state).toBe(before);
    history.execute({ type: 'moveFolder', folderId: 'f1', targetParentId: 'f2' });
    expect(history.state).toBe(before);
    history.execute({ type: 'moveFolder', folderId: 'f1', targetParentId: 'f3' });
    expect(history.state).toBe(before);
  });

  it('reparents assets up one level to deleted folder parentId', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'DeleteReparent' }));
    history.execute({ type: 'createFolder', folderId: 'f-parent', name: 'Parent', parentId: null });
    history.execute({ type: 'createFolder', folderId: 'f-sub', name: 'Sub', parentId: 'f-parent' });
    history.execute({ type: 'createFolder', folderId: 'f-deep', name: 'Deep', parentId: 'f-sub' });
    history.execute({ type: 'importAsset', asset: makeAsset('a-sub', 'f-sub') });
    history.execute({ type: 'importAsset', asset: makeAsset('a-deep', 'f-deep') });

    history.execute({ type: 'deleteFolder', folderId: 'f-sub' });
    expect(history.state.folders.some((f) => f.id === 'f-sub' || f.id === 'f-deep')).toBe(false);
    expect(history.state.assets.find((a) => a.id === 'a-sub')?.folderId).toBe('f-parent');
    expect(history.state.assets.find((a) => a.id === 'a-deep')?.folderId).toBe('f-parent');

    history.execute({ type: 'deleteFolder', folderId: 'f-parent' });
    expect(history.state.assets.find((a) => a.id === 'a-sub')?.folderId).toBeNull();
  });

  it('persists folder colors and resolves Photoshop-style ancestor inheritance & overrides', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'Colors' }));
    history.execute({ type: 'createFolder', folderId: 'f1', name: 'Shots', parentId: null });
    history.execute({ type: 'createFolder', folderId: 'f2', name: 'VFX', parentId: 'f1' });
    history.execute({ type: 'createFolder', folderId: 'f3', name: 'Cleanup', parentId: 'f2' });

    history.execute({ type: 'setFolderColor', folderId: 'f1', color: 'red' });
    expect(resolveEffectiveFolderColor(history.state.folders, 'f1')).toBe('red');
    expect(resolveEffectiveFolderColor(history.state.folders, 'f2')).toBe('red');
    expect(resolveEffectiveFolderColor(history.state.folders, 'f3')).toBe('red');

    history.execute({ type: 'setFolderColor', folderId: 'f2', color: 'teal' });
    expect(resolveEffectiveFolderColor(history.state.folders, 'f2')).toBe('teal');
    expect(resolveEffectiveFolderColor(history.state.folders, 'f3')).toBe('teal');

    const roundTripped = deserializeProject(serializeProject(history.state));
    expect(roundTripped.folders.find((f) => f.id === 'f1')?.color).toBe('red');
    expect(roundTripped.folders.find((f) => f.id === 'f2')?.color).toBe('teal');
  });

  it('computes visible asset IDs in recursive DFS visual order', () => {
    const folders = [
      { id: 'f1', name: 'A', parentId: null },
      { id: 'f2', name: 'B', parentId: 'f1' },
      { id: 'f3', name: 'C', parentId: null },
    ];
    const assets = [
      makeAsset('a-root', null),
      makeAsset('a-f1', 'f1'),
      makeAsset('a-f2', 'f2'),
      makeAsset('a-f3', 'f3'),
    ];
    const ids = computeVisibleAssetIds({
      folders,
      filteredAssets: assets,
      expanded: { root: true, f1: true, f2: true, f3: false },
      query: '',
    });
    expect(ids).toEqual(['a-f2', 'a-f1', 'a-root']);
  });
});
