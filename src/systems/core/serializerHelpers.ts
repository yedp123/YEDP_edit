import {
  ClipAudioParams,
  ClipColorKey,
  ClipMask,
  ClipTransform,
  DEFAULT_AUDIO_PARAMS,
  DEFAULT_COLOR_KEY,
  DEFAULT_MASK,
  MAX_TRACK_HEIGHT_PX,
  MIN_TRACK_HEIGHT_PX,
  MaskShape,
  ProjectState,
  SpatialConform,
  TimelineClip,
} from '../../contracts';
import {
  booleanOr,
  finiteNumberOr,
  normalizeBlendMode,
  normalizeClipCrop,
  normalizeClipKeyframes,
  normalizeClipMasksStack,
  normalizeGradeParams,
  normalizeShotMatchParams,
  sanitizeMaskPoints,
} from './serializerClipNormalizers';
import { normalizeClipTitleParams } from './serializerTitleNormalizer';
import { pruneTrackTransitions } from './timelineMetaReducers';

export { normalizeClipTitleParams };

const VALID_MASK_SHAPES = new Set<MaskShape>([
  'none',
  'rectangle',
  'ellipse',
  'polygon',
  'lasso',
]);

export function normalizeClipAudioParams(raw: Partial<ClipAudioParams> | undefined): ClipAudioParams {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_AUDIO_PARAMS };
  }
  return {
    volumeDb: finiteNumberOr(raw.volumeDb, DEFAULT_AUDIO_PARAMS.volumeDb, -96, 24),
    pan: finiteNumberOr(raw.pan, DEFAULT_AUDIO_PARAMS.pan, -100, 100),
    muted: booleanOr(raw.muted, DEFAULT_AUDIO_PARAMS.muted),
    highPassEnabled: booleanOr(raw.highPassEnabled, DEFAULT_AUDIO_PARAMS.highPassEnabled),
    warmth: finiteNumberOr(raw.warmth, DEFAULT_AUDIO_PARAMS.warmth, -12, 12),
    voicePresence: finiteNumberOr(raw.voicePresence, DEFAULT_AUDIO_PARAMS.voicePresence, -48, 48),
    deEsser: finiteNumberOr(raw.deEsser, DEFAULT_AUDIO_PARAMS.deEsser, 0, 100),
    compression: finiteNumberOr(raw.compression, DEFAULT_AUDIO_PARAMS.compression, 0, 100),
    limiterEnabled: booleanOr(raw.limiterEnabled, DEFAULT_AUDIO_PARAMS.limiterEnabled),
    roomAir: finiteNumberOr(raw.roomAir, DEFAULT_AUDIO_PARAMS.roomAir, 0, 40),
    bypassFx: booleanOr(raw.bypassFx, DEFAULT_AUDIO_PARAMS.bypassFx),
    noiseReductionEnabled: booleanOr(
      raw.noiseReductionEnabled,
      DEFAULT_AUDIO_PARAMS.noiseReductionEnabled
    ),
    normalizeVoiceEnabled: booleanOr(
      raw.normalizeVoiceEnabled,
      DEFAULT_AUDIO_PARAMS.normalizeVoiceEnabled
    ),
    cleanedCachePath: typeof raw.cleanedCachePath === 'string' ? raw.cleanedCachePath : null,
  };
}

export function normalizeClipMask(raw: Partial<ClipMask> | undefined): ClipMask {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MASK, points: [] };
  }
  const shape = VALID_MASK_SHAPES.has(raw.shape as MaskShape)
    ? (raw.shape as MaskShape)
    : DEFAULT_MASK.shape;
  const points = sanitizeMaskPoints(raw.points);
  const closed = typeof raw.closed === 'boolean' ? raw.closed : points.length >= 3;

  return {
    shape,
    centerX: finiteNumberOr(raw.centerX, DEFAULT_MASK.centerX, -5, 6),
    centerY: finiteNumberOr(raw.centerY, DEFAULT_MASK.centerY, -5, 6),
    width: finiteNumberOr(raw.width, DEFAULT_MASK.width, 0.01, 4),
    height: finiteNumberOr(raw.height, DEFAULT_MASK.height, 0.01, 4),
    feather: finiteNumberOr(raw.feather, DEFAULT_MASK.feather, 0, 100),
    invert: booleanOr(raw.invert, DEFAULT_MASK.invert),
    points,
    closed,
    aiMattePath:
      typeof raw.aiMattePath === 'string' && raw.aiMattePath.length > 0 ? raw.aiMattePath : null,
    aiMatteEnabled: booleanOr(raw.aiMatteEnabled, false),
    ...(typeof raw.aiMatteSourceInTicks === 'number' && Number.isSafeInteger(raw.aiMatteSourceInTicks)
      ? { aiMatteSourceInTicks: Math.max(0, raw.aiMatteSourceInTicks) }
      : {}),
  };
}

