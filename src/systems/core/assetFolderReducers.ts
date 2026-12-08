import {
  MediaAsset,
  ProjectFolder,
  ProjectState,
  assertNonNegativeTicks,
  assertValidRationalFps,
} from '../../contracts';
import { pruneTrackTransitions } from './timelineMetaReducers';

export {
  reduceAddTrack,
  reduceRemoveTrack,
  reduceRenameProject,
  reduceSetTrackHeight,
  reduceUpdateSequenceSettings,
  reduceUpdateTrackFlags,
} from './sequenceTrackReducers';

export function reduceCreateFolder(
  state: ProjectState,
  folderId: string,
  name: string,
  parentId: string | null
): ProjectState {
  const cleanName = name.trim();
  if (!folderId || !cleanName) return state;
  if (state.folders.some((f) => f.id === folderId)) return state;
  if (parentId !== null && !state.folders.some((f) => f.id === parentId)) return state;

  const folder: ProjectFolder = { id: folderId, name: cleanName, parentId };
  return { ...state, folders: [...state.folders, folder] };
}

export function reduceRenameFolder(
  state: ProjectState,
  folderId: string,
  name: string
): ProjectState {
  const cleanName = name.trim();
  if (!cleanName) return state;
  const idx = state.folders.findIndex((f) => f.id === folderId);
  const target = idx >= 0 ? state.folders[idx] : undefined;
  if (!target || target.name === cleanName) return state;

  const folders = state.folders.slice();
  folders[idx] = { ...target, name: cleanName };
  return { ...state, folders };
}

export function reduceDeleteFolder(state: ProjectState, folderId: string): ProjectState {
  if (!state.folders.some((f) => f.id === folderId)) return state;

  const deletedIds = new Set<string>([folderId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const f of state.folders) {
      if (f.parentId !== null && deletedIds.has(f.parentId) && !deletedIds.has(f.id)) {
        deletedIds.add(f.id);
        expanded = true;
      }
    }
  }

  const folders = state.folders.filter((f) => !deletedIds.has(f.id));
  const assets = state.assets.map((a) =>
    a.folderId !== null && deletedIds.has(a.folderId) ? { ...a, folderId: null } : a
  );
  return { ...state, folders, assets };
}

export function reduceImportAsset(state: ProjectState, asset: MediaAsset): ProjectState {
  if (!asset.id || state.assets.some((a) => a.id === asset.id)) return state;
  assertNonNegativeTicks(asset.durationTicks, 'asset.durationTicks');
  if (asset.fps !== null) {
    assertValidRationalFps(asset.fps);
  }
  const folderExists =
    asset.folderId === null || state.folders.some((f) => f.id === asset.folderId);
  const cleanAsset: MediaAsset = {
    ...asset,
    fps: asset.fps ? { num: asset.fps.num, den: asset.fps.den } : null,
    folderId: folderExists ? asset.folderId : null,
    thumbnailPath: typeof asset.thumbnailPath === 'string' ? asset.thumbnailPath : null,
  };
  return { ...state, assets: [...state.assets, cleanAsset] };
}

export function reduceRenameAsset(
  state: ProjectState,
  assetId: string,
  name: string
): ProjectState {
  const cleanName = name.trim();
  if (!cleanName) return state;
  const idx = state.assets.findIndex((a) => a.id === assetId);
  const target = idx >= 0 ? state.assets[idx] : undefined;
  if (!target || target.name === cleanName) return state;

  const assets = state.assets.slice();
  assets[idx] = { ...target, name: cleanName };
  return { ...state, assets };
}

export function reduceMoveAssetToFolder(
  state: ProjectState,
  assetId: string,
  folderId: string | null
): ProjectState {
  if (folderId !== null && !state.folders.some((f) => f.id === folderId)) return state;
  const idx = state.assets.findIndex((a) => a.id === assetId);
  const target = idx >= 0 ? state.assets[idx] : undefined;
  if (!target || target.folderId === folderId) return state;

  const assets = state.assets.slice();
  assets[idx] = { ...target, folderId };
  return { ...state, assets };
}

