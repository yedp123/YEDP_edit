import {
  PROJECT_SCHEMA_VERSION,
  ProjectState,
  TimelineClip,
  isValidRationalFps,
  isValidTicks,
} from '../../contracts';
import { normalizeProjectClipsAudio } from './serializerHelpers';
import { VALID_FOLDER_COLORS } from './folderReducers';

export const PROJECT_FILE_EXTENSION = '.yedp.json';

export class ProjectSerializationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectSerializationError';
  }
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function assertNonEmptyString(val: unknown, field: string): string {
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new ProjectSerializationError(`Invalid or empty string at "${field}"`);
  }
  return val;
}

function assertFolderHierarchyValid(state: ProjectState): void {
  const folderMap = new Map<string, string | null>();
  for (const folder of state.folders) {
    assertNonEmptyString(folder.id, 'folder.id');
    assertNonEmptyString(folder.name, 'folder.name');
    if (folder.color !== undefined && !VALID_FOLDER_COLORS.has(folder.color)) {
      throw new ProjectSerializationError(
        `Invalid folder color "${String(folder.color)}" on "${folder.id}"`
      );
    }
    if (folderMap.has(folder.id)) {
      throw new ProjectSerializationError(`Duplicate folder id "${folder.id}"`);
    }
    folderMap.set(folder.id, folder.parentId);
  }
  for (const folder of state.folders) {
    let cursor = folder.parentId;
    const seen = new Set<string>([folder.id]);
    while (cursor !== null) {
      if (!folderMap.has(cursor)) {
        throw new ProjectSerializationError(
          `Folder "${folder.id}" references missing parentId "${cursor}"`
        );
      }
      if (seen.has(cursor)) {
        throw new ProjectSerializationError(`Circular folder parent chain at "${folder.id}"`);
      }
      seen.add(cursor);
      cursor = folderMap.get(cursor) ?? null;
    }
  }
}

function assertTracksAndClipsValid(state: ProjectState, assetIds: ReadonlySet<string>): void {
  const trackIds = new Set<string>();
  const clipsById = new Map<string, { clip: TimelineClip; trackId: string }>();

  for (const track of state.tracks) {
    assertNonEmptyString(track.id, 'track.id');
    assertNonEmptyString(track.name, 'track.name');
    if (trackIds.has(track.id)) {
      throw new ProjectSerializationError(`Duplicate track id "${track.id}"`);
    }
    trackIds.add(track.id);
    if (track.kind !== 'video' && track.kind !== 'audio') {
      throw new ProjectSerializationError(`Invalid track kind "${String(track.kind)}"`);
    }

    let prevEnd = 0;
    for (let i = 0; i < track.clips.length; i++) {
      const clip = track.clips[i];
      if (!clip) {
        throw new ProjectSerializationError(`Empty clip slot on track "${track.id}"`);
      }
      assertNonEmptyString(clip.id, 'clip.id');
      if (clipsById.has(clip.id)) {
        throw new ProjectSerializationError(`Duplicate clip id "${clip.id}"`);
      }
      if (clip.trackId !== track.id) {
        throw new ProjectSerializationError(
          `Clip "${clip.id}" trackId "${clip.trackId}" does not match parent track "${track.id}"`
        );
      }
      if (!clip.title && !clip.isAdjustment && !assetIds.has(clip.assetId)) {
        throw new ProjectSerializationError(
          `Clip "${clip.id}" references missing assetId "${clip.assetId}"`
        );
      }
      if (!isValidTicks(clip.timelineStartTicks) || clip.timelineStartTicks < 0) {
        throw new ProjectSerializationError(`Invalid timelineStartTicks on clip "${clip.id}"`);
      }
      if (!isValidTicks(clip.durationTicks) || clip.durationTicks <= 0) {
        throw new ProjectSerializationError(`Invalid durationTicks on clip "${clip.id}"`);
      }
      if (!isValidTicks(clip.sourceInTicks) || clip.sourceInTicks < 0) {
        throw new ProjectSerializationError(`Invalid sourceInTicks on clip "${clip.id}"`);
      }
      if (i > 0 && clip.timelineStartTicks < prevEnd) {
        throw new ProjectSerializationError(
          `Overlapping or unsorted clips on track "${track.id}" at clip "${clip.id}"`
        );
      }
      prevEnd = clip.timelineStartTicks + clip.durationTicks;
      clipsById.set(clip.id, { clip, trackId: track.id });
    }

    for (const tr of track.transitions) {
      assertNonEmptyString(tr.id, 'transition.id');
      if (!isValidTicks(tr.durationTicks) || tr.durationTicks <= 0) {
        throw new ProjectSerializationError(`Invalid durationTicks on transition "${tr.id}"`);
      }
    }
  }

  for (const [id, entry] of clipsById.entries()) {
    const partnerId = entry.clip.linkedClipId;
    if (partnerId !== null) {
      const partner = clipsById.get(partnerId);
      if (!partner || partner.clip.linkedClipId !== id) {
        throw new ProjectSerializationError(
          `Asymmetric or broken linkedClipId between "${id}" and "${partnerId}"`
        );
      }
    }
  }
}

