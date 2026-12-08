import React from 'react';
import { DEFAULT_COLOR_KEY, TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import { PartialClipParamsPatch } from '../core';
import styles from './InspectorPanel.module.css';

interface ColorKeySectionProps {
  readonly clip: TimelineClip;
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToRgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return [0, 177, 64];
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function ColorKeySection({ clip }: ColorKeySectionProps): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const eyedropperClipId = useEditorStore((s) => s.eyedropperClipId);
  const setEyedropperClipId = useEditorStore((s) => s.setEyedropperClipId);

  const colorKey = clip.params.colorKey ?? DEFAULT_COLOR_KEY;
  const isPicking = eyedropperClipId === clip.id;
  const hexValue = rgbToHex(colorKey.targetR, colorKey.targetG, colorKey.targetB);

  const preview = (params: PartialClipParamsPatch): void => {
    previewCommand({ type: 'updateClipParams', clipId: clip.id, params });
  };
  const commit = (params: PartialClipParamsPatch): void => {
    dispatch({ type: 'updateClipParams', clipId: clip.id, params });
  };

  return (
    <CollapsibleSection title="Color / Luma Key" subtitle="Magic Key">
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={colorKey.enabled}
          onChange={(e) => commit({ colorKey: { enabled: e.target.checked } })}
        />
        <span>Enable Color / Luma Key</span>
      </label>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
        <input
          type="color"
          value={hexValue}
          onChange={(e) => {
            const [r, g, b] = hexToRgb(e.target.value);
            commit({ colorKey: { enabled: true, targetR: r, targetG: g, targetB: b } });
          }}
          title={`Key Target Color (${hexValue.toUpperCase()})`}
          style={{
            width: 32,
            height: 28,
            padding: 1,
            border: '1px solid #3c4048',
            borderRadius: 4,
            background: '#25282e',
            cursor: 'pointer',
            flexShrink: 0,
          }}
        />
        <button
          type="button"
          className={`${styles.secondaryBtn} ${isPicking ? styles.bypassBtnActive : ''}`}
          style={{ marginTop: 0 }}
          onClick={() => setEyedropperClipId(isPicking ? null : clip.id)}
        >
          {isPicking ? '💧 Click Viewer… (Cancel)' : '💧 Pick Color in Viewer'}
        </button>
      </div>

      {colorKey.enabled && (
        <div style={{ marginTop: 8 }}>
          <ParamSlider
            label="Tolerance"
            value={colorKey.tolerance}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_COLOR_KEY.tolerance}
            formatValue={(v) => `${v}%`}
            onBeginTransaction={beginTransaction}
            onPreview={(v) => preview({ colorKey: { tolerance: v } })}
            onCommit={commitTransaction}
            onReset={(v) => commit({ colorKey: { tolerance: v } })}
          />
          <ParamSlider
            label="Softness"
            value={colorKey.softness}
            min={0}
            max={100}
            step={1}
            defaultValue={DEFAULT_COLOR_KEY.softness}
            formatValue={(v) => `${v}%`}
            onBeginTransaction={beginTransaction}
            onPreview={(v) => preview({ colorKey: { softness: v } })}
            onCommit={commitTransaction}
            onReset={(v) => commit({ colorKey: { softness: v } })}
          />
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={colorKey.invert}
              onChange={(e) => commit({ colorKey: { invert: e.target.checked } })}
            />
            <span>Invert Key (Keep Target Color)</span>
          </label>
        </div>
      )}
    </CollapsibleSection>
  );
}
