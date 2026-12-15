import { ProjectState } from '../../contracts';
import { reduceCreateAdjustmentClip } from './adjustmentReducers';
import {
  reducePlaceSourceSubclip,
  reduceSplitClipAtPoints,
  reduceUpdateAssetNotes,
} from './step8dReducers';
import {
  reduceCreateTitleClipsBatch,
  reduceStripSilenceRanges,
} from './step8fReducers';
import {
  reduceAddClipTake,
  reduceRemoveClipTake,
  reduceSwitchClipTake,
} from './takeReducers';
import { reduceRollEdit, reduceSlipClip } from './timelineSlipRollReducers';
import { reduceApplySeamlessCutPoint } from './seamCutReducer';
import { reduceSwapClipAssetVariant } from './clipVariantReducer';
import { EditorCommand } from './commandTypes';
import {
  reduceAddTrack,
  reduceClearProjectCachePaths,
  reduceCreateFolder,
  reduceDeleteAsset,
  reduceDeleteFolder,
  reduceImportAsset,
  reduceMoveAssetToFolder,
  reduceMoveFolder,
  reduceRelinkAsset,
  reduceRemoveAssets,
  reduceRemoveTrack,
  reduceRenameAsset,
  reduceRenameFolder,
  reduceRenameProject,
  reduceSetFolderColor,
  reduceSetTrackHeight,
  reduceUpdateSequenceSettings,
  reduceUpdateTrackFlags,
} from './assetFolderReducers';
import { reducePlaceClipsBatch } from './timelineBatchPlaceReducer';
import { reduceMoveClips } from './timelineGroupMoveReducer';
import { reduceMoveClip, reducePlaceClip } from './timelinePlaceMoveReducers';
import { reduceTrimClip } from './timelineTrimReducer';
import {
  reduceAddMarker,
  reduceAddTransition,
  reduceBatchUpdateClipParams,
  reduceMoveMarker,
  reduceRemoveMarker,
  reduceRemoveTransition,
  reduceRenameMarker,
  reduceSetClipFades,
  reduceSetClipLink,
  reduceUpdateClipParams,
  reduceUpdateMarker,
  reduceUpdateTransition,
} from './timelineMetaReducers';
import {
  reduceCloseTrackGap,
  reduceDeleteClip,
  reduceRippleDeleteClip,
  reduceSplitClip,
} from './timelineSplitDeleteReducers';
import {
  reduceDeleteClips,
  reducePasteClips,
  reduceSetClipSpeed,
  reduceSetInOutRange,
} from './timelineStep6gReducers';
import {
  reduceFreezeFrameAtPlayhead,
  reduceFreezeLastFrame,
} from './timelineStep7b2Reducers';
import { reduceCreateTitleClip, reduceUpdateClipTitle } from './titleReducers';
import { reduceKeyframeCommand } from './keyframeReducers';
import { reduceApplyStemSplit } from './stemSplitReducer';
import { reduceAutoReframeSequence } from './autoReframeReducer';
import { reduceReplaceAsset } from './assetReplaceReducer';
import { applyProjectPathMap } from './projectPathResolver';

export type { EditorCommand };

/**
 * Pure, 100% deterministic ProjectState reducer.
 */
