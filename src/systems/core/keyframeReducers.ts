import {
  AnimatablePropertyKey,
  ClipKeyframeMap,
  ClipMaskLayer,
  DEFAULT_MASK,
  KeyframeEasing,
  KeyframePoint,
  MaskPathKeyframe,
  ProjectState,
  Ticks,
  TimelineClip,
} from '../../contracts';
import { getKeyframeMatchToleranceTicks } from './keyframeEval';
import { findClipLocation } from './projectFactory';

export type KeyframeCommand =
  | {
      readonly type: 'upsertKeyframe';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
      readonly sourceOffsetTicks: Ticks;
      readonly value: number;
      readonly easing?: KeyframeEasing;
    }
  | {
      readonly type: 'removeKeyframe';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
      readonly sourceOffsetTicks: Ticks;
    }
  | {
      readonly type: 'moveKeyframe';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
      readonly fromOffsetTicks: Ticks;
      readonly toOffsetTicks: Ticks;
    }
  | {
      readonly type: 'setKeyframeEasing';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
      readonly sourceOffsetTicks: Ticks;
      readonly easing: KeyframeEasing;
    }
  | {
      readonly type: 'clearPropertyKeyframes';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
    }
  | {
      readonly type: 'setPropertyKeyframes';
      readonly clipId: string;
      readonly property: AnimatablePropertyKey;
      readonly keyframes: readonly KeyframePoint[];
    }
  | {
      readonly type: 'setClipMasks';
      readonly clipId: string;
      readonly masks: readonly ClipMaskLayer[];
    }
  | {
      readonly type: 'upsertMaskPathKeyframe';
      readonly clipId: string;
      readonly maskId: string;
      readonly keyframe: MaskPathKeyframe;
    }
  | {
      readonly type: 'removeMaskPathKeyframe';
      readonly clipId: string;
      readonly maskId: string;
      readonly sourceOffsetTicks: Ticks;
    };

function mapClipById(
  state: ProjectState,
  clipId: string,
  updater: (clip: TimelineClip) => TimelineClip
): ProjectState {
  const loc = findClipLocation(state, clipId);
  if (!loc || loc.track.locked) return state;
  const nextClip = updater(loc.clip);
  if (nextClip === loc.clip) return state;
  const tracks = state.tracks.map((track, tIdx) => {
    if (tIdx !== loc.trackIndex) return track;
    return {
      ...track,
      clips: track.clips.map((c, cIdx) => (cIdx === loc.clipIndex ? nextClip : c)),
    };
  });
  return { ...state, tracks };
}

function sortPoints(points: readonly KeyframePoint[]): readonly KeyframePoint[] {
  return [...points].sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks);
}

