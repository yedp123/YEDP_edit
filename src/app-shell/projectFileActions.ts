import { clearThumbnailSpriteCache, useEditorStore, verifyAndHealProjectProxies } from '../shared';
import {
  deserializeProject,
  getProjectDirFromFilePath,
  relativizeProjectPaths,
  resolveProjectPaths,
  serializeProject,
} from '../systems/core';
import { transportClock, webAudioRamPlayer } from '../systems/playback-engine';
import { clearWaveformPeakCache } from '../systems/timeline-ui';

async function loadProjectContent(filePath: string, content: string): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge) return;

  const projectDir = getProjectDirFromFilePath(filePath);
  const project = resolveProjectPaths(deserializeProject(content), projectDir);
  transportClock.pause();
  transportClock.seek(0, true);
  webAudioRamPlayer.clearCache();
  clearThumbnailSpriteCache();
  clearWaveformPeakCache();
  const store = useEditorStore.getState();
  store.loadProjectState(project, filePath);
  await bridge.project.addRecent(filePath).catch(() => {});

  if (project.assets.length > 0) {
    const existence = await bridge.project.checkPathsExist(project.assets.map((a) => a.filePath));
    for (const asset of project.assets) {
      const exists = existence[asset.filePath] ?? false;
      if (!exists && !asset.isOffline) {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: asset.id,
          filePath: asset.filePath,
          isOffline: true,
        });
      } else if (exists && asset.isOffline) {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: asset.id,
          filePath: asset.filePath,
          isOffline: false,
        });
      }
    }
    const latestState = useEditorStore.getState();
    void verifyAndHealProjectProxies(latestState.project, latestState.projectFilePath);
  }
}

export async function openProjectFromDisk(): Promise<boolean> {
  const bridge = window.yedpBridge;
  if (!bridge) return false;

  const fileData = await bridge.project.openDialog();
  if (!fileData) return false;

  await loadProjectContent(fileData.filePath, fileData.content);
  return true;
}

export async function openRecentProjectFromDisk(
  filePath: string
): Promise<{ ok: boolean; missing?: boolean; error?: string }> {
  const bridge = window.yedpBridge;
  if (!bridge) return { ok: false, error: 'Electron bridge unavailable.' };

  const existence = await bridge.project.checkPathsExist([filePath]);
  if (!existence[filePath]) {
    await bridge.project.removeRecent(filePath).catch(() => {});
    return {
      ok: false,
      missing: true,
      error: `Project file not found and was removed from Open Recent:\n${filePath}`,
    };
  }

  try {
    const content = await bridge.project.readTextFile(filePath);
    await loadProjectContent(filePath, content);
    return { ok: true };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to open project: ${detail}` };
  }
}

export async function saveProjectToDisk(saveAs = false): Promise<boolean> {
  const bridge = window.yedpBridge;
  if (!bridge) return false;

  const state = useEditorStore.getState();
  let targetPath = saveAs ? null : state.projectFilePath;

  if (!targetPath) {
    const baseName = state.project.projectName.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'project';
    targetPath = await bridge.project.saveDialog(baseName);
    if (!targetPath) return false;
  }

  const fileStem = targetPath
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.yedp\.json$/i, '')
    .trim();

  if (fileStem && state.project.projectName === 'Untitled Project') {
    state.dispatch({ type: 'renameProject', projectName: fileStem });
  }

  const preSave = useEditorStore.getState().project;
  const consolidated = await bridge.project
    .consolidateAiMedia({ project: preSave, targetProjectFilePath: targetPath })
    .catch(() => ({ relocatedCount: 0, pathMap: {} }));
  if (consolidated.relocatedCount > 0) {
    useEditorStore.getState().dispatchSilentMetadata({
      type: 'remapProjectFilePaths',
      pathMap: consolidated.pathMap,
    });
  }

  const latest = useEditorStore.getState().project;
  const projectDir = getProjectDirFromFilePath(targetPath);
  const portable = relativizeProjectPaths(latest, projectDir);
  const jsonText = serializeProject(portable);
  await bridge.project.writeTextFile(targetPath, jsonText);
  useEditorStore.getState().setProjectFilePath(targetPath);
  useEditorStore.getState().markSaved();
  await bridge.project.addRecent(targetPath).catch(() => {});
  await bridge.project.clearAutosave().catch(() => {});
  return true;
}
