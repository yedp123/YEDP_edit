import React, { useState } from 'react';
import {
  DEFAULT_TRANSFORM,
  RationalFps,
  SpatialConform,
  TimelineClip,
  TrackKind,
  framesToTicks,
} from '../../contracts';
import { startClipStemSplit, useEditorStore } from '../../shared';
import { autoDuckClipUnderDialogue } from '../audio-engine';
import styles from './TimelinePopovers.module.css';

interface ClipContextSubmenusProps {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly fps: RationalFps;
  readonly openSub: 'speed' | 'conform' | 'audio' | null;
  readonly onOpenSub: (sub: 'speed' | 'conform' | 'audio' | null) => void;
  readonly onClose: () => void;
}

const SPEED_PRESETS = [0.25, 0.5, 1, 1.5, 2, 4] as const;

export function ClipContextSubmenus({
  clip,
  trackKind,
  fps,
  openSub,
  onOpenSub,
  onClose,
}: ClipContextSubmenusProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  const [customSpeed, setCustomSpeed] = useState(() => String(clip.params.speed));

  if (clip.title || clip.isAdjustment) return null;

  const applySpeed = (speed: number, reversed = Boolean(clip.params.reversed)): void => {
    const clamped = Math.max(0.05, Math.min(32, speed));
    dispatch({
      type: 'setClipSpeed',
      clipId: clip.id,
      speed: clamped,
      reversed,
      updateLinked: true,
    });
    onClose();
  };

  const applyConform = (spatialConform: SpatialConform): void => {
    dispatch({
      type: 'updateClipParams',
      clipId: clip.id,
      params: { transform: { ...clip.params.transform, spatialConform } },
    });
    onClose();
  };

  const fadeHalfSec = framesToTicks(Math.max(4, Math.round((fps.num / fps.den) * 0.5)), fps);

  return (
    <>
      <div
        className={styles.submenuWrap}
        onMouseEnter={() => onOpenSub('speed')}
        onMouseLeave={() => onOpenSub(null)}
      >
        <button type="button" onClick={() => onOpenSub(openSub === 'speed' ? null : 'speed')}>
          <span>⚡ Speed / Duration</span>
          <span>{clip.params.speed}x ▸</span>
        </button>
        {openSub === 'speed' && (
          <div className={styles.submenuFlyout}>
            {SPEED_PRESETS.map((sp) => (
              <button key={sp} type="button" onClick={() => applySpeed(sp)}>
                <span>{sp === 1 ? '1.0x (Normal)' : `${sp}x`}</span>
                <span>{Math.abs(clip.params.speed - sp) < 0.01 ? '✓' : ''}</span>
              </button>
            ))}
            <div className={styles.contextDivider} />
            <button
              type="button"
              onClick={() => applySpeed(clip.params.speed, !clip.params.reversed)}
            >
              <span>Reverse Speed</span>
              <span>{clip.params.reversed ? '✓' : ''}</span>
            </button>
            <div className={styles.submenuCustomRow}>
              <input
                type="number"
                className={styles.submenuInput}
                min={0.05}
                max={32}
                step={0.1}
                value={customSpeed}
                onChange={(e) => setCustomSpeed(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const parsed = Number(customSpeed);
                    if (Number.isFinite(parsed) && parsed > 0) applySpeed(parsed);
                  }
                }}
              />
              <button
                type="button"
                style={{ padding: '3px 7px' }}
                onClick={() => {
                  const parsed = Number(customSpeed);
                  if (Number.isFinite(parsed) && parsed > 0) applySpeed(parsed);
                }}
              >
                Set
              </button>
            </div>
          </div>
        )}
      </div>

      {trackKind === 'video' && (
        <div
          className={styles.submenuWrap}
          onMouseEnter={() => onOpenSub('conform')}
          onMouseLeave={() => onOpenSub(null)}
        >
          <button type="button" onClick={() => onOpenSub(openSub === 'conform' ? null : 'conform')}>
            <span>📐 Scale / Conform</span>
            <span>▸</span>
          </button>
          {openSub === 'conform' && (
            <div className={styles.submenuFlyout}>
              {(
                [
                  ['none', '1:1 Native (None)'],
                  ['fit', 'Fit to Frame'],
                  ['fill', 'Fill Frame'],
                ] as const
              ).map(([mode, label]) => (
                <button key={mode} type="button" onClick={() => applyConform(mode)}>
                  <span>{label}</span>
                  <span>{(clip.params.transform.spatialConform ?? 'none') === mode ? '✓' : ''}</span>
                </button>
              ))}
              <div className={styles.contextDivider} />
              <button
                type="button"
                onClick={() => {
                  dispatch({
                    type: 'updateClipParams',
                    clipId: clip.id,
                    params: { transform: { ...DEFAULT_TRANSFORM } },
                  });
                  onClose();
                }}
              >
                <span>Reset Transform</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div
        className={styles.submenuWrap}
        onMouseEnter={() => onOpenSub('audio')}
        onMouseLeave={() => onOpenSub(null)}
      >
        <button type="button" onClick={() => onOpenSub(openSub === 'audio' ? null : 'audio')}>
          <span>🔊 Audio</span>
          <span>▸</span>
        </button>
        {openSub === 'audio' && (
          <div className={styles.submenuFlyout}>
            <button
              type="button"
              onClick={() => {
                dispatch({
                  type: 'updateClipParams',
                  clipId: clip.id,
                  params: { audio: { ...clip.params.audio, muted: !clip.params.audio.muted } },
                });
                onClose();
              }}
            >
              <span>{clip.params.audio.muted ? 'Unmute Clip' : 'Mute Clip'}</span>
              <span>{clip.params.audio.muted ? '✓' : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                dispatch({
                  type: 'setClipFades',
                  clipId: clip.id,
                  fadeInTicks: fadeHalfSec,
                  fadeOutTicks: fadeHalfSec,
                  updateLinked: true,
                });
                onClose();
              }}
            >
              <span>Add 0.5s Fades (In/Out)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                dispatch({
                  type: 'setClipFades',
                  clipId: clip.id,
                  fadeInTicks: 0,
                  fadeOutTicks: 0,
                  updateLinked: true,
                });
                onClose();
              }}
            >
              <span>Clear Audio Fades</span>
            </button>
            {trackKind === 'audio' && (
              <button
                type="button"
                onClick={() => {
                  void autoDuckClipUnderDialogue(clip);
                  onClose();
                }}
              >
                <span>🦆 Auto-Duck Under Dialogue</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void startClipStemSplit(clip, true);
                onClose();
              }}
            >
              <span>🎙 Split Voice &amp; Background</span>
            </button>
          </div>
        )}
      </div>
    </>
  );
}
