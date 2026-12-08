import React from 'react';
import {
  ClipMaskLayer,
  MaskShape,
  Ticks,
  TimelineClip,
} from '../../contracts';
import {
  PanelErrorBoundary,
  ParamSlider,
  getBridgePlayheadTicks,
  seekBridgePlayheadTicks,
  useEditorStore,
} from '../../shared';
import {
  computeClipKeyframeTimeTicks,
  computeSnappedClipKeyframeOffset,
  evaluateMaskLayerAtTime,
  getKeyframeMatchToleranceTicks,
  keyframeTimeToTimelineTicks,
} from '../core';
import { InpaintCard } from './InpaintCard';
import styles from './InspectorPanel.module.css';

interface MaskLayerControlsProps {
  readonly clip: TimelineClip;
  readonly activeMask: ClipMaskLayer;
  readonly playheadTicks: Ticks;
  readonly updateMask: (maskId: string, patch: Partial<ClipMaskLayer>, isPreview?: boolean) => void;
}

export function MaskLayerControls({
  clip,
  activeMask,
  playheadTicks,
  updateMask,
}: MaskLayerControlsProps): React.ReactElement {
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const tol = getKeyframeMatchToleranceTicks(clip, fps);
  const curTime = computeClipKeyframeTimeTicks(clip, playheadTicks);
  const curOffset = computeSnappedClipKeyframeOffset(clip, playheadTicks, fps);
  const activeKfs = activeMask.pathKeyframes ?? [];
  const evalActive = evaluateMaskLayerAtTime(activeMask, curTime);
  const hitKf = activeKfs.find((k) => Math.abs(k.sourceOffsetTicks - curOffset) <= tol);
  const prevKfs = activeKfs.filter((k) => k.sourceOffsetTicks < curOffset - tol);
  const nextKfs = activeKfs.filter((k) => k.sourceOffsetTicks > curOffset + tol);

  const isCustomMask = activeMask.shape === 'polygon' || activeMask.shape === 'lasso';
  const ptsCount = evalActive.points.length;

  return (
    <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <div className={styles.row}>
        <span>Shape</span>
        <select
          className={styles.select}
          value={activeMask.shape}
          onChange={(e) => {
            const nextShape = e.target.value as MaskShape;
            updateMask(activeMask.id, {
              shape: nextShape,
              closed:
                nextShape === 'polygon' || nextShape === 'lasso'
                  ? activeMask.points.length >= 3
                    ? (activeMask.closed ?? true)
                    : false
                  : activeMask.closed,
            });
          }}
        >
          <option value="rectangle">Rectangle</option>
          <option value="ellipse">Ellipse</option>
          <option value="polygon">Pen (Polygon)</option>
          <option value="lasso">Freehand Lasso</option>
        </select>
      </div>

      {isCustomMask && (
        <div className={styles.btnGrid2} style={{ marginBottom: 8 }}>
          {activeMask.shape === 'polygon' && activeMask.closed === false && ptsCount >= 3 && (
            <button
              type="button"
              className={styles.primaryBtn}
              style={{ marginTop: 0 }}
              onClick={() => updateMask(activeMask.id, { closed: true })}
            >
              Close Path
            </button>
          )}
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={ptsCount === 0}
            onClick={() =>
              updateMask(activeMask.id, { points: [], closed: false, pathKeyframes: [] })
            }
            style={{
              gridColumn:
                activeMask.shape === 'polygon' && activeMask.closed === false && ptsCount >= 3
                  ? 'auto'
                  : '1 / -1',
            }}
          >
            Clear / Redraw Path
          </button>
        </div>
      )}

      <div className={styles.row} style={{ marginBottom: 6 }}>
        <span>Animate Path</span>
        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={prevKfs.length === 0}
            onClick={() => {
              const t = prevKfs[prevKfs.length - 1];
              if (t) seekBridgePlayheadTicks(keyframeTimeToTimelineTicks(clip, t.sourceOffsetTicks));
            }}
          >
            ‹
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{
              borderColor: hitKf ? '#f59e0b' : activeKfs.length > 0 ? '#60a5fa' : undefined,
              color: hitKf ? '#fbbf24' : undefined,
            }}
            onClick={() => {
              const nowOff = computeSnappedClipKeyframeOffset(
                clip,
                getBridgePlayheadTicks(),
                fps
              );
              const hit = activeKfs.find((k) => Math.abs(k.sourceOffsetTicks - nowOff) <= tol);
              if (hit) {
                dispatch({
                  type: 'removeMaskPathKeyframe',
                  clipId: clip.id,
                  maskId: activeMask.id,
                  sourceOffsetTicks: hit.sourceOffsetTicks,
                });
              } else {
                dispatch({
                  type: 'upsertMaskPathKeyframe',
                  clipId: clip.id,
                  maskId: activeMask.id,
                  keyframe: {
                    sourceOffsetTicks: nowOff,
                    centerX: evalActive.centerX,
                    centerY: evalActive.centerY,
                    width: evalActive.width,
                    height: evalActive.height,
                    points: evalActive.points,
                    easing: 'linear',
                  },
                });
              }
            }}
          >
            {hitKf ? '◆ Keyframed' : '◇ Keyframe Path'}
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={nextKfs.length === 0}
            onClick={() => {
              const t = nextKfs[0];
              if (t) seekBridgePlayheadTicks(keyframeTimeToTimelineTicks(clip, t.sourceOffsetTicks));
            }}
          >
            ›
          </button>
        </div>
      </div>

      <ParamSlider
        label="Feather"
        value={activeMask.feather}
        min={0}
        max={100}
        step={1}
        defaultValue={0}
        formatValue={(v) => `${v}%`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => updateMask(activeMask.id, { feather: v }, true)}
        onCommit={commitTransaction}
        onReset={() => updateMask(activeMask.id, { feather: 0 })}
      />
      <ParamSlider
        label="Opacity"
        value={activeMask.opacity}
        min={0}
        max={100}
        step={1}
        defaultValue={100}
        formatValue={(v) => `${v}%`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => updateMask(activeMask.id, { opacity: v }, true)}
        onCommit={commitTransaction}
        onReset={() => updateMask(activeMask.id, { opacity: 100 })}
      />
      <label className={styles.checkboxRow}>
        <input
          type="checkbox"
          checked={activeMask.invert}
          onChange={(e) => updateMask(activeMask.id, { invert: e.target.checked })}
        />
        <span>Invert Mask</span>
      </label>
      <PanelErrorBoundary systemName="AI Inpaint">
        <InpaintCard clip={clip} activeMask={activeMask} />
      </PanelErrorBoundary>
    </div>
  );
}
