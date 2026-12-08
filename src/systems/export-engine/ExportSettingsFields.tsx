import React from 'react';
import { ExportCodec } from '../../contracts';
import styles from './ExportModal.module.css';
import {
  CODEC_PRESETS,
  FPS_PRESETS,
  QUALITY_PRESETS,
  RESOLUTION_PRESETS,
  ResolutionPresetId,
} from './exportPresets';

interface ExportSettingsFieldsProps {
  readonly isExporting: boolean;
  readonly codec: ExportCodec;
  readonly fpsIdx: number;
  readonly resPreset: ResolutionPresetId;
  readonly customW: number;
  readonly customH: number;
  readonly crf: number;
  readonly audioBitrate: 192 | 320;
  readonly exportRange: 'full' | 'inout';
  readonly hasInOutRange: boolean;
  readonly inOutLabel: string;
  readonly outputPath: string;
  readonly canBrowse: boolean;
  readonly onCodecChange: (c: ExportCodec) => void;
  readonly onFpsIdxChange: (idx: number) => void;
  readonly onResPresetChange: (id: ResolutionPresetId) => void;
  readonly onCustomWChange: (w: number) => void;
  readonly onCustomHChange: (h: number) => void;
  readonly onCrfChange: (crf: number) => void;
  readonly onAudioBitrateChange: (br: 192 | 320) => void;
  readonly onExportRangeChange: (r: 'full' | 'inout') => void;
  readonly onBrowseOutput: () => void;
}

export function ExportSettingsFields(props: ExportSettingsFieldsProps): React.ReactElement {
  const { isExporting, codec, resPreset } = props;
  const isMp4Codec = codec === 'h264' || codec === 'hevc';

  return (
    <>
      <div className={styles.grid2}>
        <div className={styles.field}>
          <span className={styles.label}>Format / Codec</span>
          <select
            className={styles.select}
            disabled={isExporting}
            value={codec}
            onChange={(e) => props.onCodecChange(e.target.value as ExportCodec)}
          >
            {CODEC_PRESETS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Frame Rate</span>
          <select
            className={styles.select}
            disabled={isExporting || codec === 'wav'}
            value={props.fpsIdx}
            onChange={(e) => props.onFpsIdxChange(Number(e.target.value))}
          >
            {FPS_PRESETS.map((f, idx) => (
              <option key={f.label} value={idx}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {codec !== 'wav' && (
        <div className={styles.field}>
          <span className={styles.label}>Resolution</span>
          <select
            className={styles.select}
            disabled={isExporting}
            value={resPreset}
            onChange={(e) => props.onResPresetChange(e.target.value as ResolutionPresetId)}
          >
            {RESOLUTION_PRESETS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          {resPreset === 'custom' && (
            <div className={styles.grid2}>
              <input
                type="number"
                className={styles.numInput}
                min={64}
                max={7680}
                step={2}
                disabled={isExporting}
                value={props.customW}
                onChange={(e) => props.onCustomWChange(Number(e.target.value) || 1920)}
              />
              <input
                type="number"
                className={styles.numInput}
                min={64}
                max={4320}
                step={2}
                disabled={isExporting}
                value={props.customH}
                onChange={(e) => props.onCustomHChange(Number(e.target.value) || 1080)}
              />
            </div>
          )}
        </div>
      )}

      {isMp4Codec && (
        <div className={styles.grid2}>
          <div className={styles.field}>
            <span className={styles.label}>Video Quality</span>
            <select
              className={styles.select}
              disabled={isExporting}
              value={props.crf}
              onChange={(e) => props.onCrfChange(Number(e.target.value))}
            >
              {QUALITY_PRESETS.map((q) => (
                <option key={q.crf} value={q.crf}>
                  {q.label}
                </option>
              ))}
            </select>
          </div>

          <div className={styles.field}>
            <span className={styles.label}>Audio Bitrate</span>
            <select
              className={styles.select}
              disabled={isExporting}
              value={props.audioBitrate}
              onChange={(e) => props.onAudioBitrateChange(Number(e.target.value) as 192 | 320)}
            >
              <option value={320}>AAC 320 kbps (Studio)</option>
              <option value={192}>AAC 192 kbps (Standard)</option>
            </select>
          </div>
        </div>
      )}

      <div className={styles.field}>
        <span className={styles.label}>Export Range</span>
        <select
          className={styles.select}
          disabled={isExporting}
          value={props.hasInOutRange ? props.exportRange : 'full'}
          onChange={(e) => props.onExportRangeChange(e.target.value as 'full' | 'inout')}
        >
          <option value="full">Full Timeline</option>
          <option value="inout" disabled={!props.hasInOutRange}>
            {props.hasInOutRange
              ? `In / Out Range (${props.inOutLabel})`
              : 'In / Out Range (Mark I / O on timeline first)'}
          </option>
        </select>
      </div>

      <div className={styles.field}>
        <span className={styles.label}>Output File</span>
        <div className={styles.row}>
          <div className={styles.pathBox} title={props.outputPath}>
            {props.outputPath || 'Click Browse... or Start Export to choose destination'}
          </div>
          <button
            type="button"
            className={styles.btn}
            disabled={isExporting || !props.canBrowse}
            onClick={props.onBrowseOutput}
          >
            Browse...
          </button>
        </div>
      </div>
    </>
  );
}
