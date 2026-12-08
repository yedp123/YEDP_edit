import { describe, expect, it } from 'vitest';
import { TICKS_PER_SECOND, createDefaultClipParams } from '../../src/contracts';
import {
  createEmptyProject,
  deserializeProject,
  evaluateClipParamsAtTicks,
  getEffectiveClipMasks,
  patchMaskInStack,
  reduceEditorCommand,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/compositorExportRunner';

describe('Step 7F — Keyframes & Multi-Mask Stack', () => {
  it('evaluates linear, ease-in-out, and hold keyframes accurately', () => {
    let project = createEmptyProject({ projectName: 'KF Test' });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });

    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'opacity',
      sourceOffsetTicks: 0,
      value: 0,
      easing: 'linear',
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'opacity',
      sourceOffsetTicks: 2 * TICKS_PER_SECOND,
      value: 100,
      easing: 'hold',
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'opacity',
      sourceOffsetTicks: 4 * TICKS_PER_SECOND,
      value: 20,
      easing: 'linear',
    });

    const clip = project.tracks[0]!.clips[0]!;
    expect(evaluateClipParamsAtTicks(clip, 0).opacity).toBeCloseTo(0, 3);
    expect(evaluateClipParamsAtTicks(clip, 1 * TICKS_PER_SECOND).opacity).toBeCloseTo(50, 3);
    // Hold segment from 2s to 4s stays at 100 until 4s
    expect(evaluateClipParamsAtTicks(clip, 3 * TICKS_PER_SECOND).opacity).toBeCloseTo(100, 3);
    expect(evaluateClipParamsAtTicks(clip, 4 * TICKS_PER_SECOND).opacity).toBeCloseTo(20, 3);

    // Ease-in-out midpoint should equal 50, quarter-point should be < 25 (slow start)
    project = reduceEditorCommand(project, {
      type: 'setKeyframeEasing',
      clipId: 't1',
      property: 'opacity',
      sourceOffsetTicks: 0,
      easing: 'ease-in-out',
    });
    const easedClip = project.tracks[0]!.clips[0]!;
    expect(evaluateClipParamsAtTicks(easedClip, TICKS_PER_SECOND / 2).opacity).toBeLessThan(20);
    expect(evaluateClipParamsAtTicks(easedClip, 1 * TICKS_PER_SECOND).opacity).toBeCloseTo(50, 3);
    expect(projectNeedsCompositorPipe(project)).toBe(true);
  });

  it('preserves keyframe sync across trim-in and split on video clips', () => {
    let project = createEmptyProject({ projectName: 'KF Sync' });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: {
        id: 'a1',
        name: 'clip.mp4',
        filePath: 'C:/clip.mp4',
        folderId: null,
        kind: 'video',
        durationTicks: 10 * TICKS_PER_SECOND,
        width: 1920,
        height: 1080,
        fps: { num: 24, den: 1 },
        hasVideo: true,
        hasAudio: false,
        audioChannels: 0,
        sampleRateHz: 0,
        codec: 'h264',
        isVfr: false,
        isOffline: false,
        proxyPath: null,
        waveformPath: null,
        cleanedAudioPath: null,
        fileSizeBytes: 1000,
      },
    });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 6 * TICKS_PER_SECOND,
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 'c1',
      property: 'transform.positionX',
      sourceOffsetTicks: 1 * TICKS_PER_SECOND,
      value: 0,
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 'c1',
      property: 'transform.positionX',
      sourceOffsetTicks: 5 * TICKS_PER_SECOND,
      value: 400,
    });

    // Trim in 1s and split at 3s -> at timeline 3s (media 3s), positionX must still be 200
    project = reduceEditorCommand(project, {
      type: 'trimClip',
      clipId: 'c1',
      edge: 'in',
      newBoundaryTicks: 1 * TICKS_PER_SECOND,
    });
    project = reduceEditorCommand(project, {
      type: 'splitClip',
      clipId: 'c1',
      splitAtTicks: 3 * TICKS_PER_SECOND,
      rightClipId: 'c1-r',
    });

    const v1 = project.tracks.find((t) => t.id === 'track-v1')!;
    const rightClip = v1.clips[1]!;
    expect(evaluateClipParamsAtTicks(rightClip, 3 * TICKS_PER_SECOND).transform.positionX).toBeCloseTo(
      200,
      2
    );
  });

  it('supports multi-mask stack, animated polygon interpolation, and legacy .yedp.json migration', () => {
    let project = createEmptyProject({ projectName: 'MultiMask' });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    project = reduceEditorCommand(project, {
      type: 'setClipMasks',
      clipId: 't1',
      masks: [
        {
          id: 'm1',
          name: 'Mask 1',
          enabled: true,
          mode: 'add',
          shape: 'polygon',
          centerX: 0.5,
          centerY: 0.5,
          width: 0.5,
          height: 0.5,
          feather: 5,
          opacity: 100,
          invert: false,
          points: [
            { x: 0.2, y: 0.2 },
            { x: 0.8, y: 0.2 },
            { x: 0.5, y: 0.8 },
          ],
          closed: true,
        },
        {
          id: 'm2',
          name: 'Mask 2',
          enabled: true,
          mode: 'subtract',
          shape: 'ellipse',
          centerX: 0.5,
          centerY: 0.5,
          width: 0.2,
          height: 0.2,
          feather: 0,
          opacity: 100,
          invert: false,
          points: [],
        },
      ],
    });
    project = reduceEditorCommand(project, {
      type: 'upsertMaskPathKeyframe',
      clipId: 't1',
      maskId: 'm1',
      keyframe: {
        sourceOffsetTicks: 0,
        centerX: 0.5,
        centerY: 0.5,
        width: 0.5,
        height: 0.5,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.5, y: 0.8 },
        ],
        easing: 'linear',
      },
    });
    project = reduceEditorCommand(project, {
      type: 'upsertMaskPathKeyframe',
      clipId: 't1',
      maskId: 'm1',
      keyframe: {
        sourceOffsetTicks: 2 * TICKS_PER_SECOND,
        centerX: 0.5,
        centerY: 0.5,
        width: 0.5,
        height: 0.5,
        points: [
          { x: 0.4, y: 0.4 },
          { x: 0.8, y: 0.2 },
          { x: 0.5, y: 0.8 },
        ],
        easing: 'linear',
      },
    });

    const clip = project.tracks[0]!.clips[0]!;
    const evalMid = evaluateClipParamsAtTicks(clip, 1 * TICKS_PER_SECOND);
    expect(evalMid.masks?.[0]?.points[0]?.x).toBeCloseTo(0.3, 3);
    expect(evalMid.masks?.[0]?.points[0]?.y).toBeCloseTo(0.3, 3);
    expect(getEffectiveClipMasks(evalMid)).toHaveLength(2);

    // Legacy single-mask migration
    const legacyClipParams = createDefaultClipParams();
    const legacyProject = {
      ...project,
      tracks: project.tracks.map((tr, idx) =>
        idx === 0
          ? {
              ...tr,
              clips: [
                {
                  ...clip,
                  params: {
                    ...legacyClipParams,
                    mask: { ...legacyClipParams.mask, shape: 'ellipse' as const },
                  },
                },
              ],
            }
          : tr
      ),
    };
    const loaded = deserializeProject(serializeProject(legacyProject));
    const migratedMasks = getEffectiveClipMasks(loaded.tracks[0]!.clips[0]!.params);
    expect(migratedMasks).toHaveLength(1);
    expect(migratedMasks[0]?.shape).toBe('ellipse');
  });

  it('preserves multi-mask stack across updateClipParams, edits non-first mask independently, and scales Y uniformly', () => {
    let project = createEmptyProject({ projectName: 'Mask & Scale Regression' });
    project = reduceEditorCommand(project, {
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    project = reduceEditorCommand(project, {
      type: 'setClipMasks',
      clipId: 't1',
      masks: [
        {
          id: 'm1',
          name: 'Mask 1',
          enabled: true,
          mode: 'add',
          shape: 'rectangle',
          centerX: 0.3,
          centerY: 0.5,
          width: 0.4,
          height: 0.4,
          feather: 0,
          opacity: 100,
          invert: false,
          points: [],
        },
        {
          id: 'm2',
          name: 'Mask 2',
          enabled: true,
          mode: 'subtract',
          shape: 'rectangle',
          centerX: 0.7,
          centerY: 0.5,
          width: 0.2,
          height: 0.2,
          feather: 0,
          opacity: 100,
          invert: false,
          points: [],
        },
      ],
    });

    // Editing Mask 2 shape to lasso + points must NOT touch Mask 1
    const clipBefore = project.tracks[0]!.clips[0]!;
    const patchedMasks = patchMaskInStack(clipBefore.params, 'm2', {
      shape: 'lasso',
      points: [
        { x: 0.6, y: 0.4 },
        { x: 0.8, y: 0.4 },
        { x: 0.7, y: 0.6 },
      ],
      closed: true,
    });
    project = reduceEditorCommand(project, {
      type: 'setClipMasks',
      clipId: 't1',
      masks: patchedMasks,
    });

    // Subsequent updateClipParams must preserve both masks!
    project = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 't1',
      params: { opacity: 85 },
    });

    const masksAfter = getEffectiveClipMasks(project.tracks[0]!.clips[0]!.params);
    expect(masksAfter).toHaveLength(2);
    expect(masksAfter[0]?.shape).toBe('rectangle');
    expect(masksAfter[1]?.shape).toBe('lasso');
    expect(masksAfter[1]?.points).toHaveLength(3);

    // Uniform scale keyframing when uniformScale is enabled also animates scaleY
    project = reduceEditorCommand(project, {
      type: 'updateClipParams',
      clipId: 't1',
      params: { transform: { uniformScale: true } },
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'transform.scaleX',
      sourceOffsetTicks: 0,
      value: 100,
    });
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'transform.scaleX',
      sourceOffsetTicks: 2 * TICKS_PER_SECOND,
      value: 200,
    });
    // Upserting within half-frame tolerance updates existing keyframe instead of duplicating
    project = reduceEditorCommand(project, {
      type: 'upsertKeyframe',
      clipId: 't1',
      property: 'transform.scaleX',
      sourceOffsetTicks: 2 * TICKS_PER_SECOND + 100,
      value: 180,
    });

    const finalClip = project.tracks[0]!.clips[0]!;
    expect(finalClip.keyframes?.['transform.scaleX']).toHaveLength(2);
    const midTransform = evaluateClipParamsAtTicks(finalClip, 1 * TICKS_PER_SECOND).transform;
    expect(midTransform.scaleX).toBeCloseTo(140, 2);
    expect(midTransform.scaleY).toBeCloseTo(140, 2);
  });
});
