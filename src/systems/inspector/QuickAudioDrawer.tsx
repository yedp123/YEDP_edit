import React from 'react';
import { DEFAULT_AUDIO_PARAMS, TimelineClip } from '../../contracts';
import { ParamSlider, useEditorStore } from '../../shared';
import {
  VOICE_PRESETS,
  VoicePresetId,
  buildVoicePresetPatch,
  detectActiveVoicePreset,
} from '../audio-engine';
import { PartialClipParamsPatch, findClipLocation } from '../core';
import styles from './InspectorPanel.module.css';
import { StemSplitCard } from './StemSplitCard';

interface QuickAudioDrawerProps {
  readonly videoClip: TimelineClip;
}

/**
 * Compact `Quick Audio` drawer shown at the bottom of `CompositionTab` whenever
 * the selected Video clip has a linked Audio-track partner (`V1 <-> A1`).
 */
export function QuickAudioDrawer({ videoClip }: QuickAudioDrawerProps): React.ReactElement | null {
  const project = useEditorStore((s) => s.project);
  const linkEnabled = useEditorStore((s) => s.linkEnabled);
  const selectClips = useEditorStore((s) => s.selectClips);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  if (videoClip.linkedClipId === null) {
    return null;
  }
  const linkedLoc = findClipLocation(project, videoClip.linkedClipId);
  if (!linkedLoc || linkedLoc.track.kind !== 'audio') {
    return null;
  }

  const audioClip = linkedLoc.clip;
  const { audio } = audioClip.params;
  const activePreset = detectActiveVoicePreset(audio);

  const previewAudio = (patch: PartialClipParamsPatch['audio']): void => {
    previewCommand({
      type: 'updateClipParams',
      clipId: audioClip.id,
      params: { audio: patch },
    });
  };

  const commitAudio = (patch: PartialClipParamsPatch['audio']): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: audioClip.id,
      params: { audio: patch },
    });
  };

  const handlePresetChange = (e: React.ChangeEvent<HTMLSelectElement>): void => {
    const val = e.target.value;
    if (val === 'custom') return;
    commitAudio(buildVoicePresetPatch(val as VoicePresetId));
  };

  const handleEditFullAudio = (): void => {
    selectClips(linkEnabled ? [audioClip.id, videoClip.id] : [audioClip.id]);
  };

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        Quick Audio <span>{linkedLoc.track.name}</span>
      </div>

      <ParamSlider
        label="Volume"
        value={audio.volumeDb}
        min={-48}
        max={12}
        step={0.5}
        defaultValue={DEFAULT_AUDIO_PARAMS.volumeDb}
        formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
        onBeginTransaction={beginTransaction}
        onPreview={(v) => previewAudio({ volumeDb: v })}
        onCommit={commitTransaction}
        onReset={(v) => commitAudio({ volumeDb: v })}
      />

      <div className={styles.row}>
        <span>Voice Preset</span>
        <select className={styles.select} value={activePreset} onChange={handlePresetChange}>
          {activePreset === 'custom' && <option value="custom">Custom</option>}
          {VOICE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      <button type="button" className={styles.secondaryBtn} onClick={handleEditFullAudio}>
        Edit Full Audio →
      </button>
      <StemSplitCard clip={audioClip} compact />
    </div>
  );
}