export function reduceEditorCommand(state: ProjectState, cmd: EditorCommand): ProjectState {
  switch (cmd.type) {
    case 'renameProject':
      return reduceRenameProject(state, cmd.projectName);
    case 'updateSequenceSettings':
      return reduceUpdateSequenceSettings(state, cmd.sequence);
    case 'addTrack':
      return reduceAddTrack(state, cmd.trackId, cmd.name, cmd.kind);
    case 'removeTrack':
      return reduceRemoveTrack(state, cmd.trackId);
    case 'updateTrackFlags':
      return reduceUpdateTrackFlags(state, cmd.trackId, cmd);
    case 'setTrackHeight':
      return reduceSetTrackHeight(state, cmd.trackId, cmd.heightPx);
    case 'createFolder':
      return reduceCreateFolder(state, cmd.folderId, cmd.name, cmd.parentId ?? null);
    case 'renameFolder':
      return reduceRenameFolder(state, cmd.folderId, cmd.name);
    case 'deleteFolder':
      return reduceDeleteFolder(state, cmd.folderId);
    case 'moveFolder':
      return reduceMoveFolder(state, cmd.folderId, cmd.targetParentId);
    case 'setFolderColor':
      return reduceSetFolderColor(state, cmd.folderId, cmd.color);
    case 'importAsset':
      return reduceImportAsset(state, cmd.asset);
    case 'renameAsset':
      return reduceRenameAsset(state, cmd.assetId, cmd.name);
    case 'moveAssetToFolder':
      return reduceMoveAssetToFolder(state, cmd.assetId, cmd.folderId);
    case 'deleteAsset':
      return reduceDeleteAsset(state, cmd.assetId);
    case 'removeAssets':
      return reduceRemoveAssets(state, cmd.assetIds);
    case 'relinkAsset':
      return reduceRelinkAsset(state, cmd.assetId, cmd);
    case 'replaceAsset':
      return reduceReplaceAsset(state, cmd);
    case 'clearProjectCachePaths':
      return reduceClearProjectCachePaths(state, cmd.cacheRoot);
    case 'placeClip':
      return reducePlaceClip(state, cmd);
    case 'placeClipsBatch':
      return reducePlaceClipsBatch(state, cmd);
    case 'moveClip':
      return reduceMoveClip(state, cmd);
    case 'moveClips':
      return reduceMoveClips(state, cmd);
    case 'trimClip':
      return reduceTrimClip(state, cmd);
    case 'splitClip':
      return reduceSplitClip(state, cmd);
    case 'deleteClip':
      return reduceDeleteClip(state, cmd);
    case 'rippleDeleteClip':
      return reduceRippleDeleteClip(state, cmd);
    case 'closeTrackGap':
      return reduceCloseTrackGap(state, cmd);
    case 'setClipLink':
      return reduceSetClipLink(state, cmd.clipId, cmd.linkedClipId);
    case 'setClipFades':
      return reduceSetClipFades(state, cmd);
    case 'addTransition':
      return reduceAddTransition(state, cmd);
    case 'updateTransition':
      return reduceUpdateTransition(state, cmd);
    case 'removeTransition':
      return reduceRemoveTransition(state, cmd.transitionId);
    case 'addMarker':
      return reduceAddMarker(state, cmd.markerId, cmd.positionTicks, cmd.label, cmd.color);
    case 'removeMarker':
      return reduceRemoveMarker(state, cmd.markerId);
    case 'moveMarker':
      return reduceMoveMarker(state, cmd.markerId, cmd.positionTicks);
    case 'renameMarker':
      return reduceRenameMarker(state, cmd.markerId, cmd.label);
    case 'updateMarker':
      return reduceUpdateMarker(state, cmd.markerId, cmd);
    case 'updateClipParams':
      return reduceUpdateClipParams(state, cmd.clipId, cmd.params);
    case 'batchUpdateClipParams':
      return reduceBatchUpdateClipParams(state, cmd.updates);
    case 'swapClipAssetVariant':
      return reduceSwapClipAssetVariant(state, cmd);
    case 'setClipSpeed':
      return reduceSetClipSpeed(state, cmd);
    case 'freezeLastFrame':
      return reduceFreezeLastFrame(state, cmd);
    case 'freezeFrameAtPlayhead':
      return reduceFreezeFrameAtPlayhead(state, cmd);
    case 'pasteClips':
      return reducePasteClips(state, cmd);
    case 'deleteClips':
      return reduceDeleteClips(state, cmd);
    case 'setInOutRange':
      return reduceSetInOutRange(state, cmd);
    case 'createTitleClip':
      return reduceCreateTitleClip(state, cmd);
    case 'updateClipTitle':
      return reduceUpdateClipTitle(state, cmd);
    case 'createAdjustmentClip':
      return reduceCreateAdjustmentClip(state, cmd);
    case 'addClipTake':
      return reduceAddClipTake(state, cmd);
    case 'switchClipTake':
      return reduceSwitchClipTake(state, cmd);
    case 'removeClipTake':
      return reduceRemoveClipTake(state, cmd);
    case 'slipClip':
      return reduceSlipClip(state, cmd);
    case 'rollEdit':
      return reduceRollEdit(state, cmd);
    case 'applySeamlessCutPoint':
      return reduceApplySeamlessCutPoint(state, cmd);
    case 'splitClipAtPoints':
      return reduceSplitClipAtPoints(state, cmd);
    case 'updateAssetNotes':
      return reduceUpdateAssetNotes(state, cmd);
    case 'placeSourceSubclip':
      return reducePlaceSourceSubclip(state, cmd);
    case 'createTitleClipsBatch':
      return reduceCreateTitleClipsBatch(state, cmd);
    case 'stripSilenceRanges':
      return reduceStripSilenceRanges(state, cmd);
    case 'upsertKeyframe':
    case 'removeKeyframe':
    case 'moveKeyframe':
    case 'setKeyframeEasing':
    case 'clearPropertyKeyframes':
    case 'setPropertyKeyframes':
    case 'setClipMasks':
    case 'upsertMaskPathKeyframe':
    case 'removeMaskPathKeyframe':
      return reduceKeyframeCommand(state, cmd);
    case 'applyStemSplit':
      return reduceApplyStemSplit(state, cmd);
    case 'autoReframeSequence':
      return reduceAutoReframeSequence(state, cmd);
    case 'remapProjectFilePaths':
      return applyProjectPathMap(state, cmd.pathMap);
  }
}