export function normalizeClipColorKey(raw: Partial<ClipColorKey> | undefined): ClipColorKey {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_COLOR_KEY };
  }
  return {
    enabled: booleanOr(raw.enabled, DEFAULT_COLOR_KEY.enabled),
    targetR: Math.round(finiteNumberOr(raw.targetR, DEFAULT_COLOR_KEY.targetR, 0, 255)),
    targetG: Math.round(finiteNumberOr(raw.targetG, DEFAULT_COLOR_KEY.targetG, 0, 255)),
    targetB: Math.round(finiteNumberOr(raw.targetB, DEFAULT_COLOR_KEY.targetB, 0, 255)),
    tolerance: finiteNumberOr(raw.tolerance, DEFAULT_COLOR_KEY.tolerance, 0, 100),
    softness: finiteNumberOr(raw.softness, DEFAULT_COLOR_KEY.softness, 0, 100),
    invert: booleanOr(raw.invert, DEFAULT_COLOR_KEY.invert),
  };
}

const VALID_SPATIAL_CONFORM = new Set<SpatialConform>(['none', 'fit', 'fill']);

export function normalizeClipTransform(
  raw: Partial<ClipTransform> | undefined,
  defaultMissingConform: SpatialConform = 'none'
): ClipTransform {
  if (!raw || typeof raw !== 'object') {
    return {
      positionX: 0,
      positionY: 0,
      scaleX: 100,
      scaleY: 100,
      uniformScale: false,
      rotationDeg: 0,
      spatialConform: defaultMissingConform,
    };
  }
  const legacyScale = (raw as { scale?: unknown }).scale;
  const hasLegacyScale = typeof legacyScale === 'number' && Number.isFinite(legacyScale);
  const fallbackScale = hasLegacyScale ? legacyScale : 100;
  const conform: SpatialConform = VALID_SPATIAL_CONFORM.has(raw.spatialConform as SpatialConform)
    ? (raw.spatialConform as SpatialConform)
    : defaultMissingConform;
  return {
    positionX: finiteNumberOr(raw.positionX, 0, -10000, 10000),
    positionY: finiteNumberOr(raw.positionY, 0, -10000, 10000),
    scaleX: finiteNumberOr(raw.scaleX, fallbackScale, 1, 2000),
    scaleY: finiteNumberOr(raw.scaleY, fallbackScale, 1, 2000),
    uniformScale: booleanOr(
      raw.uniformScale,
      hasLegacyScale && raw.scaleX === undefined && raw.scaleY === undefined
    ),
    rotationDeg: finiteNumberOr(raw.rotationDeg, 0, -3600, 3600),
    spatialConform: conform,
  };
}

