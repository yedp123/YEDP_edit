import {
  ClipAudioParams,
  ClipColorKey,
  ClipCrop,
  ClipMask,
  ClipParams,
  ClipShotMatchParams,
  ClipTransform,
  createDefaultClipParams,
  DEFAULT_COLOR_KEY,
  DEFAULT_SEQUENCE_SETTINGS,
  GradeParams,
  MediaAsset,
  PROJECT_SCHEMA_VERSION,
  ProjectFolder,
  ProjectState,
  SequenceSettings,
  Ticks,
  TimelineClip,
  TimelineTrack,
} from '../../contracts';

export interface PartialClipParamsPatch {
  readonly opacity?: number;
  readonly blendMode?: ClipParams['blendMode'];
  readonly speed?: number;
  readonly reversed?: boolean;
  readonly freezeFrame?: boolean;
  readonly transform?: Partial<ClipTransform>;
  readonly crop?: Partial<ClipCrop>;
  readonly mask?: Partial<ClipMask>;
  readonly colorKey?: Partial<ClipColorKey>;
  readonly audio?: Partial<ClipAudioParams>;
  readonly grade?: Partial<GradeParams>;
  readonly shotMatch?: Partial<ClipShotMatchParams>;
}

export interface CreateProjectOptions {
  readonly projectId?: string;
  readonly projectName?: string;
  readonly createdAtIso?: string;
  readonly sequence?: Partial<SequenceSettings>;
  readonly createDefaultFolders?: boolean;
}

export const DEFAULT_PROJECT_FOLDERS: readonly ProjectFolder[] = Object.freeze([
  Object.freeze({ id: 'folder-shots', name: 'Shots', parentId: null }),
  Object.freeze({ id: 'folder-audio', name: 'Audio', parentId: null }),
  Object.freeze({ id: 'folder-images', name: 'Images', parentId: null }),
  Object.freeze({ id: 'folder-references', name: 'References', parentId: null }),
]);

export function createDefaultTracks(): TimelineTrack[] {
  return [
    {
      id: 'track-v2',
      name: 'VIDEO 02',
      kind: 'video',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    },
    {
      id: 'track-v1',
      name: 'VIDEO 01',
      kind: 'video',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    },
    {
      id: 'track-a1',
      name: 'AUDIO 01',
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    },
    {
      id: 'track-a2',
      name: 'AUDIO 02',
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    },
  ];
}

export function createEmptyProject(options: CreateProjectOptions = {}): ProjectState {
  const timestamp = options.createdAtIso ?? '2026-01-01T00:00:00.000Z';
  const sequence: SequenceSettings = {
    width: options.sequence?.width ?? DEFAULT_SEQUENCE_SETTINGS.width,
    height: options.sequence?.height ?? DEFAULT_SEQUENCE_SETTINGS.height,
    fps: options.sequence?.fps
      ? { num: options.sequence.fps.num, den: options.sequence.fps.den }
      : { ...DEFAULT_SEQUENCE_SETTINGS.fps },
    sampleRateHz: options.sequence?.sampleRateHz ?? DEFAULT_SEQUENCE_SETTINGS.sampleRateHz,
    backgroundColor:
      options.sequence?.backgroundColor ?? DEFAULT_SEQUENCE_SETTINGS.backgroundColor ?? '#000000',
    inPointTicks: options.sequence?.inPointTicks ?? null,
    outPointTicks: options.sequence?.outPointTicks ?? null,
  };

  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    projectId: options.projectId ?? 'proj-default',
    projectName: options.projectName ?? 'Untitled Project',
    createdAtIso: timestamp,
    updatedAtIso: timestamp,
    sequence,
    folders: options.createDefaultFolders
      ? DEFAULT_PROJECT_FOLDERS.map((f) => ({ ...f }))
      : [],
    assets: [],
    tracks: createDefaultTracks(),
    markers: [],
  };
}

export function cloneClipParams(params: ClipParams): ClipParams {
  const rawPoints = params.mask.points ?? [];
  return {
    opacity: params.opacity,
    blendMode: params.blendMode,
    speed: typeof params.speed === 'number' ? params.speed : 1,
    reversed: Boolean(params.reversed),
    freezeFrame: Boolean(params.freezeFrame),
    transform: { ...params.transform },
    crop: { ...params.crop },
    mask: {
      ...params.mask,
      points: rawPoints.map((p) => ({ x: p.x, y: p.y })),
    },
    ...(params.masks
      ? {
          masks: params.masks.map((m) => ({
            ...m,
            points: m.points.map((p) => ({ x: p.x, y: p.y })),
            ...(m.pathKeyframes
              ? {
                  pathKeyframes: m.pathKeyframes.map((kf) => ({
                    ...kf,
                    points: kf.points.map((p) => ({ x: p.x, y: p.y })),
                  })),
                }
              : {}),
          })),
        }
      : {}),
    colorKey: params.colorKey ? { ...params.colorKey } : { ...DEFAULT_COLOR_KEY },
    audio: { ...params.audio },
    grade: { ...params.grade },
    shotMatch: { ...params.shotMatch },
  };
}

export function mergeClipParams(
  base: ClipParams | undefined,
  patch: PartialClipParamsPatch | undefined
): ClipParams {
  const initial = base ? cloneClipParams(base) : createDefaultClipParams();
  if (!patch) return initial;

  const transform: ClipTransform = patch.transform
    ? { ...initial.transform, ...patch.transform }
    : initial.transform;

  const mergedMask: ClipMask = patch.mask
    ? {
        ...initial.mask,
        ...patch.mask,
        points: patch.mask.points
          ? patch.mask.points.map((p) => ({ x: p.x, y: p.y }))
          : initial.mask.points,
      }
    : initial.mask;

  return {
    opacity: patch.opacity ?? initial.opacity,
    blendMode: patch.blendMode ?? initial.blendMode,
    speed: patch.speed ?? initial.speed,
    reversed: patch.reversed ?? initial.reversed,
    freezeFrame: patch.freezeFrame ?? initial.freezeFrame ?? false,
    transform,
    crop: patch.crop ? { ...initial.crop, ...patch.crop } : initial.crop,
    mask: mergedMask,
    ...(initial.masks ? { masks: initial.masks } : {}),
    colorKey: patch.colorKey ? { ...initial.colorKey, ...patch.colorKey } : initial.colorKey,
    audio: patch.audio ? { ...initial.audio, ...patch.audio } : initial.audio,
    grade: patch.grade ? { ...initial.grade, ...patch.grade } : initial.grade,
    shotMatch: patch.shotMatch ? { ...initial.shotMatch, ...patch.shotMatch } : initial.shotMatch,
  };
}

export interface ClipLocation {
  readonly trackIndex: number;
  readonly clipIndex: number;
  readonly track: TimelineTrack;
  readonly clip: TimelineClip;
}

export function findClipLocation(state: ProjectState, clipId: string): ClipLocation | null {
  for (let t = 0; t < state.tracks.length; t++) {
    const track = state.tracks[t];
    if (!track) continue;
    for (let c = 0; c < track.clips.length; c++) {
      const clip = track.clips[c];
      if (clip && clip.id === clipId) {
        return { trackIndex: t, clipIndex: c, track, clip };
      }
    }
  }
  return null;
}

export function findAssetById(state: ProjectState, assetId: string): MediaAsset | null {
  return state.assets.find((a) => a.id === assetId) ?? null;
}

export function getTimelineDurationTicks(state: ProjectState): Ticks {
  let maxEnd = 0;
  for (const track of state.tracks) {
    for (const clip of track.clips) {
      const end = clip.timelineStartTicks + clip.durationTicks;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return maxEnd;
}
