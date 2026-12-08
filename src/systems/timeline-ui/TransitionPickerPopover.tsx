import React, { useEffect, useRef, useState } from 'react';
import {
  ClipTransition,
  RationalFps,
  TrackKind,
  TransitionKind,
  clampMorphCutDurationTicks,
  framesToTicks,
} from '../../contracts';
import { useEditorStore } from '../../shared';
import {
  SeamRecommendation,
  analyzeSeamlessCutPair,
  applySeamlessCutRecommendation,
} from './seamlessCutAction';
import popStyles from './TimelinePopovers.module.css';

const VIDEO_TRANSITIONS: readonly {
  readonly kind: TransitionKind;
  readonly label: string;
  readonly icon: string;
}[] = [
  { kind: 'cross-dissolve', label: 'Dissolve', icon: '⧓' },
  { kind: 'morph-cut', label: 'Morph Cut', icon: '≋' },
  { kind: 'dip-to-black', label: 'Dip Black', icon: '◐' },
  { kind: 'dip-to-white', label: 'Dip White', icon: '◑' },
  { kind: 'wipe-left', label: 'Wipe L', icon: '◧' },
  { kind: 'wipe-right', label: 'Wipe R', icon: '◨' },
  { kind: 'slide-left', label: 'Slide', icon: '⇄' },
  { kind: 'zoom-dissolve', label: 'Zoom', icon: '⊕' },
  { kind: 'flash-white', label: 'Flash', icon: '✦' },
];

const DURATION_PRESETS = [
  { label: '0.25s', sec: 0.25 },
  { label: '0.5s', sec: 0.5 },
  { label: '1.0s', sec: 1.0 },
  { label: '1.5s', sec: 1.5 },
] as const;

interface TransitionPickerPopoverProps {
  readonly transition: ClipTransition;
  readonly trackKind: TrackKind;
  readonly x: number;
  readonly y: number;
  readonly fps: RationalFps;
  readonly onUpdate: (patch: { kind?: TransitionKind; durationTicks?: number }) => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

export function TransitionPickerPopover({
  transition,
  trackKind,
  x,
  y,
  fps,
  onUpdate,
  onDelete,
  onClose,
}: TransitionPickerPopoverProps): React.ReactElement {
  const popRef = useRef<HTMLDivElement | null>(null);
  const project = useEditorStore((s) => s.project);
  const proxyEnabled = useEditorStore((s) => s.proxyEnabled);
  const [seamStatus, setSeamStatus] = useState<'idle' | 'scanning' | 'ready' | 'none'>('idle');
  const [seamRec, setSeamRec] = useState<SeamRecommendation | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent): void => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const fpsRate = fps.num / fps.den;
  const left = Math.min(x, window.innerWidth - 280);
  const top = Math.max(8, y - 165);

  const items =
    trackKind === 'audio'
      ? [{ kind: 'audio-crossfade' as TransitionKind, label: 'Constant Power', icon: '⋈' }]
      : VIDEO_TRANSITIONS;

  return (
    <div
      ref={popRef}
      className={popStyles.popover}
      style={{ left, top, width: 266 }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={popStyles.popoverHeader}>
        <span>Transition Type</span>
        <span className={popStyles.popoverTime}>{transition.kind}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
        {items.map((it) => {
          const active = transition.kind === it.kind;
          return (
            <button
              key={it.kind}
              type="button"
              onClick={() =>
                onUpdate(
                  it.kind === 'morph-cut'
                    ? {
                        kind: it.kind,
                        durationTicks: clampMorphCutDurationTicks(transition.durationTicks, fps),
                      }
                    : { kind: it.kind }
                )
              }
              style={{
                border: `1px solid ${active ? '#60a5fa' : '#3a3f4a'}`,
                background: active ? 'rgba(59, 130, 246, 0.25)' : '#1a1d22',
                color: active ? '#fff' : '#cbd5e1',
                borderRadius: 4,
                padding: '5px 2px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 2,
                fontSize: 9,
              }}
            >
              <span style={{ fontSize: 13, lineHeight: 1 }}>{it.icon}</span>
              <span>{it.label}</span>
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 4 }}>
        {(transition.kind === 'morph-cut'
          ? [4, 6, 10, 16].map((f) => ({ label: `${f}f`, ticks: framesToTicks(f, fps) }))
          : DURATION_PRESETS.map((p) => ({
              label: p.label,
              ticks: framesToTicks(Math.max(2, Math.round(p.sec * fpsRate)), fps),
            }))
        ).map((p) => {
          const active = Math.abs(transition.durationTicks - p.ticks) < framesToTicks(1, fps);
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => onUpdate({ durationTicks: p.ticks })}
              style={{
                flex: 1,
                border: `1px solid ${active ? '#60a5fa' : '#3a3f4a'}`,
                background: active ? 'rgba(59, 130, 246, 0.22)' : '#1a1d22',
                color: '#e2e8f0',
                borderRadius: 4,
                padding: '3px 0',
                fontSize: 10,
                cursor: 'pointer',
              }}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {trackKind === 'video' && transition.fromClipId && transition.toClipId && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <button
            type="button"
            disabled={seamStatus === 'scanning'}
            onClick={() => {
              const trk = project.tracks.find((t) => t.id === transition.trackId);
              const clipA = trk?.clips.find((c) => c.id === transition.fromClipId);
              const clipB = trk?.clips.find((c) => c.id === transition.toClipId);
              if (!clipA || !clipB) return;
              setSeamStatus('scanning');
              void analyzeSeamlessCutPair(project, clipA, clipB, proxyEnabled).then((rec) => {
                if (rec) {
                  setSeamRec(rec);
                  setSeamStatus('ready');
                } else {
                  setSeamStatus('none');
                }
              });
            }}
            style={{
              border: '1px solid #3a3f4a',
              background: '#1a1d22',
              color: '#93c5fd',
              borderRadius: 4,
              padding: '4px 6px',
              fontSize: 10,
              cursor: 'pointer',
            }}
          >
            {seamStatus === 'scanning' ? 'Scanning 1.5s seam...' : '✨ Find Seamless Cut Point'}
          </button>
          {seamStatus === 'ready' && seamRec && (
            <button
              type="button"
              onClick={() => {
                applySeamlessCutRecommendation(seamRec);
                onClose();
              }}
              style={{
                border: '1px solid #34d399',
                background: 'rgba(16, 185, 129, 0.16)',
                color: '#6ee7b7',
                borderRadius: 4,
                padding: '4px 6px',
                fontSize: 10,
                cursor: 'pointer',
              }}
            >
              Apply Best Seam ({seamRec.score}% match: {seamRec.leftDeltaFrames}f / +{seamRec.rightDeltaFrames}f)
            </button>
          )}
        </div>
      )}

      <div className={popStyles.popoverActions}>
        <button
          type="button"
          className={popStyles.popoverDangerBtn}
          onClick={() => {
            onDelete();
            onClose();
          }}
        >
          Remove
        </button>
        <button type="button" className={popStyles.popoverDoneBtn} onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
