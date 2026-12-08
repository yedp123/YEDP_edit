import React from 'react';
import { DEFAULT_GRADE, TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import { formatKelvinOffset } from '../color-grade';
import { PartialClipParamsPatch, evaluateClipParamsAtTicks } from '../core';
import { FilmFinisherSection } from './FilmFinisherSection';
import { useClipPlayheadTicks, useKeyframeSliderBinding } from './keyframeBindHelper';

interface GradeControlsSectionProps {
  readonly clip: TimelineClip;
  readonly embedded?: boolean;
}

export function GradeControlsSection({
  clip,
  embedded = false,
}: GradeControlsSectionProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const preview = (params: PartialClipParamsPatch): void => {
    previewCommand({ type: 'updateClipParams', clipId: clip.id, params });
  };
  const commit = (params: PartialClipParamsPatch): void => {
    dispatch({ type: 'updateClipParams', clipId: clip.id, params });
  };

  const playheadTicks = useClipPlayheadTicks(clip);
  const grade = evaluateClipParamsAtTicks(clip, playheadTicks).grade;
  const expBind = useKeyframeSliderBinding({
    clip,
    property: 'grade.exposure',
    playheadTicks,
    evaluatedValue: grade.exposure,
    staticPatch: (v) => ({ grade: { exposure: v } }),
  });
  const conBind = useKeyframeSliderBinding({
    clip,
    property: 'grade.contrast',
    playheadTicks,
    evaluatedValue: grade.contrast,
    staticPatch: (v) => ({ grade: { contrast: v } }),
  });
  const satBind = useKeyframeSliderBinding({
    clip,
    property: 'grade.saturation',
    playheadTicks,
    evaluatedValue: grade.saturation,
    staticPatch: (v) => ({ grade: { saturation: v } }),
  });
  const tempBind = useKeyframeSliderBinding({
    clip,
    property: 'grade.temperature',
    playheadTicks,
    evaluatedValue: grade.temperature,
    staticPatch: (v) => ({ grade: { temperature: v } }),
  });

  const toneSliders = (
    <>
      <ParamSlider
        label="Exposure"
        min={-2}
        max={2}
        step={0.05}
        defaultValue={DEFAULT_GRADE.exposure}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`}
        {...expBind}
      />
      <ParamSlider
        label="Contrast"
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.contrast}
        formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
        {...conBind}
      />
      <ParamSlider
        label="Highlights"
        value={grade.highlights}
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.highlights}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v}`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { highlights: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { highlights: v } })}
      />
      <ParamSlider
        label="Shadows"
        value={grade.shadows}
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.shadows}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v}`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { shadows: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { shadows: v } })}
      />
      <ParamSlider
        label="Blacks"
        value={grade.blacks}
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.blacks}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v}`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { blacks: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { blacks: v } })}
      />
    </>
  );

  const colorSliders = (
    <>
      <ParamSlider
        label="Saturation"
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.saturation}
        formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
        {...satBind}
      />
      <ParamSlider
        label="Temp"
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.temperature}
        formatValue={formatKelvinOffset}
        {...tempBind}
      />
      <ParamSlider
        label="Tint"
        value={grade.tint}
        min={-100}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.tint}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v}`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { tint: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { tint: v } })}
      />
    </>
  );

  if (embedded) {
    return (
      <>
        {toneSliders}
        {colorSliders}
        <FilmFinisherSection clip={clip} embedded />
      </>
    );
  }

  return (
    <>
      <CollapsibleSection title="Light & Tone">{toneSliders}</CollapsibleSection>
      <CollapsibleSection title="Color & White Balance">{colorSliders}</CollapsibleSection>
      <FilmFinisherSection clip={clip} />
    </>
  );
}
