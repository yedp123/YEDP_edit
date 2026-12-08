import React from 'react';
import { TimelineClip } from '../../contracts';
import { useEditorStore } from '../../shared';
import {
  VOICE_PRESETS,
  VoicePresetId,
  buildVoicePresetPatch,
  detectActiveVoicePreset,
} from '../audio-engine';
import { findClipLocation } from '../core';
import styles from './InspectorPanel.module.css';

interface VoicePresetsSectionProps {
  readonly clip: TimelineClip;
}

export function VoicePresetsSection({ clip }: VoicePresetsSectionProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const linkEnabled = useEditorStore((s) => s.linkEnabled);
  const selectClips = useEditorStore((s) => s.selectClips);
  const dispatch = useEditorStore((s) => s.dispatch);

  const { audio } = clip.params;
  const activePreset = detectActiveVoicePreset(audio);

  const linkedVideoLoc =
    clip.linkedClipId !== null ? findClipLocation(project, clip.linkedClipId) : null;
  const hasLinkedVideo = Boolean(linkedVideoLoc && linkedVideoLoc.track.kind === 'video');

  const handleApplyPreset = (presetId: VoicePresetId): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { audio: buildVoicePresetPatch(presetId) },
    });
  };

  const handleToggleBypass = (): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { audio: { bypassFx: !audio.bypassFx } },
    });
  };

  const handleReturnToVideo = (): void => {
    if (!linkedVideoLoc) return;
    selectClips(linkEnabled ? [linkedVideoLoc.clip.id, clip.id] : [linkedVideoLoc.clip.id]);
  };

  return (
    <div className={styles.section}>
      <div className={styles.sectionHead}>
        <span>Voice Presets</span>
        {hasLinkedVideo ? (
          <button
            type="button"
            className={styles.linkJumpBtn}
            onClick={handleReturnToVideo}
            title="Switch Inspector back to linked Video clip"
          >
            ← Video
          </button>
        ) : (
          <span>{activePreset === 'custom' ? 'Custom' : '1-Click'}</span>
        )}
      </div>

      <button
        type="button"
        aria-pressed={audio.bypassFx}
        className={`${styles.bypassBtn} ${audio.bypassFx ? styles.bypassBtnActive : ''}`}
        onClick={handleToggleBypass}
        title="Instantly compare raw audio vs active EQ, De-Esser, Room Air, Dynamics, and Cleanup"
      >
        {audio.bypassFx ? '⚡ FX Bypassed (Hearing Raw)' : 'A/B Bypass Audio FX'}
      </button>

      <div className={styles.presetGrid}>
        {VOICE_PRESETS.map((preset) => {
          const isActive = !audio.bypassFx && activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              className={`${styles.presetBtn} ${isActive ? styles.presetBtnActive : ''}`}
              onClick={() => handleApplyPreset(preset.id)}
              title={preset.description}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
