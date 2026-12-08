export {
  DEFAULT_PROJECT_FOLDERS,
  cloneClipParams,
  createDefaultTracks,
  createEmptyProject,
  findAssetById,
  findClipLocation,
  getTimelineDurationTicks,
  mergeClipParams,
} from './projectFactory';
export type {
  ClipLocation,
  CreateProjectOptions,
  PartialClipParamsPatch,
} from './projectFactory';

export { reduceEditorCommand } from './commands';
export type { EditorCommand } from './commands';
export type { BatchPlaceClipItem } from './timelineBatchPlaceReducer';
export type { AutoReframeClipUpdate } from './autoReframeReducer';
export type { ClipboardClipItem } from './timelineStep6gReducers';
export { clampClipStartToTrack } from './timelinePlaceMoveReducers';

export { CommandHistory } from './history';
export type { HistoryListener, HistorySnapshot } from './history';

export {
  PROJECT_FILE_EXTENSION,
  ProjectSerializationError,
  deserializeProject,
  serializeProject,
  validateProjectState,
} from './serializer';
export {
  normalizeClipAudioParams,
  normalizeClipColorKey,
  normalizeClipMask,
} from './serializerHelpers';
export {
  applyEasing,
  computeClipKeyframeTimeTicks,
  computeSnappedClipKeyframeOffset,
  evaluateClipParamsAtTicks,
  evaluateKeyframeSeries,
  evaluateMaskLayerAtTime,
  getClipStaticPropertyValue,
  getEffectiveClipMasks,
  getKeyframeMatchToleranceTicks,
  invertClipSourceSpanToLocalTicks,
  keyframeTimeToTimelineTicks,
  legacyMaskToLayer,
  patchMaskInStack,
} from './keyframeEval';
