import React, { useState } from 'react';
import { FPS_23_976, FPS_24, FPS_25, FPS_30, FPS_60, RationalFps } from '../contracts';
import { useEditorStore } from '../shared';
import modalStyles from './CacheSettingsModal.module.css';
import styles from './SequenceSettingsModal.module.css';

interface ResolutionPreset {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

const RES_PRESETS: readonly ResolutionPreset[] = [
  { id: '1920x1080', label: '1920 × 1080 (1080p Landscape)', width: 1920, height: 1080 },
  { id: '1080x1920', label: '1080 × 1920 (1080p Vertical 9:16)', width: 1080, height: 1920 },
  { id: '2560x1440', label: '2560 × 1440 (1440p QHD)', width: 2560, height: 1440 },
  { id: '3840x2160', label: '3840 × 2160 (4K UHD)', width: 3840, height: 2160 },
];

const FPS_OPTIONS: readonly { readonly id: string; readonly label: string; readonly fps: RationalFps }[] = [
  { id: '24000/1001', label: '23.976 fps (Film NTSC)', fps: FPS_23_976 },
  { id: '24/1', label: '24 fps (Cinema)', fps: FPS_24 },
  { id: '25/1', label: '25 fps (PAL)', fps: FPS_25 },
  { id: '30/1', label: '30 fps', fps: FPS_30 },
  { id: '60/1', label: '60 fps', fps: FPS_60 },
];

function matchResPreset(w: number, h: number): string {
  const found = RES_PRESETS.find((p) => p.width === w && p.height === h);
  return found ? found.id : 'custom';
}

function matchFpsId(fps: RationalFps): string {
  const key = `${fps.num}/${fps.den}`;
  return FPS_OPTIONS.some((o) => o.id === key) ? key : '24/1';
}

interface SequenceSettingsModalProps {
  readonly onClose: () => void;
}

export function SequenceSettingsModal({ onClose }: SequenceSettingsModalProps): React.ReactElement {
  const sequence = useEditorStore((s) => s.project.sequence);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [resId, setResId] = useState<string>(() => matchResPreset(sequence.width, sequence.height));
  const [width, setWidth] = useState<number>(sequence.width);
  const [height, setHeight] = useState<number>(sequence.height);
  const [fpsId, setFpsId] = useState<string>(() => matchFpsId(sequence.fps));
  const [bgColor, setBgColor] = useState<string>(sequence.backgroundColor ?? '#000000');
  const [error, setError] = useState<string | null>(null);

  const handlePresetChange = (nextId: string): void => {
    setResId(nextId);
    const preset = RES_PRESETS.find((p) => p.id === nextId);
    if (preset) {
      setWidth(preset.width);
      setHeight(preset.height);
    }
  };

  const handleApply = (): void => {
    const cleanW = Math.round(width);
    const cleanH = Math.round(height);
    if (!Number.isSafeInteger(cleanW) || cleanW < 16 || !Number.isSafeInteger(cleanH) || cleanH < 16) {
      setError('Width and height must be integers >= 16.');
      return;
    }
    if (!/^#[0-9a-fA-F]{6}$/.test(bgColor)) {
      setError('Background color must be a valid hex color (e.g. #000000).');
      return;
    }
    const fpsObj = FPS_OPTIONS.find((f) => f.id === fpsId)?.fps ?? sequence.fps;
    dispatch({
      type: 'updateSequenceSettings',
      sequence: {
        width: cleanW,
        height: cleanH,
        fps: fpsObj,
        backgroundColor: bgColor.toLowerCase(),
      },
    });
    onClose();
  };

  return (
    <div data-yedp-modal="true" className={modalStyles.backdrop} onPointerDown={onClose}>
      <div className={modalStyles.modal} onPointerDown={(e) => e.stopPropagation()}>
        <div className={modalStyles.header}>
          <span>Sequence / Composition Settings</span>
          <button type="button" className={modalStyles.closeBtn} onClick={onClose}>
            ×
          </button>
        </div>

        <div className={modalStyles.body}>
          <div className={modalStyles.field}>
            <div className={modalStyles.label}>Resolution Preset</div>
            <select
              className={styles.select}
              value={resId}
              onChange={(e) => handlePresetChange(e.target.value)}
            >
              {RES_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom</option>
            </select>
          </div>

          <div className={styles.row2}>
            <div className={modalStyles.field}>
              <div className={modalStyles.label}>Width (px)</div>
              <input
                type="number"
                className={styles.numInput}
                min={16}
                max={7680}
                step={2}
                value={width}
                onChange={(e) => {
                  setResId('custom');
                  setWidth(Number(e.target.value));
                }}
              />
            </div>
            <div className={modalStyles.field}>
              <div className={modalStyles.label}>Height (px)</div>
              <input
                type="number"
                className={styles.numInput}
                min={16}
                max={4320}
                step={2}
                value={height}
                onChange={(e) => {
                  setResId('custom');
                  setHeight(Number(e.target.value));
                }}
              />
            </div>
          </div>

          <div className={modalStyles.field}>
            <div className={modalStyles.label}>Frame Rate (FPS)</div>
            <select
              className={styles.select}
              value={fpsId}
              onChange={(e) => setFpsId(e.target.value)}
            >
              {FPS_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className={modalStyles.field}>
            <div className={modalStyles.label}>Canvas Background Color</div>
            <div className={styles.colorRow}>
              <input
                type="color"
                className={styles.colorPicker}
                value={/^#[0-9a-fA-F]{6}$/.test(bgColor) ? bgColor : '#000000'}
                onChange={(e) => setBgColor(e.target.value)}
              />
              <input
                type="text"
                className={styles.hexInput}
                value={bgColor}
                maxLength={7}
                onChange={(e) => setBgColor(e.target.value)}
              />
              <button
                type="button"
                className={modalStyles.btn}
                onClick={() => setBgColor('#000000')}
              >
                Reset
              </button>
            </div>
          </div>

          {error && <div className={styles.error}>{error}</div>}
        </div>

        <div className={modalStyles.footer}>
          <button type="button" className={modalStyles.btn} onClick={onClose}>
            Cancel
          </button>
          <div style={{ flex: 1 }} />
          <button type="button" className={modalStyles.primaryBtn} onClick={handleApply}>
            Apply Settings
          </button>
        </div>
      </div>
    </div>
  );
}
