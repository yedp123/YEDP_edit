import { useEffect, useState } from 'react';
import {
  AnimatablePropertyKey,
  Ticks,
  TimelineClip,
  ticksPerFrame,
} from '../../contracts';
import {
  ParamSliderKeyframeProps,
  getBridgePlayheadTicks,
  seekBridgePlayheadTicks,
  subscribeBridgePlayheadTicks,
  useEditorStore,
} from '../../shared';
import {
  PartialClipParamsPatch,
  computeSnappedClipKeyframeOffset,
  evaluateClipParamsAtTicks,
  getKeyframeMatchToleranceTicks,
  keyframeTimeToTimelineTicks,
} from '../core';

export function useClipPlayheadTicks(clip: TimelineClip): Ticks {
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const [ticks, setTicks] = useState<Ticks>(() => getBridgePlayheadTicks());

  useEffect(() => {
    setTicks(getBridgePlayheadTicks());
    const tpf = ticksPerFrame(fps);
    let lastFrame = Math.round(getBridgePlayheadTicks() / tpf);
    return subscribeBridgePlayheadTicks((next) => {
      const nextFrame = Math.round(next / tpf);
      if (nextFrame !== lastFrame) {
        lastFrame = nextFrame;
        setTicks(next);
      }
    });
  }, [clip.id, fps]);

  return ticks;
}

export function useKeyframeSliderBinding(opts: {
  readonly clip: TimelineClip;
  readonly property: AnimatablePropertyKey;
  readonly linkedProperty?: AnimatablePropertyKey | null;
  readonly playheadTicks: Ticks;
  readonly evaluatedValue: number;
  readonly staticPatch: (val: number) => PartialClipParamsPatch;
}): {
  readonly value: number;
  readonly keyframe: ParamSliderKeyframeProps;
  readonly onBeginTransaction: () => void;
  readonly onPreview: (val: number) => void;
  readonly onCommit: () => void;
  readonly onReset: (def: number) => void;
} {
  const { clip, property, linkedProperty, playheadTicks, evaluatedValue, staticPatch } = opts;
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const points = clip.keyframes?.[property] ?? [];
  const linkedPoints = linkedProperty ? (clip.keyframes?.[linkedProperty] ?? []) : [];
  const hasKeyframes = points.length > 0;
  const hasLinkedKeyframes = linkedPoints.length > 0;
  const tol = getKeyframeMatchToleranceTicks(clip, fps);
  const curOffset = computeSnappedClipKeyframeOffset(clip, playheadTicks, fps, property);

  const matchPt = points.find((p) => Math.abs(p.sourceOffsetTicks - curOffset) <= tol);
  const prevPts = points.filter((p) => p.sourceOffsetTicks < curOffset - tol);
  const nextPts = points.filter((p) => p.sourceOffsetTicks > curOffset + tol);

  return {
    value: evaluatedValue,
    keyframe: {
      hasKeyframes,
      isAtKeyframe: Boolean(matchPt),
      hasPrev: prevPts.length > 0,
      hasNext: nextPts.length > 0,
      onToggleKeyframe: () => {
        const nowTicks = getBridgePlayheadTicks();
        const nowOffset = computeSnappedClipKeyframeOffset(clip, nowTicks, fps, property);
        const hit = points.find((p) => Math.abs(p.sourceOffsetTicks - nowOffset) <= tol);
        if (hit) {
          dispatch({
            type: 'removeKeyframe',
            clipId: clip.id,
            property,
            sourceOffsetTicks: hit.sourceOffsetTicks,
          });
        } else {
          dispatch({
            type: 'upsertKeyframe',
            clipId: clip.id,
            property,
            sourceOffsetTicks: nowOffset,
            value: evaluatedValue,
          });
        }
      },
      onPrevKeyframe: () => {
        const target = prevPts[prevPts.length - 1];
        if (target) {
          seekBridgePlayheadTicks(
            keyframeTimeToTimelineTicks(clip, target.sourceOffsetTicks, property)
          );
        }
      },
      onNextKeyframe: () => {
        const target = nextPts[0];
        if (target) {
          seekBridgePlayheadTicks(
            keyframeTimeToTimelineTicks(clip, target.sourceOffsetTicks, property)
          );
        }
      },
    },
    onBeginTransaction: beginTransaction,
    onPreview: (v) => {
      if (hasKeyframes || hasLinkedKeyframes) {
        const nowTicks = getBridgePlayheadTicks();
        if (hasKeyframes) {
          previewCommand({
            type: 'upsertKeyframe',
            clipId: clip.id,
            property,
            sourceOffsetTicks: computeSnappedClipKeyframeOffset(clip, nowTicks, fps, property),
            value: v,
          });
        }
        if (linkedProperty && hasLinkedKeyframes) {
          previewCommand({
            type: 'upsertKeyframe',
            clipId: clip.id,
            property: linkedProperty,
            sourceOffsetTicks: computeSnappedClipKeyframeOffset(
              clip,
              nowTicks,
              fps,
              linkedProperty
            ),
            value: v,
          });
        }
      } else {
        previewCommand({ type: 'updateClipParams', clipId: clip.id, params: staticPatch(v) });
      }
    },
    onCommit: () => commitTransaction(),
    onReset: (def) => {
      if (hasKeyframes) {
        const nowOffset = computeSnappedClipKeyframeOffset(
          clip,
          getBridgePlayheadTicks(),
          fps,
          property
        );
        dispatch({
          type: 'upsertKeyframe',
          clipId: clip.id,
          property,
          sourceOffsetTicks: nowOffset,
          value: def,
        });
      } else {
        dispatch({ type: 'updateClipParams', clipId: clip.id, params: staticPatch(def) });
      }
    },
  };
}

// Keep unused-import guard clean if needed
void evaluateClipParamsAtTicks;