export function reduceKeyframeCommand(
  state: ProjectState,
  cmd: KeyframeCommand
): ProjectState {
  switch (cmd.type) {
    case 'upsertKeyframe':
      return mapClipById(state, cmd.clipId, (clip) => {
        const tol = getKeyframeMatchToleranceTicks(clip, state.sequence.fps);
        const existing = clip.keyframes?.[cmd.property] ?? [];
        const idx = existing.findIndex(
          (k) => Math.abs(k.sourceOffsetTicks - cmd.sourceOffsetTicks) <= tol
        );
        const nextPoint: KeyframePoint = {
          sourceOffsetTicks: idx >= 0 ? existing[idx]!.sourceOffsetTicks : Math.max(0, cmd.sourceOffsetTicks),
          value: cmd.value,
          easing: cmd.easing ?? (idx >= 0 ? existing[idx]!.easing : 'linear'),
        };
        const nextList =
          idx >= 0
            ? existing.map((k, i) => (i === idx ? nextPoint : k))
            : sortPoints([...existing, nextPoint]);
        return {
          ...clip,
          keyframes: { ...(clip.keyframes ?? {}), [cmd.property]: nextList },
        };
      });

    case 'removeKeyframe':
      return mapClipById(state, cmd.clipId, (clip) => {
        const tol = getKeyframeMatchToleranceTicks(clip, state.sequence.fps);
        const existing = clip.keyframes?.[cmd.property];
        if (!existing) return clip;
        const nextList = existing.filter(
          (k) => Math.abs(k.sourceOffsetTicks - cmd.sourceOffsetTicks) > tol
        );
        const nextMap: ClipKeyframeMap = { ...(clip.keyframes ?? {}) };
        if (nextList.length === 0) {
          delete nextMap[cmd.property];
        } else {
          nextMap[cmd.property] = nextList;
        }
        return { ...clip, keyframes: nextMap };
      });

    case 'moveKeyframe':
      return mapClipById(state, cmd.clipId, (clip) => {
        const existing = clip.keyframes?.[cmd.property];
        if (!existing) return clip;
        const moving = existing.find((k) => k.sourceOffsetTicks === cmd.fromOffsetTicks);
        if (!moving) return clip;
        const targetOffset = Math.max(0, cmd.toOffsetTicks);
        const filtered = existing.filter(
          (k) => k.sourceOffsetTicks !== cmd.fromOffsetTicks && k.sourceOffsetTicks !== targetOffset
        );
        const nextList = sortPoints([...filtered, { ...moving, sourceOffsetTicks: targetOffset }]);
        return {
          ...clip,
          keyframes: { ...(clip.keyframes ?? {}), [cmd.property]: nextList },
        };
      });

    case 'setKeyframeEasing':
      return mapClipById(state, cmd.clipId, (clip) => {
        const existing = clip.keyframes?.[cmd.property];
        if (!existing) return clip;
        const nextList = existing.map((k) =>
          k.sourceOffsetTicks === cmd.sourceOffsetTicks ? { ...k, easing: cmd.easing } : k
        );
        return {
          ...clip,
          keyframes: { ...(clip.keyframes ?? {}), [cmd.property]: nextList },
        };
      });

    case 'clearPropertyKeyframes':
      return mapClipById(state, cmd.clipId, (clip) => {
        if (!clip.keyframes) return clip;
        const nextMap: ClipKeyframeMap = { ...clip.keyframes };
        delete nextMap[cmd.property];
        return { ...clip, keyframes: nextMap };
      });

    case 'setPropertyKeyframes':
      return mapClipById(state, cmd.clipId, (clip) => {
        const nextMap: ClipKeyframeMap = { ...(clip.keyframes ?? {}) };
        if (cmd.keyframes.length === 0) {
          delete nextMap[cmd.property];
        } else {
          nextMap[cmd.property] = sortPoints(cmd.keyframes);
        }
        return { ...clip, keyframes: nextMap };
      });

    case 'setClipMasks':
      return mapClipById(state, cmd.clipId, (clip) => {
        const firstActive = cmd.masks.find((m) => m.enabled && m.shape !== 'none');
        return {
          ...clip,
          params: {
            ...clip.params,
            masks: cmd.masks,
            mask: firstActive
              ? {
                  ...clip.params.mask,
                  shape: firstActive.shape,
                  centerX: firstActive.centerX,
                  centerY: firstActive.centerY,
                  width: firstActive.width,
                  height: firstActive.height,
                  feather: firstActive.feather,
                  invert: firstActive.invert,
                  points: firstActive.points,
                  closed: firstActive.closed,
                }
              : {
                  ...DEFAULT_MASK,
                  aiMattePath: clip.params.mask.aiMattePath,
                  aiMatteEnabled: clip.params.mask.aiMatteEnabled,
                  aiMatteSourceInTicks: clip.params.mask.aiMatteSourceInTicks,
                },
          },
        };
      });

    case 'upsertMaskPathKeyframe':
      return mapClipById(state, cmd.clipId, (clip) => {
        const tol = getKeyframeMatchToleranceTicks(clip, state.sequence.fps);
        const masks = clip.params.masks ?? [];
        const nextMasks = masks.map((m) => {
          if (m.id !== cmd.maskId) return m;
          const kfs = m.pathKeyframes ?? [];
          const idx = kfs.findIndex(
            (k) => Math.abs(k.sourceOffsetTicks - cmd.keyframe.sourceOffsetTicks) <= tol
          );
          const mergedKf =
            idx >= 0
              ? { ...cmd.keyframe, sourceOffsetTicks: kfs[idx]!.sourceOffsetTicks }
              : cmd.keyframe;
          const nextKfs =
            idx >= 0
              ? kfs.map((k, i) => (i === idx ? mergedKf : k))
              : [...kfs, mergedKf].sort(
                  (a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks
                );
          return { ...m, pathKeyframes: nextKfs };
        });
        return { ...clip, params: { ...clip.params, masks: nextMasks } };
      });

    case 'removeMaskPathKeyframe':
      return mapClipById(state, cmd.clipId, (clip) => {
        const tol = getKeyframeMatchToleranceTicks(clip, state.sequence.fps);
        const masks = clip.params.masks ?? [];
        const nextMasks = masks.map((m) => {
          if (m.id !== cmd.maskId || !m.pathKeyframes) return m;
          return {
            ...m,
            pathKeyframes: m.pathKeyframes.filter(
              (k) => Math.abs(k.sourceOffsetTicks - cmd.sourceOffsetTicks) > tol
            ),
          };
        });
        return { ...clip, params: { ...clip.params, masks: nextMasks } };
      });
  }
}
