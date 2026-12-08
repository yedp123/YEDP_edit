import { KeyframePoint, ProjectState } from '../../contracts';

export interface AutoReframeClipUpdate {
  readonly clipId: string;
  readonly posXKeyframes?: readonly KeyframePoint[];
  readonly posYKeyframes?: readonly KeyframePoint[];
  readonly titleFontSize?: number;
}

export interface AutoReframeSequenceCommand {
  readonly type: 'autoReframeSequence';
  readonly width: number;
  readonly height: number;
  readonly clipUpdates: readonly AutoReframeClipUpdate[];
}

export function reduceAutoReframeSequence(
  state: ProjectState,
  cmd: AutoReframeSequenceCommand
): ProjectState {
  const newW = Math.max(64, Math.round(cmd.width));
  const newH = Math.max(64, Math.round(cmd.height));
  const updateMap = new Map(cmd.clipUpdates.map((u) => [u.clipId, u]));

  const nextTracks = state.tracks.map((track) => {
    if (track.kind !== 'video' || track.locked) return track;
    return {
      ...track,
      clips: track.clips.map((clip) => {
        const upd = updateMap.get(clip.id);
        if (clip.title) {
          const nextTitle =
            upd?.titleFontSize !== undefined
              ? { ...clip.title, fontSize: Math.max(12, Math.round(upd.titleFontSize)) }
              : clip.title;
          return {
            ...clip,
            title: nextTitle,
            params: {
              ...clip.params,
              transform: { ...clip.params.transform, positionX: 0, positionY: 0 },
            },
          };
        }
        if (clip.isAdjustment) return clip;

        const nextKeyframes = { ...(clip.keyframes ?? {}) };
        if (upd?.posXKeyframes && upd.posXKeyframes.length > 0) {
          nextKeyframes['transform.positionX'] = upd.posXKeyframes;
        } else {
          delete nextKeyframes['transform.positionX'];
        }
        if (upd?.posYKeyframes && upd.posYKeyframes.length > 0) {
          nextKeyframes['transform.positionY'] = upd.posYKeyframes;
        } else {
          delete nextKeyframes['transform.positionY'];
        }

        const firstX = upd?.posXKeyframes?.[0]?.value ?? 0;
        const firstY = upd?.posYKeyframes?.[0]?.value ?? 0;

        return {
          ...clip,
          params: {
            ...clip.params,
            transform: {
              ...clip.params.transform,
              spatialConform: 'fill' as const,
              positionX: firstX,
              positionY: firstY,
            },
          },
          keyframes: Object.keys(nextKeyframes).length > 0 ? nextKeyframes : undefined,
        };
      }),
    };
  });

  return {
    ...state,
    sequence: {
      ...state.sequence,
      width: newW,
      height: newH,
    },
    tracks: nextTracks,
  };
}
