import React from 'react';
import { ClipTitleParams, TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import styles from './TitleTypography.module.css';

interface TitleEffectsSectionProps {
  readonly clip: TimelineClip;
  readonly title: ClipTitleParams;
}

export function TitleEffectsSection({
  clip,
  title,
}: TitleEffectsSectionProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const preview = (patch: Partial<ClipTitleParams>): void => {
    previewCommand({ type: 'updateClipTitle', clipId: clip.id, patch });
  };

  const commit = (patch: Partial<ClipTitleParams>): void => {
    dispatch({ type: 'updateClipTitle', clipId: clip.id, patch });
  };

  const pxFmt = (v: number): string => `${Math.round(v)} px`;
  const pctFmt = (v: number): string => `${Math.round(v)}%`;

  const bindSlider = (
    makePatch: (v: number) => Partial<ClipTitleParams>
  ): {
    onBeginTransaction: () => void;
    onPreview: (v: number) => void;
    onCommit: () => void;
    onReset: (def: number) => void;
  } => ({
    onBeginTransaction: beginTransaction,
    onPreview: (v: number) => preview(makePatch(v)),
    onCommit: () => commitTransaction(),
    onReset: (def: number) => commit(makePatch(def)),
  });

  return (
    <>
      <CollapsibleSection title="Outline" defaultOpen={false} hasActiveEdits={title.outline.enabled}>
        <div className={styles.toggleRow}>
          <label>
            <input
              type="checkbox"
              checked={title.outline.enabled}
              onChange={(e) => commit({ outline: { ...title.outline, enabled: e.target.checked } })}
            />{' '}
            Enable Outline
          </label>
          <input
            type="color"
            className={styles.colorInput}
            value={title.outline.color}
            onChange={(e) => commit({ outline: { ...title.outline, color: e.target.value } })}
          />
        </div>
        <ParamSlider
          label="Width"
          value={title.outline.width}
          min={0}
          max={30}
          step={0.5}
          defaultValue={6}
          formatValue={(v) => `${v.toFixed(1)} px`}
          {...bindSlider((v) => ({ outline: { ...title.outline, width: v } }))}
        />
      </CollapsibleSection>

      <CollapsibleSection title="Drop Shadow" defaultOpen={false} hasActiveEdits={title.shadow.enabled}>
        <div className={styles.toggleRow}>
          <label>
            <input
              type="checkbox"
              checked={title.shadow.enabled}
              onChange={(e) => commit({ shadow: { ...title.shadow, enabled: e.target.checked } })}
            />{' '}
            Enable Shadow
          </label>
          <input
            type="color"
            className={styles.colorInput}
            value={title.shadow.color}
            onChange={(e) => commit({ shadow: { ...title.shadow, color: e.target.value } })}
          />
        </div>
        <ParamSlider
          label="Opacity"
          value={title.shadow.opacity}
          min={0}
          max={100}
          step={1}
          defaultValue={65}
          formatValue={pctFmt}
          {...bindSlider((v) => ({ shadow: { ...title.shadow, opacity: v } }))}
        />
        <ParamSlider
          label="Offset X"
          value={title.shadow.offsetX}
          min={-60}
          max={60}
          step={1}
          defaultValue={0}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ shadow: { ...title.shadow, offsetX: v } }))}
        />
        <ParamSlider
          label="Offset Y"
          value={title.shadow.offsetY}
          min={-60}
          max={60}
          step={1}
          defaultValue={6}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ shadow: { ...title.shadow, offsetY: v } }))}
        />
        <ParamSlider
          label="Blur"
          value={title.shadow.blur}
          min={0}
          max={50}
          step={1}
          defaultValue={14}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ shadow: { ...title.shadow, blur: v } }))}
        />
      </CollapsibleSection>

      <CollapsibleSection title="Outer Glow" defaultOpen={false} hasActiveEdits={title.glow.enabled}>
        <div className={styles.toggleRow}>
          <label>
            <input
              type="checkbox"
              checked={title.glow.enabled}
              onChange={(e) => commit({ glow: { ...title.glow, enabled: e.target.checked } })}
            />{' '}
            Enable Glow
          </label>
          <input
            type="color"
            className={styles.colorInput}
            value={title.glow.color}
            onChange={(e) => commit({ glow: { ...title.glow, color: e.target.value } })}
          />
        </div>
        <ParamSlider
          label="Intensity"
          value={title.glow.intensity}
          min={0}
          max={100}
          step={1}
          defaultValue={60}
          formatValue={pctFmt}
          {...bindSlider((v) => ({ glow: { ...title.glow, intensity: v } }))}
        />
        <ParamSlider
          label="Blur"
          value={title.glow.blur}
          min={0}
          max={80}
          step={1}
          defaultValue={24}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ glow: { ...title.glow, blur: v } }))}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title="Background Box"
        defaultOpen={false}
        hasActiveEdits={title.backgroundBox.enabled}
      >
        <div className={styles.toggleRow}>
          <label>
            <input
              type="checkbox"
              checked={title.backgroundBox.enabled}
              onChange={(e) =>
                commit({ backgroundBox: { ...title.backgroundBox, enabled: e.target.checked } })
              }
            />{' '}
            Enable Box
          </label>
          <input
            type="color"
            className={styles.colorInput}
            value={title.backgroundBox.color}
            onChange={(e) =>
              commit({ backgroundBox: { ...title.backgroundBox, color: e.target.value } })
            }
          />
        </div>
        <ParamSlider
          label="Opacity"
          value={title.backgroundBox.opacity}
          min={0}
          max={100}
          step={1}
          defaultValue={75}
          formatValue={pctFmt}
          {...bindSlider((v) => ({ backgroundBox: { ...title.backgroundBox, opacity: v } }))}
        />
        <ParamSlider
          label="Padding"
          value={title.backgroundBox.padding}
          min={0}
          max={60}
          step={1}
          defaultValue={24}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ backgroundBox: { ...title.backgroundBox, padding: v } }))}
        />
        <ParamSlider
          label="Radius"
          value={title.backgroundBox.cornerRadius}
          min={0}
          max={50}
          step={1}
          defaultValue={14}
          formatValue={pxFmt}
          {...bindSlider((v) => ({ backgroundBox: { ...title.backgroundBox, cornerRadius: v } }))}
        />
      </CollapsibleSection>
    </>
  );
}
