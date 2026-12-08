import React, { useEffect, useState } from 'react';
import {
  RifeMode,
  RifeStatus,
  SpeedRampPresetId,
  TimelineClip,
  buildSpeedRampPresetPoints,
} from '../../contracts';
import {
  cancelActiveRifeJob,
  getRifeStatus,
  installRifeEngine,
  runRifeInterpolationForClip,
  useEditorStore,
} from '../../shared';
import styles from './InspectorPanel.module.css';

interface Props {
  readonly clip: TimelineClip;
}

const RAMP_PRESETS: readonly { readonly id: SpeedRampPresetId; readonly label: string }[] = [
  { id: 'montage-speed-in', label: 'Montage Speed-In' },
  { id: 'hero-slow-down', label: 'Hero Slow-Down' },
  { id: 'jump-ramp', label: 'Jump Ramp' },
];

export function SpeedRampSection({ clip }: Props): React.ReactElement {
  const dispatch = useEditorStore((s) => s.dispatch);
  const fps = useEditorStore((s) => s.project.sequence.fps);
  const isFreeze = Boolean(clip.params.freezeFrame);
  const speedRampPoints = clip.keyframes?.speed;
  const hasRamp = Boolean(speedRampPoints && speedRampPoints.length > 0);

  const [rifeStatus, setRifeStatus] = useState<RifeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [stageText, setStageText] = useState('');
  const [percent, setPercent] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getRifeStatus().then((st) => {
      if (active) setRifeStatus(st);
    });
    return () => {
      active = false;
    };
  }, []);

  const applyPreset = (preset: SpeedRampPresetId): void => {
    const keyframes = buildSpeedRampPresetPoints(preset, clip.durationTicks, fps);
    dispatch({
      type: 'setPropertyKeyframes',
      clipId: clip.id,
      property: 'speed',
      keyframes,
    });
  };

  const clearRamp = (): void => {
    dispatch({
      type: 'setPropertyKeyframes',
      clipId: clip.id,
      property: 'speed',
      keyframes: [],
    });
  };

  const handleInstallRife = async (): Promise<void> => {
    setBusy(true);
    setErrorMsg(null);
    setPercent(2);
    setStageText('Downloading RIFE Optical-Flow Engine...');
    try {
      const next = await installRifeEngine((stage, pct) => {
        setStageText(stage);
        setPercent(pct);
      });
      setRifeStatus(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRunRife = async (mode: RifeMode): Promise<void> => {
    setBusy(true);
    setErrorMsg(null);
    setPercent(2);
    setStageText('Starting optical-flow interpolation...');
    try {
      await runRifeInterpolationForClip(clip.id, mode, (stage, pct) => {
        setStageText(stage);
        setPercent(pct);
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const rifeVariants = (clip.upscaledVariants ?? []).filter((v) => v.mode.startsWith('rife-'));
  const origAssetId = clip.originalAssetId ?? clip.assetId;

  return (
    <div style={{ marginTop: 12, paddingTop: 11, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
        <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: '#9cb3d1' }}>
          Variable Speed Ramp
        </span>
        {hasRamp && (
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{ padding: '2px 8px', fontSize: 10 }}
            onClick={clearRamp}
          >
            Clear Ramp ({speedRampPoints?.length} pts)
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 10 }}>
        {RAMP_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={isFreeze}
            className={styles.secondaryBtn}
            style={{ flex: '1 1 30%', padding: '4px 6px', fontSize: 10 }}
            onClick={() => applyPreset(p.id)}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: '#8cc7b8', marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.08)', marginBottom: 7 }}>
        Optical-Flow Slow-Mo &amp; Tail Extend (RIFE)
      </div>

      {!rifeStatus?.installed ? (
        <button
          type="button"
          className={styles.secondaryBtn}
          style={{ width: '100%' }}
          disabled={busy || isFreeze}
          onClick={() => void handleInstallRife()}
        >
          {busy ? `Installing RIFE (${percent}%)...` : 'Download RIFE Optical-Flow Engine'}
        </button>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
              disabled={busy || isFreeze}
              onClick={() => void handleRunRife('rife-2x')}
            >
              2x Smooth Slow-Mo
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
              disabled={busy || isFreeze}
              onClick={() => void handleRunRife('rife-4x')}
            >
              4x Smooth Slow-Mo
            </button>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
              disabled={busy || isFreeze}
              onClick={() => void handleRunRife('rife-tail-1s')}
            >
              Extend Tail +1s
            </button>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
              disabled={busy || isFreeze}
              onClick={() => void handleRunRife('rife-tail-2s')}
            >
              Extend Tail +2s
            </button>
          </div>
        </>
      )}

      {rifeVariants.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
          <button
            type="button"
            className={styles.secondaryBtn}
            style={{
              padding: '2px 6px',
              fontSize: 10,
              borderColor: clip.assetId === origAssetId ? 'var(--accent-blue)' : undefined,
            }}
            onClick={() =>
              dispatch({
                type: 'swapClipAssetVariant',
                clipId: clip.id,
                targetAssetId: origAssetId,
              })
            }
          >
            Original
          </button>
          {rifeVariants.map((v) => (
            <button
              key={v.assetId}
              type="button"
              className={styles.secondaryBtn}
              style={{
                padding: '2px 6px',
                fontSize: 10,
                borderColor: clip.assetId === v.assetId ? 'var(--accent-blue)' : undefined,
              }}
              onClick={() =>
                dispatch({
                  type: 'swapClipAssetVariant',
                  clipId: clip.id,
                  targetAssetId: v.assetId,
                })
              }
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      {busy && (
        <div style={{ marginTop: 6, fontSize: 10, color: 'var(--text-secondary)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
            <span>{stageText}</span>
            <button
              type="button"
              className={styles.secondaryBtn}
              style={{ padding: '1px 6px', fontSize: 9 }}
              onClick={() => void cancelActiveRifeJob()}
            >
              Cancel
            </button>
          </div>
          <div style={{ height: 4, background: 'var(--bg-elevated)', borderRadius: 2 }}>
            <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent-blue)', borderRadius: 2 }} />
          </div>
        </div>
      )}

      {errorMsg && (
        <div style={{ marginTop: 6, fontSize: 10, color: '#ef4444' }}>{errorMsg}</div>
      )}
    </div>
  );
}
