import React, { useState } from 'react';
import { TimelineClip } from '../../contracts';
import { CollapsibleSection, ParamSlider, useEditorStore } from '../../shared';
import {
  AutoDuckOptions,
  DEFAULT_AUTO_DUCK_OPTIONS,
  autoDuckClipUnderDialogue,
} from '../audio-engine';
import styles from './InspectorPanel.module.css';

interface AutoDuckCardProps {
  readonly clip: TimelineClip;
}

export function AutoDuckCard({ clip }: AutoDuckCardProps): React.ReactElement {
  const dialogueTrackName = useEditorStore(
    (s) => s.project.tracks.find((t) => t.kind === 'audio')?.name ?? 'Dialogue track'
  );
  const [opts, setOpts] = useState<AutoDuckOptions>(DEFAULT_AUTO_DUCK_OPTIONS);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const handleRun = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setStatus(`Analyzing ${dialogueTrackName}...`);
    try {
      const res = await autoDuckClipUnderDialogue(clip, opts);
      setStatus(
        res.ok
          ? `Applied ${res.keyframeCount} ducking keyframes`
          : (res.reason ?? 'No ducking applied.')
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <CollapsibleSection title="Auto-Duck Under Dialogue" defaultOpen={false}>
      <ParamSlider
        label="Duck Amount"
        value={opts.duckAmountDb}
        min={-20}
        max={-6}
        step={0.5}
        defaultValue={DEFAULT_AUTO_DUCK_OPTIONS.duckAmountDb}
        formatValue={(v) => `${v.toFixed(1)} dB`}
        onBeginTransaction={() => {}}
        onPreview={(v) => setOpts((p) => ({ ...p, duckAmountDb: v }))}
        onCommit={() => {}}
        onReset={(v) => setOpts((p) => ({ ...p, duckAmountDb: v }))}
      />
      <ParamSlider
        label="Sensitivity"
        value={opts.sensitivity}
        min={0}
        max={100}
        step={1}
        defaultValue={DEFAULT_AUTO_DUCK_OPTIONS.sensitivity}
        formatValue={(v) => `${Math.round(v)}%`}
        onBeginTransaction={() => {}}
        onPreview={(v) => setOpts((p) => ({ ...p, sensitivity: v }))}
        onCommit={() => {}}
        onReset={(v) => setOpts((p) => ({ ...p, sensitivity: v }))}
      />
      <ParamSlider
        label="Attack"
        value={opts.attackMs}
        min={50}
        max={500}
        step={10}
        defaultValue={DEFAULT_AUTO_DUCK_OPTIONS.attackMs}
        formatValue={(v) => `${Math.round(v)} ms`}
        onBeginTransaction={() => {}}
        onPreview={(v) => setOpts((p) => ({ ...p, attackMs: v }))}
        onCommit={() => {}}
        onReset={(v) => setOpts((p) => ({ ...p, attackMs: v }))}
      />
      <ParamSlider
        label="Release"
        value={opts.releaseMs}
        min={150}
        max={1200}
        step={25}
        defaultValue={DEFAULT_AUTO_DUCK_OPTIONS.releaseMs}
        formatValue={(v) => `${Math.round(v)} ms`}
        onBeginTransaction={() => {}}
        onPreview={(v) => setOpts((p) => ({ ...p, releaseMs: v }))}
        onCommit={() => {}}
        onReset={(v) => setOpts((p) => ({ ...p, releaseMs: v }))}
      />
      <button
        type="button"
        className={styles.primaryBtn}
        disabled={busy}
        onClick={() => void handleRun()}
        title="Generate smooth volume-dip keyframes under overlapping AUDIO 01 dialogue"
      >
        {busy ? 'Ducking...' : '🦆 Auto-Duck Under Dialogue'}
      </button>
      {status && <div className={styles.hint}>{status}</div>}
    </CollapsibleSection>
  );
}
