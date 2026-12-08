import {
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceSpanTicks,
  createDefaultClipParams,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipKeyframes,
  cloneClipTitle,
  shiftMasksPathKeyframes,
  sliceSpeedRampKeyframesForSegment,
} from './clipSplitTimingHelpers';
import { cloneClipParams, findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';
import {
  clearDanglingLinks,
  insertClipNonOverlapping,
} from './timelinePlaceMoveReducers';

export interface SplitClipAtPointsCommand {
  readonly type: 'splitClipAtPoints';
  readonly clipId: string;
  readonly cutTicksList: readonly Ticks[];
  readonly splitLinked?: boolean;
  readonly idPrefix?: string;
}

export interface UpdateAssetNotesCommand {
  readonly type: 'updateAssetNotes';
  readonly assetId: string;
  readonly notes: string;
}

export interface PlaceSourceSubclipCommand {
  readonly type: 'placeSourceSubclip';
  readonly assetId: string;
  readonly startTicks: Ticks;
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly mode: 'insert' | 'overwrite';
  readonly targetVideoTrackId?: string | null;
  readonly targetAudioTrackId?: string | null;
  readonly videoClipId: string;
  readonly audioClipId?: string;
}

export function reduceUpdateAssetNotes(
  state: ProjectState,
  cmd: UpdateAssetNotesCommand
): ProjectState {
  const idx = state.assets.findIndex((a) => a.id === cmd.assetId);
  if (idx < 0) return state;
  const target = state.assets[idx]!;
  const trimmed = cmd.notes;
  const nextMeta = { ...target.generationMeta, notes: trimmed };
  return {
    ...state,
    assets: state.assets.map((a, i) => (i === idx ? { ...a, generationMeta: nextMeta } : a)),
  };
}

function splitSingleClipIntoSegments(
  clip: TimelineClip,
  sortedCuts: readonly Ticks[],
  idBase: string
): TimelineClip[] {
  const boundaries = [
    clip.timelineStartTicks,
    ...sortedCuts,
    clip.timelineStartTicks + clip.durationTicks,
  ];
  const isFreeze = Boolean(clip.params.freezeFrame || clip.title || clip.isAdjustment);
  const speed = !isFreeze && clip.params.speed > 0 ? clip.params.speed : 1;
  const isReversed = !isFreeze && Boolean(clip.params.reversed);
  const totalSourceSpan = computeClipSourceSpanTicks(clip, clip.durationTicks);

  const segments: TimelineClip[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i]!;
    const segEnd = boundaries[i + 1]!;
    const segDur = segEnd - segStart;
    if (segDur <= 0) continue;
    const offsetFromClipStart = segStart - clip.timelineStartTicks;
    const endFromClipStart = segEnd - clip.timelineStartTicks;
    const segSourceIn = isFreeze
      ? clip.sourceInTicks
      : isReversed
        ? clip.sourceInTicks + Math.max(0, totalSourceSpan - computeClipSourceSpanTicks(clip, endFromClipStart))
        : clip.sourceInTicks + computeClipSourceSpanTicks(clip, offsetFromClipStart);

    const kfShift = isFreeze ? -offsetFromClipStart : 0;
    const clonedTitle = cloneClipTitle(clip.title);
    const segParams = shiftMasksPathKeyframes(cloneClipParams(clip.params), kfShift);
    const baseKf = cloneClipKeyframes(clip.keyframes, kfShift);
    const segKf = sliceSpeedRampKeyframesForSegment(baseKf, speed, offsetFromClipStart, endFromClipStart);
    segments.push(
      clampClipFadesToDuration({
        ...clip,
        id: i === 0 ? clip.id : `${idBase}-${i}`,
        timelineStartTicks: segStart,
        durationTicks: segDur,
        sourceInTicks: segSourceIn,
        params: segParams,
        fadeInTicks: i === 0 ? clip.fadeInTicks : undefined,
        fadeOutTicks: i === boundaries.length - 2 ? clip.fadeOutTicks : undefined,
        ...(clonedTitle ? { title: clonedTitle } : {}),
        ...(segKf ? { keyframes: segKf } : {}),
      })
    );
  }
  return segments;
}

