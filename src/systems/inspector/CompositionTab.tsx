import React from 'react';
import {
  BlendMode,
  DEFAULT_TRANSFORM,
  SpatialConform,
  TimelineClip,
} from '../../contracts';
import { CollapsibleSection, PanelErrorBoundary, ParamSlider, useEditorStore } from '../../shared';
import { PartialClipParamsPatch, evaluateClipParamsAtTicks } from '../core';
import { AiMaskCard } from './AiMaskCard';
import { AiUpscaleSection } from './AiUpscaleSection';
import { ColorKeySection } from './ColorKeySection';
import styles from './InspectorPanel.module.css';
import { useClipPlayheadTicks, useKeyframeSliderBinding } from './keyframeBindHelper';
import { MultiMaskSection } from './MultiMaskSection';
import { QuickAudioDrawer } from './QuickAudioDrawer';
import { ShotNotesSection } from './ShotNotesSection';
import { SpeedFreezeSection } from './SpeedFreezeSection';
import { TitleTypographySection } from './TitleTypographySection';

interface TabProps {
  readonly clip: TimelineClip;
}

export function CompositionTab({ clip }: TabProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);

  const commit = (params: PartialClipParamsPatch): void => {
    dispatch({ type: 'updateClipParams', clipId: clip.id, params });
  };

  const playheadTicks = useClipPlayheadTicks(clip);
  const evalParams = evaluateClipParamsAtTicks(clip, playheadTicks);
  const { transform, opacity, blendMode } = evalParams;
  const spatialConform: SpatialConform = transform.spatialConform ?? 'none';
  const hasTransformEdits =
    spatialConform !== 'none' ||
    transform.positionX !== DEFAULT_TRANSFORM.positionX ||
    transform.positionY !== DEFAULT_TRANSFORM.positionY ||
    transform.scaleX !== DEFAULT_TRANSFORM.scaleX ||
    transform.scaleY !== DEFAULT_TRANSFORM.scaleY ||
    transform.rotationDeg !== DEFAULT_TRANSFORM.rotationDeg;
  const hasAppearanceEdits =
    opacity !== 100 ||
    blendMode !== 'normal' ||
    Math.abs((clip.params.speed ?? 1) - 1) > 0.01 ||
    Boolean(clip.params.reversed) ||
    Boolean(clip.params.freezeFrame);

  const posXBind = useKeyframeSliderBinding({
    clip,
    property: 'transform.positionX',
    playheadTicks,
    evaluatedValue: transform.positionX,
    staticPatch: (v) => ({ transform: { positionX: v } }),
  });
  const posYBind = useKeyframeSliderBinding({
    clip,
    property: 'transform.positionY',
    playheadTicks,
    evaluatedValue: transform.positionY,
    staticPatch: (v) => ({ transform: { positionY: v } }),
  });
  const scaleXBind = useKeyframeSliderBinding({
    clip,
    property: 'transform.scaleX',
    linkedProperty: transform.uniformScale ? 'transform.scaleY' : null,
    playheadTicks,
    evaluatedValue: transform.scaleX,
    staticPatch: (v) =>
      transform.uniformScale
        ? { transform: { scaleX: v, scaleY: v } }
        : { transform: { scaleX: v } },
  });
  const scaleYBind = useKeyframeSliderBinding({
    clip,
    property: 'transform.scaleY',
    linkedProperty: transform.uniformScale ? 'transform.scaleX' : null,
    playheadTicks,
    evaluatedValue: transform.scaleY,
    staticPatch: (v) =>
      transform.uniformScale
        ? { transform: { scaleX: v, scaleY: v } }
        : { transform: { scaleY: v } },
  });
  const rotBind = useKeyframeSliderBinding({
    clip,
    property: 'transform.rotationDeg',
    playheadTicks,
    evaluatedValue: transform.rotationDeg,
    staticPatch: (v) => ({ transform: { rotationDeg: v } }),
  });
  const opacityBind = useKeyframeSliderBinding({
    clip,
    property: 'opacity',
    playheadTicks,
    evaluatedValue: opacity,
    staticPatch: (v) => ({ opacity: v }),
  });

  return (
    <>
      {clip.title ? <TitleTypographySection clip={clip} /> : null}
      <CollapsibleSection title="Transform" subtitle="Clip" hasActiveEdits={hasTransformEdits}>
        <div className={styles.row} style={{ marginTop: 2, marginBottom: 8 }}>
          <span>Size Mode</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {(
              [
                { id: 'none', label: '1:1 Native' },
                { id: 'fit', label: '⤢ Fit' },
                { id: 'fill', label: 'Fill' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={styles.secondaryBtn}
                style={{
                  flex: 1,
                  padding: '3px 4px',
                  fontSize: 10,
                  borderColor: spatialConform === opt.id ? 'var(--accent-blue)' : undefined,
                  background:
                    spatialConform === opt.id ? 'rgba(91, 140, 255, 0.22)' : undefined,
                  color: spatialConform === opt.id ? '#fff' : undefined,
                }}
                onClick={() => commit({ transform: { spatialConform: opt.id } })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <ParamSlider
          label="Position X"
          min={-960}
          max={960}
          step={1}
          defaultValue={DEFAULT_TRANSFORM.positionX}
          formatValue={(v) => `${Math.round(v)} px`}
          {...posXBind}
        />
        <ParamSlider
          label="Position Y"
          min={-540}
          max={540}
          step={1}
          defaultValue={DEFAULT_TRANSFORM.positionY}
          formatValue={(v) => `${Math.round(v)} px`}
          {...posYBind}
        />
        <ParamSlider
          label="Scale X"
          min={10}
          max={300}
          step={1}
          defaultValue={DEFAULT_TRANSFORM.scaleX}
          formatValue={(v) => `${Math.round(v)}%`}
          {...scaleXBind}
        />
        <ParamSlider
          label="Scale Y"
          min={10}
          max={300}
          step={1}
          defaultValue={DEFAULT_TRANSFORM.scaleY}
          formatValue={(v) => `${Math.round(v)}%`}
          {...scaleYBind}
        />
        <label
          className={styles.checkboxRow}
          style={{ marginTop: 2, marginBottom: 6 }}
          title="Or hold Shift while dragging gizmo handles in the Viewer"
        >
          <input
            type="checkbox"
            checked={transform.uniformScale}
            onChange={(e) =>
              commit({
                transform: e.target.checked
                  ? { uniformScale: true, scaleY: transform.scaleX }
                  : { uniformScale: false },
              })
            }
          />
          <span>Uniform Scale (Shift+Drag locks axis/aspect)</span>
        </label>
        <ParamSlider
          label="Rotation"
          min={-180}
          max={180}
          step={1}
          defaultValue={DEFAULT_TRANSFORM.rotationDeg}
          formatValue={(v) => `${Math.round(v)}°`}
          {...rotBind}
        />
      </CollapsibleSection>

      <CollapsibleSection title="Appearance" hasActiveEdits={hasAppearanceEdits}>
        <ParamSlider
          label="Opacity"
          min={0}
          max={100}
          step={1}
          defaultValue={100}
          formatValue={(v) => `${Math.round(v)}%`}
          {...opacityBind}
        />
        <div className={styles.row}>
          <span>Blend Mode</span>
          <select
            className={styles.select}
            value={blendMode}
            onChange={(e) => commit({ blendMode: e.target.value as BlendMode })}
          >
            <option value="normal">Normal</option>
            <option value="screen">Screen</option>
            <option value="multiply">Multiply</option>
            <option value="overlay">Overlay</option>
          </select>
        </div>
        <SpeedFreezeSection clip={clip} />
      </CollapsibleSection>

      <MultiMaskSection clip={clip} playheadTicks={playheadTicks} />
      <CollapsibleSection
        title="AI Subject Auto-Mask"
        defaultOpen={false}
        hasActiveEdits={Boolean(clip.params.mask.aiMatteEnabled && clip.params.mask.aiMattePath)}
      >
        <PanelErrorBoundary systemName="AI Auto-Mask">
          <AiMaskCard clip={clip} />
        </PanelErrorBoundary>
      </CollapsibleSection>

      <ColorKeySection clip={clip} />
      <AiUpscaleSection clip={clip} />
      <ShotNotesSection clip={clip} />
      <QuickAudioDrawer videoClip={clip} />
    </>
  );
}
