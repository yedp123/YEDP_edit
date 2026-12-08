import React from 'react';
import { TimelineClip } from '../../contracts';
import {
  ParamSlider,
  freezeFrameAtPlayheadAction,
  getActivePlayheadTicks,
  useEditorStore,
} from '../../shared';
import styles from './InspectorPanel.module.css';
import { SpeedRampSection } from './SpeedRampSection';

interface Props {
  readonly clip: TimelineClip;
}

const SPEED_PRESETS = [0.5, 1, 2] as const;

export function SpeedFreezeSection({ clip }: Props): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const linkEnabled = useEditorStore((s) => s.linkEnabled);

  const speed = typeof clip.params.speed === 'number' ? clip.params.speed : 1;
  const reversed = Boolean(clip.params.reversed);
  const isFreeze = Boolean(clip.params.freezeFrame);

  const setSpeedImmediate = (nextSpeed: number, nextReversed?: boolean): void => {
    dispatch({
      type: 'setClipSpeed',
      clipId: clip.id,
      speed: nextSpeed,
      ...(nextReversed !== undefined ? { reversed: nextReversed } : {}),
      updateLinked: linkEnabled,
    });
  };

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border-subtle)' }}>
      <ParamSlider
        label="Speed"
        value={speed}
        min={0.25}
        max={4}
        step={0.05}
        defaultValue={1}
        formatValue={(v) => `${v.toFixed(2)}x`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) =>
          previewCommand({
            type: 'setClipSpeed',
            clipId: clip.id,
            speed: v,
            updateLinked: linkEnabled,
          })
        }
        onCommit={commitTransaction}
        onReset={(v) => setSpeedImmediate(v)}
      />

      <div style={{ display: 'flex', gap: 6, marginTop: 4, marginBottom: 8 }}>
        {SPEED_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={styles.secondaryBtn}
            style={{
              flex: 1,
              padding: '4px 6px',
              borderColor: Math.abs(speed - preset) < 0.02 ? 'var(--accent-blue)' : undefined,
            }}
            onClick={() => setSpeedImmediate(preset)}
          >
            {preset}x
          </button>
        ))}
      </div>

      <label className={styles.check}>
        <input
          type="checkbox"
          checked={reversed}
          disabled={isFreeze}
          onChange={(e) => setSpeedImmediate(speed, e.target.checked)}
        />
        <span>Reverse Clip</span>
      </label>

      <button
        type="button"
        className={styles.secondaryBtn}
        style={{ width: '100%', marginTop: 8 }}
        onClick={() => freezeFrameAtPlayheadAction(clip.id, getActivePlayheadTicks())}
      >
        ❄ Freeze Current Frame (Shift+F)
      </button>

      <SpeedRampSection clip={clip} />
    </div>
  );
}
