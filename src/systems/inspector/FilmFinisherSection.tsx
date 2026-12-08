import React from 'react';
import { DEFAULT_GRADE, TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import { PartialClipParamsPatch } from '../core';

interface FilmFinisherSectionProps {
  readonly clip: TimelineClip;
  readonly embedded?: boolean;
}

export function FilmFinisherSection({
  clip,
  embedded = false,
}: FilmFinisherSectionProps): React.ReactElement {
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const dispatch = useEditorStore((s) => s.dispatch);

  const preview = (params: PartialClipParamsPatch): void =>
    previewCommand({ type: 'updateClipParams', clipId: clip.id, params });
  const commit = (params: PartialClipParamsPatch): void =>
    dispatch({ type: 'updateClipParams', clipId: clip.id, params });

  const { grade } = clip.params;

  const sliders = (
    <>
      <ParamSlider
        label="Film Grain"
        value={grade.grainAmount ?? 0}
        min={0}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.grainAmount ?? 0}
        formatValue={(v) => `${Math.round(v)}%`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { grainAmount: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { grainAmount: v } })}
      />
      <ParamSlider
        label="Grain Size"
        value={grade.grainSize ?? 50}
        min={25}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.grainSize ?? 50}
        formatValue={(v) => `${Math.round(v)}`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { grainSize: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { grainSize: v } })}
      />
      <ParamSlider
        label="Halation"
        value={grade.halation ?? 0}
        min={0}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.halation ?? 0}
        formatValue={(v) => `${Math.round(v)}%`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { halation: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { halation: v } })}
      />
      <ParamSlider
        label="Deflicker"
        value={grade.deflicker ?? 0}
        min={0}
        max={100}
        step={1}
        defaultValue={DEFAULT_GRADE.deflicker ?? 0}
        formatValue={(v) => `${Math.round(v)}%`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => preview({ grade: { deflicker: v } })}
        onCommit={commitTransaction}
        onReset={(v) => commit({ grade: { deflicker: v } })}
      />
    </>
  );

  if (embedded) return sliders;
  return <CollapsibleSection title="Film Finisher & Deflicker">{sliders}</CollapsibleSection>;
}