export function validateProjectState(
  candidate: unknown,
  defaultMissingConform: 'none' | 'fit' = 'none'
): ProjectState {
  if (!isRecord(candidate)) {
    throw new ProjectSerializationError('Project root must be a JSON object');
  }
  if (candidate.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    throw new ProjectSerializationError(
      `Unsupported schemaVersion "${String(candidate.schemaVersion)}" (expected ${PROJECT_SCHEMA_VERSION})`
    );
  }
  assertNonEmptyString(candidate.projectId, 'projectId');
  assertNonEmptyString(candidate.projectName, 'projectName');
  assertNonEmptyString(candidate.createdAtIso, 'createdAtIso');
  assertNonEmptyString(candidate.updatedAtIso, 'updatedAtIso');

  if (!isRecord(candidate.sequence)) {
    throw new ProjectSerializationError('Missing sequence settings');
  }
  const seq = candidate.sequence;
  if (
    typeof seq.width !== 'number' ||
    !Number.isSafeInteger(seq.width) ||
    seq.width <= 0 ||
    typeof seq.height !== 'number' ||
    !Number.isSafeInteger(seq.height) ||
    seq.height <= 0 ||
    typeof seq.sampleRateHz !== 'number' ||
    !Number.isSafeInteger(seq.sampleRateHz) ||
    seq.sampleRateHz <= 0 ||
    !isValidRationalFps(seq.fps)
  ) {
    throw new ProjectSerializationError('Invalid sequence resolution, FPS, or sampleRateHz');
  }
  if (
    seq.backgroundColor !== undefined &&
    (typeof seq.backgroundColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(seq.backgroundColor))
  ) {
    throw new ProjectSerializationError('Invalid sequence backgroundColor');
  }
  if (
    seq.inPointTicks !== undefined &&
    seq.inPointTicks !== null &&
    (!isValidTicks(seq.inPointTicks) || seq.inPointTicks < 0)
  ) {
    throw new ProjectSerializationError('Invalid sequence inPointTicks');
  }
  if (
    seq.outPointTicks !== undefined &&
    seq.outPointTicks !== null &&
    (!isValidTicks(seq.outPointTicks) || seq.outPointTicks < 0)
  ) {
    throw new ProjectSerializationError('Invalid sequence outPointTicks');
  }

  if (
    !Array.isArray(candidate.folders) ||
    !Array.isArray(candidate.assets) ||
    !Array.isArray(candidate.tracks) ||
    !Array.isArray(candidate.markers)
  ) {
    throw new ProjectSerializationError('folders, assets, tracks, and markers must be arrays');
  }

  const typed = candidate as unknown as ProjectState;
  assertFolderHierarchyValid(typed);

  const folderIds = new Set(typed.folders.map((f) => f.id));
  const assetIds = new Set<string>();
  for (const asset of typed.assets) {
    assertNonEmptyString(asset.id, 'asset.id');
    assertNonEmptyString(asset.name, 'asset.name');
    assertNonEmptyString(asset.filePath, 'asset.filePath');
    if (assetIds.has(asset.id)) {
      throw new ProjectSerializationError(`Duplicate asset id "${asset.id}"`);
    }
    if (asset.folderId !== null && !folderIds.has(asset.folderId)) {
      throw new ProjectSerializationError(
        `Asset "${asset.id}" references missing folderId "${asset.folderId}"`
      );
    }
    if (!isValidTicks(asset.durationTicks) || asset.durationTicks < 0) {
      throw new ProjectSerializationError(`Invalid integer durationTicks on asset "${asset.id}"`);
    }
    if (asset.fps !== null && !isValidRationalFps(asset.fps)) {
      throw new ProjectSerializationError(`Invalid fps on asset "${asset.id}"`);
    }
    assetIds.add(asset.id);
  }

  assertTracksAndClipsValid(typed, assetIds);

  const markerIds = new Set<string>();
  for (const marker of typed.markers) {
    assertNonEmptyString(marker.id, 'marker.id');
    if (markerIds.has(marker.id)) {
      throw new ProjectSerializationError(`Duplicate marker id "${marker.id}"`);
    }
    if (!isValidTicks(marker.positionTicks) || marker.positionTicks < 0) {
      throw new ProjectSerializationError(`Invalid positionTicks on marker "${marker.id}"`);
    }
    markerIds.add(marker.id);
  }

  const cloned = JSON.parse(JSON.stringify(typed)) as ProjectState;
  return normalizeProjectClipsAudio(cloned, defaultMissingConform);
}

export function serializeProject(state: ProjectState): string {
  const validated = validateProjectState(state, 'none');
  return `${JSON.stringify(validated, null, 2)}\n`;
}

export function deserializeProject(jsonText: string): ProjectState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ProjectSerializationError(`Failed to parse .yedp.json: ${detail}`);
  }
  return validateProjectState(parsed, 'fit');
}