export function reduceRemoveAssets(
  state: ProjectState,
  assetIds: readonly string[]
): ProjectState {
  const removeSet = new Set(assetIds.filter((id) => state.assets.some((a) => a.id === id)));
  if (removeSet.size === 0) return state;

  const removedClipIds = new Set<string>();
  for (const track of state.tracks) {
    for (const clip of track.clips) {
      if (removeSet.has(clip.assetId)) removedClipIds.add(clip.id);
    }
  }

  const assets = state.assets.filter((a) => !removeSet.has(a.id));
  const tracks = state.tracks.map((track) => {
    const keptClips = track.clips
      .filter((c) => !removedClipIds.has(c.id))
      .map((c) => {
        const nextLinked =
          c.linkedClipId !== null && removedClipIds.has(c.linkedClipId) ? null : c.linkedClipId;
        const nextOrig =
          c.originalAssetId && removeSet.has(c.originalAssetId) ? undefined : c.originalAssetId;
        const nextVars = c.upscaledVariants
          ? c.upscaledVariants.filter((v) => !removeSet.has(v.assetId))
          : undefined;
        const rawTakes = c.takes ? c.takes.filter((t) => !removeSet.has(t.assetId)) : undefined;
        const nextTakes = rawTakes && rawTakes.length > 1 ? rawTakes : undefined;
        const nextTakeIdx = nextTakes
          ? Math.max(0, Math.min(nextTakes.length - 1, c.activeTakeIndex ?? 0))
          : undefined;
        const sm = c.params.shotMatch;
        const cleanSmRefAsset =
          sm.referenceAssetId && removeSet.has(sm.referenceAssetId) ? null : sm.referenceAssetId;
        const cleanSmRefClip =
          sm.referenceClipId && removedClipIds.has(sm.referenceClipId) ? null : sm.referenceClipId;

        const {
          originalAssetId: _oa,
          upscaledVariants: _uv,
          takes: _tk,
          activeTakeIndex: _ati,
          ...rest
        } = c;
        void _oa; void _uv; void _tk; void _ati;
        return {
          ...rest,
          linkedClipId: nextLinked,
          ...(nextOrig ? { originalAssetId: nextOrig } : {}),
          ...(nextVars && nextVars.length > 0 ? { upscaledVariants: nextVars } : {}),
          ...(nextTakes ? { takes: nextTakes, activeTakeIndex: nextTakeIdx ?? 0 } : {}),
          params:
            cleanSmRefAsset !== sm.referenceAssetId || cleanSmRefClip !== sm.referenceClipId
              ? {
                  ...c.params,
                  shotMatch: {
                    ...sm,
                    referenceAssetId: cleanSmRefAsset,
                    referenceClipId: cleanSmRefClip,
                  },
                }
              : c.params,
        };
      });
    return pruneTrackTransitions({ ...track, clips: keptClips });
  });

  return { ...state, assets, tracks };
}

export function reduceDeleteAsset(state: ProjectState, assetId: string): ProjectState {
  return reduceRemoveAssets(state, [assetId]);
}

