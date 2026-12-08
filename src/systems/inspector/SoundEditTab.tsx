import React, { useEffect, useState } from 'react';
import { DEFAULT_AUDIO_PARAMS, TimelineClip } from '../../contracts';
import { PanelErrorBoundary, ParamSlider, useEditorStore } from '../../shared';
import {
  isClipAudioCleaning,
  requestClipAudioCleanup,
  subscribeAudioCleanup,
} from '../audio-engine';
import { PartialClipParamsPatch, evaluateClipParamsAtTicks, findAssetById } from '../core';
import styles from './InspectorPanel.module.css';
import { useClipPlayheadTicks, useKeyframeSliderBinding } from './keyframeBindHelper';
import { AiCaptionsSilenceCard } from './AiCaptionsSilenceCard';
import { AutoDuckCard } from './AutoDuckCard';
import { StemSplitCard } from './StemSplitCard';
import { VoicePresetsSection } from './VoicePresetsSection';

interface TabProps {
  readonly clip: TimelineClip;
}

export function SoundEditTab({ clip }: TabProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const dispatch = useEditorStore((s) => s.dispatch);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const previewCommand = useEditorStore((s) => s.previewCommand);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);

  const [isCleaning, setIsCleaning] = useState(() => isClipAudioCleaning(clip.id));

  useEffect(() => {
    setIsCleaning(isClipAudioCleaning(clip.id));
    return subscribeAudioCleanup(() => setIsCleaning(isClipAudioCleaning(clip.id)));
  }, [clip.id]);

  const preview = (params: PartialClipParamsPatch): void => {
    previewCommand({ type: 'updateClipParams', clipId: clip.id, params });
  };

  const commit = (params: PartialClipParamsPatch): void => {
    dispatch({ type: 'updateClipParams', clipId: clip.id, params });
  };

  const toggleCleanup = (patch: Partial<typeof clip.params.audio>): void => {
    const nextAudio = { ...clip.params.audio, ...patch };
    commit({ audio: patch });
    const asset = findAssetById(project, clip.assetId) ?? undefined;
    requestClipAudioCleanup(clip, asset, projectFilePath, nextAudio, (targetClipId, cleanedCachePath) => {
      dispatch({
        type: 'updateClipParams',
        clipId: targetClipId,
        params: { audio: { cleanedCachePath } },
      });
    });
  };

  const { audio } = clip.params;

  const playheadTicks = useClipPlayheadTicks(clip);
  const evalAudio = evaluateClipParamsAtTicks(clip, playheadTicks).audio;
  const volBind = useKeyframeSliderBinding({
    clip,
    property: 'audio.volumeDb',
    playheadTicks,
    evaluatedValue: evalAudio.volumeDb,
    staticPatch: (v) => ({ audio: { volumeDb: v } }),
  });

  return (
    <>
      <VoicePresetsSection clip={clip} />

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          Audio <span>Levels</span>
        </div>
        <ParamSlider
          label="Volume"
          min={-48}
          max={12}
          step={0.5}
          defaultValue={DEFAULT_AUDIO_PARAMS.volumeDb}
          formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
          {...volBind}
        />
        <ParamSlider
          label="Pan"
          value={audio.pan}
          min={-100}
          max={100}
          step={1}
          defaultValue={DEFAULT_AUDIO_PARAMS.pan}
          formatValue={(v) => (v === 0 ? 'Center' : v < 0 ? `L${Math.abs(v)}` : `R${v}`)}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { pan: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { pan: v } })}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={audio.muted}
            onChange={(e) => commit({ audio: { muted: e.target.checked } })}
          />
          Mute clip audio
        </label>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          Voice Tone <span>AI Shaping</span>
        </div>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={audio.highPassEnabled}
            onChange={(e) => commit({ audio: { highPassEnabled: e.target.checked } })}
          />
          High-pass rumble filter (85 Hz)
        </label>
        <ParamSlider
          label="Warmth"
          value={audio.warmth}
          min={-12}
          max={12}
          step={0.5}
          defaultValue={DEFAULT_AUDIO_PARAMS.warmth}
          formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { warmth: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { warmth: v } })}
        />
        <ParamSlider
          label="Presence"
          value={audio.voicePresence}
          min={-12}
          max={12}
          step={0.5}
          defaultValue={DEFAULT_AUDIO_PARAMS.voicePresence}
          formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { voicePresence: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { voicePresence: v } })}
        />
        <ParamSlider
          label="De-Esser"
          value={audio.deEsser}
          min={0}
          max={100}
          step={1}
          defaultValue={DEFAULT_AUDIO_PARAMS.deEsser}
          formatValue={(v) => `${v}%`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { deEsser: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { deEsser: v } })}
        />
        <ParamSlider
          label="Room Air"
          value={audio.roomAir}
          min={0}
          max={40}
          step={1}
          defaultValue={DEFAULT_AUDIO_PARAMS.roomAir}
          formatValue={(v) => `${v}%`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { roomAir: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { roomAir: v } })}
        />
      </div>

      <div className={styles.section}>
        <div className={styles.sectionHead}>
          Dynamics &amp; Cleanup {isCleaning && <span>Cleaning...</span>}
          {!isCleaning && audio.cleanedCachePath && <span>Cached WAV</span>}
        </div>
        <ParamSlider
          label="Compression"
          value={audio.compression}
          min={0}
          max={100}
          step={1}
          defaultValue={DEFAULT_AUDIO_PARAMS.compression}
          formatValue={(v) => `${v}%`}
          onBeginTransaction={beginTransaction}
          onPreview={(v) => preview({ audio: { compression: v } })}
          onCommit={commitTransaction}
          onReset={(v) => commit({ audio: { compression: v } })}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={audio.limiterEnabled}
            onChange={(e) => commit({ audio: { limiterEnabled: e.target.checked } })}
          />
          Brickwall limiter (-1 dB)
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={audio.noiseReductionEnabled}
            onChange={(e) => toggleCleanup({ noiseReductionEnabled: e.target.checked })}
          />
          AI Speech Denoise (Zero-Reverb Neural)
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={audio.normalizeVoiceEnabled}
            onChange={(e) => toggleCleanup({ normalizeVoiceEnabled: e.target.checked })}
          />
          Normalize voice (-16 LUFS)
        </label>
        <StemSplitCard clip={clip} />
        <AutoDuckCard clip={clip} />
        <PanelErrorBoundary systemName="AI Captions & Silence Cut">
          <AiCaptionsSilenceCard clip={clip} />
        </PanelErrorBoundary>
      </div>
    </>
  );
}