export function reduceSplitClipAtPoints(
  state: ProjectState,
  cmd: SplitClipAtPointsCommand
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || cmd.cutTicksList.length === 0) return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const clipStart = loc.clip.timelineStartTicks;
  const clipEnd = clipStart + loc.clip.durationTicks;
  const uniqueCuts = Array.from(
    new Set(
      cmd.cutTicksList
        .map((t) => snapTicksToFrame(t, fps))
        .filter((t) => t >= clipStart + tpf && t <= clipEnd - tpf)
    )
  ).sort((a, b) => a - b);

  if (uniqueCuts.length === 0) return state;

  const base = cmd.idPrefix ?? `${loc.clip.id}-sc`;
  const primarySegs = splitSingleClipIntoSegments(loc.clip, uniqueCuts, base);
  if (primarySegs.length <= 1) return state;

  const partnerLoc =
    cmd.splitLinked !== false && loc.clip.linkedClipId
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;
  const canSplitPartner = Boolean(
    partnerLoc &&
      !partnerLoc.track.locked &&
      partnerLoc.clip.timelineStartTicks === clipStart &&
      partnerLoc.clip.durationTicks === loc.clip.durationTicks
  );
  const partnerSegs =
    canSplitPartner && partnerLoc
      ? splitSingleClipIntoSegments(partnerLoc.clip, uniqueCuts, `${partnerLoc.clip.id}-sc`)
      : [];

  const linkedPrimary = primarySegs.map((seg, i) => ({
    ...seg,
    linkedClipId: partnerSegs[i]?.id ?? (i === 0 ? seg.linkedClipId : null),
  }));
  const linkedPartner = partnerSegs.map((seg, i) => ({
    ...seg,
    linkedClipId: linkedPrimary[i]?.id ?? null,
  }));

  return {
    ...state,
    tracks: state.tracks.map((track) => {
      if (track.id === loc.track.id) {
        const nextClips = track.clips
          .flatMap((c) => (c.id === loc.clip.id ? linkedPrimary : [c]))
          .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
        return pruneTrackTransitions({ ...track, clips: nextClips });
      }
      if (canSplitPartner && partnerLoc && track.id === partnerLoc.track.id) {
        const nextClips = track.clips
          .flatMap((c) => (c.id === partnerLoc.clip.id ? linkedPartner : [c]))
          .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
        return pruneTrackTransitions({ ...track, clips: nextClips });
      }
      return track;
    }),
  };
}

function rippleShiftTrackForInsert(
  track: TimelineTrack,
  insertStart: Ticks,
  insertDuration: Ticks
): TimelineTrack {
  const shifted: TimelineClip[] = [];
  for (const clip of track.clips) {
    const clipEnd = clip.timelineStartTicks + clip.durationTicks;
    if (clipEnd <= insertStart) {
      shifted.push(clip);
    } else if (clip.timelineStartTicks >= insertStart) {
      shifted.push({ ...clip, timelineStartTicks: clip.timelineStartTicks + insertDuration });
    } else {
      const [left, right] = splitSingleClipIntoSegments(
        clip,
        [insertStart],
        `${clip.id}-ins`
      );
      if (left) shifted.push({ ...left, linkedClipId: null });
      if (right) {
        shifted.push({
          ...right,
          timelineStartTicks: right.timelineStartTicks + insertDuration,
          linkedClipId: null,
        });
      }
    }
  }
  return pruneTrackTransitions({ ...track, clips: shifted });
}

export function reducePlaceSourceSubclip(
  state: ProjectState,
  cmd: PlaceSourceSubclipCommand
): ProjectState {
  const asset = findAssetById(state, cmd.assetId);
  if (!asset || asset.isOffline) return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const startTicks = Math.max(0, snapTicksToFrame(cmd.startTicks, fps));
  const rawSourceIn = Math.max(0, snapTicksToFrame(cmd.sourceInTicks, fps));
  const boundedSourceIn =
    asset.kind !== 'image' && asset.durationTicks > 0
      ? Math.min(Math.max(0, asset.durationTicks - tpf), rawSourceIn)
      : rawSourceIn;
  const maxDur =
    asset.kind !== 'image' && asset.durationTicks > 0
      ? Math.max(tpf, snapTicksToFrame(asset.durationTicks - boundedSourceIn, fps, 'floor'))
      : Number.MAX_SAFE_INTEGER;
  const durationTicks = Math.max(tpf, Math.min(maxDur, snapTicksToFrame(cmd.durationTicks, fps)));

  const videoTrack =
    (asset.hasVideo || asset.kind === 'image')
      ? state.tracks.find((t) => t.id === cmd.targetVideoTrackId && t.kind === 'video' && !t.locked) ??
        [...state.tracks].reverse().find((t) => t.kind === 'video' && !t.locked)
      : undefined;
  const audioTrack = asset.hasAudio
    ? state.tracks.find((t) => t.id === cmd.targetAudioTrackId && t.kind === 'audio' && !t.locked) ??
      state.tracks.find((t) => t.kind === 'audio' && !t.locked)
    : undefined;

  if (!videoTrack && !audioTrack) return state;

  const vId = videoTrack ? cmd.videoClipId : null;
  const aId = audioTrack ? (cmd.audioClipId ?? `${cmd.videoClipId}-a`) : null;

  const tracks = state.tracks.map((track) => {
    let cur = track;
    const isV = videoTrack?.id === track.id;
    const isA = audioTrack?.id === track.id;
    if (!isV && !isA) return cur;

    if (cmd.mode === 'insert') {
      cur = rippleShiftTrackForInsert(cur, startTicks, durationTicks);
    }
    const newClip: TimelineClip = {
      id: isV ? vId! : aId!,
      assetId: asset.id,
      trackId: track.id,
      name: asset.name,
      timelineStartTicks: startTicks,
      durationTicks,
      sourceInTicks: boundedSourceIn,
      linkedClipId: isV ? aId : vId,
      params: createDefaultClipParams(),
    };
    const nextClips = insertClipNonOverlapping(cur.clips, newClip);
    return pruneTrackTransitions({ ...cur, clips: nextClips });
  });

  return { ...state, tracks: clearDanglingLinks(tracks) };
}