export function reduceRelinkAsset(
  state: ProjectState,
  assetId: string,
  patch: {
    filePath: string;
    isOffline?: boolean;
    name?: string;
    durationTicks?: MediaAsset['durationTicks'];
    width?: number;
    height?: number;
    fps?: MediaAsset['fps'];
    hasVideo?: boolean;
    hasAudio?: boolean;
    codec?: string;
    fileSizeBytes?: number;
    proxyPath?: string | null;
    waveformPath?: string | null;
    cleanedAudioPath?: string | null;
    thumbnailPath?: string | null;
  }
): ProjectState {
  const idx = state.assets.findIndex((a) => a.id === assetId);
  const prev = idx >= 0 ? state.assets[idx] : undefined;
  if (!prev || !patch.filePath.trim()) return state;

  const updated: MediaAsset = {
    ...prev,
    filePath: patch.filePath,
    isOffline: patch.isOffline ?? false,
    name: patch.name !== undefined ? patch.name : prev.name,
    durationTicks: patch.durationTicks !== undefined ? patch.durationTicks : prev.durationTicks,
    width: patch.width !== undefined ? patch.width : prev.width,
    height: patch.height !== undefined ? patch.height : prev.height,
    fps: patch.fps !== undefined ? patch.fps : prev.fps,
    hasVideo: patch.hasVideo !== undefined ? patch.hasVideo : prev.hasVideo,
    hasAudio: patch.hasAudio !== undefined ? patch.hasAudio : prev.hasAudio,
    codec: patch.codec !== undefined ? patch.codec : prev.codec,
    fileSizeBytes: patch.fileSizeBytes !== undefined ? patch.fileSizeBytes : prev.fileSizeBytes,
    proxyPath: patch.proxyPath !== undefined ? patch.proxyPath : prev.proxyPath,
    waveformPath: patch.waveformPath !== undefined ? patch.waveformPath : prev.waveformPath,
    cleanedAudioPath:
      patch.cleanedAudioPath !== undefined ? patch.cleanedAudioPath : prev.cleanedAudioPath,
    thumbnailPath:
      patch.thumbnailPath !== undefined ? patch.thumbnailPath : (prev.thumbnailPath ?? null),
  };
  const assets = state.assets.slice();
  assets[idx] = updated;
  return { ...state, assets };
}

export function reduceClearProjectCachePaths(state: ProjectState): ProjectState {
  let assetsChanged = false;
  const assets = state.assets.map((asset) => {
    if (
      asset.proxyPath ||
      asset.waveformPath ||
      asset.cleanedAudioPath ||
      asset.thumbnailPath
    ) {
      assetsChanged = true;
      return {
        ...asset,
        proxyPath: null,
        waveformPath: null,
        cleanedAudioPath: null,
        thumbnailPath: null,
      };
    }
    return asset;
  });

  const assetById = new Map(assets.map((a) => [a.id, a]));
  let tracksChanged = false;
  const tracks = state.tracks.map((track) => {
    let clipsChanged = false;
    const clips = track.clips.map((clip) => {
      const hasClean = Boolean(clip.params.audio.cleanedCachePath);
      const hasMatte = Boolean(clip.params.mask.aiMattePath || clip.params.mask.aiMatteEnabled);
      const activeAsset = assetById.get(clip.assetId);
      const activeVariant = clip.upscaledVariants?.find((v) => v.assetId === clip.assetId);
      const isCachedVariant =
        Boolean(clip.originalAssetId && clip.assetId !== clip.originalAssetId) &&
        (activeVariant?.mode === 'inpaint-clean' ||
          Boolean(activeVariant?.mode.startsWith('rife-')) ||
          Boolean(activeAsset && /[\\/](?:\.?yedp-cache)[\\/]/i.test(activeAsset.filePath)));
      if (!hasClean && !hasMatte && !isCachedVariant) return clip;
      clipsChanged = true;
      return {
        ...clip,
        ...(isCachedVariant
          ? {
              assetId: clip.originalAssetId!,
              sourceInTicks: clip.originalSourceInTicks ?? clip.sourceInTicks,
              durationTicks: clip.originalDurationTicks ?? clip.durationTicks,
            }
          : {}),
        params: {
          ...clip.params,
          audio: hasClean ? { ...clip.params.audio, cleanedCachePath: null } : clip.params.audio,
          mask: hasMatte
            ? { ...clip.params.mask, aiMattePath: null, aiMatteEnabled: false }
            : clip.params.mask,
        },
      };
    });
    if (!clipsChanged) return track;
    tracksChanged = true;
    return { ...track, clips };
  });

  if (!assetsChanged && !tracksChanged) return state;
  return {
    ...state,
    ...(assetsChanged ? { assets } : {}),
    ...(tracksChanged ? { tracks } : {}),
  };
}