export function normalizeProjectClipsAudio(
  state: ProjectState,
  defaultMissingConform: SpatialConform = 'none'
): ProjectState {
  const normalizedAssets = state.assets.map((asset) => ({
    ...asset,
    thumbnailPath:
      typeof asset.thumbnailPath === 'string' && asset.thumbnailPath.length > 0
        ? asset.thumbnailPath
        : null,
  }));
  const assetIds = new Set(normalizedAssets.map((a) => a.id));
  const clipIds = new Set(state.tracks.flatMap((t) => t.clips.map((c) => c.id)));

  const rawIn = state.sequence.inPointTicks ?? null;
  const rawOut = state.sequence.outPointTicks ?? null;
  const validRange = rawIn !== null && rawOut !== null && rawIn >= rawOut;

  const tracks = state.tracks.map((track) => {
    const normalizedClips = track.clips.map((clip): TimelineClip => {
      const cleanFadeIn =
        typeof clip.fadeInTicks === 'number' && Number.isSafeInteger(clip.fadeInTicks)
          ? Math.max(0, Math.min(clip.durationTicks, clip.fadeInTicks))
          : undefined;
      const cleanFadeOut =
        typeof clip.fadeOutTicks === 'number' && Number.isSafeInteger(clip.fadeOutTicks)
          ? Math.max(0, Math.min(clip.durationTicks, clip.fadeOutTicks))
          : undefined;
      const normalizedMasks = normalizeClipMasksStack(clip.params?.masks);
      const normalizedKf = normalizeClipKeyframes(clip.keyframes);
      const shotMatch = normalizeShotMatchParams(clip.params?.shotMatch);
      const cleanShotMatch = {
        ...shotMatch,
        referenceAssetId:
          shotMatch.referenceAssetId && assetIds.has(shotMatch.referenceAssetId)
            ? shotMatch.referenceAssetId
            : null,
        referenceClipId:
          shotMatch.referenceClipId && clipIds.has(shotMatch.referenceClipId)
            ? shotMatch.referenceClipId
            : null,
      };
      const cleanVariants = Array.isArray(clip.upscaledVariants)
        ? clip.upscaledVariants.filter((v) => v && assetIds.has(v.assetId))
        : undefined;
      const cleanOrigAsset =
        clip.originalAssetId && assetIds.has(clip.originalAssetId) ? clip.originalAssetId : undefined;
      const cleanOrigSourceIn =
        typeof clip.originalSourceInTicks === 'number' &&
        Number.isSafeInteger(clip.originalSourceInTicks) &&
        clip.originalSourceInTicks >= 0
          ? clip.originalSourceInTicks
          : undefined;
      const cleanOrigDur =
        typeof clip.originalDurationTicks === 'number' &&
        Number.isSafeInteger(clip.originalDurationTicks) &&
        clip.originalDurationTicks > 0
          ? clip.originalDurationTicks
          : undefined;
      const cleanTakes = Array.isArray(clip.takes)
        ? clip.takes.filter((t) => t && typeof t.id === 'string' && assetIds.has(t.assetId))
        : undefined;
      const cleanTakeIdx =
        cleanTakes && cleanTakes.length > 0 && typeof clip.activeTakeIndex === 'number'
          ? Math.max(0, Math.min(cleanTakes.length - 1, Math.trunc(clip.activeTakeIndex)))
          : undefined;

      const {
        fadeInTicks: _fi,
        fadeOutTicks: _fo,
        keyframes: _kf,
        originalAssetId: _oa,
        originalSourceInTicks: _osi,
        originalDurationTicks: _od,
        upscaledVariants: _uv,
        takes: _tk,
        activeTakeIndex: _ati,
        ...restClip
      } = clip;
      void _fi; void _fo; void _kf; void _oa; void _osi; void _od; void _uv; void _tk; void _ati;

      return {
        ...restClip,
        ...(cleanFadeIn !== undefined ? { fadeInTicks: cleanFadeIn } : {}),
        ...(cleanFadeOut !== undefined ? { fadeOutTicks: cleanFadeOut } : {}),
        ...(clip.title ? { title: normalizeClipTitleParams(clip.title) } : {}),
        ...(clip.isAdjustment ? { isAdjustment: true } : {}),
        ...(normalizedKf ? { keyframes: normalizedKf } : {}),
        ...(cleanOrigAsset ? { originalAssetId: cleanOrigAsset } : {}),
        ...(cleanOrigSourceIn !== undefined ? { originalSourceInTicks: cleanOrigSourceIn } : {}),
        ...(cleanOrigDur !== undefined ? { originalDurationTicks: cleanOrigDur } : {}),
        ...(cleanVariants && cleanVariants.length > 0 ? { upscaledVariants: cleanVariants } : {}),
        ...(cleanTakes && cleanTakes.length > 0 ? { takes: cleanTakes, activeTakeIndex: cleanTakeIdx ?? 0 } : {}),
        params: {
          opacity: finiteNumberOr(clip.params?.opacity, 100, 0, 100),
          blendMode: normalizeBlendMode(clip.params?.blendMode),
          speed: finiteNumberOr(clip.params?.speed, 1, 0.25, 4),
          reversed: booleanOr(clip.params?.reversed, false),
          freezeFrame: booleanOr(clip.params?.freezeFrame, false),
          transform: normalizeClipTransform(clip.params?.transform, defaultMissingConform),
          crop: normalizeClipCrop(clip.params?.crop),
          mask: normalizeClipMask(clip.params?.mask),
          ...(normalizedMasks ? { masks: normalizedMasks } : {}),
          colorKey: normalizeClipColorKey(clip.params?.colorKey),
          audio: normalizeClipAudioParams(clip.params?.audio),
          grade: normalizeGradeParams(clip.params?.grade),
          shotMatch: cleanShotMatch,
        },
      };
    });

    return pruneTrackTransitions({
      ...track,
      ...(typeof track.heightPx === 'number' && Number.isFinite(track.heightPx)
        ? {
            heightPx: Math.round(
              Math.max(MIN_TRACK_HEIGHT_PX, Math.min(MAX_TRACK_HEIGHT_PX, track.heightPx))
            ),
          }
        : {}),
      clips: normalizedClips,
    });
  });

  return {
    ...state,
    assets: normalizedAssets,
    sequence: validRange
      ? { ...state.sequence, inPointTicks: rawIn, outPointTicks: null }
      : state.sequence,
    tracks,
  };
}
