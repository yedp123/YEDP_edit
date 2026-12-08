import React, { useEffect, useState } from 'react';
import {
  ClipTitleParams,
  TimelineClip,
  WhisperModelStatus,
  WhisperSegment,
  computeClipSourceSpanTicks,
  snapTicksToFrame,
  ticksPerFrame,
  ticksToSeconds,
} from '../../contracts';
import {
  CollapsibleSection,
  ParamSlider,
  extractSubtitleSegmentsFromProject,
  generateSrtFromSegments,
  useEditorStore,
} from '../../shared';
import {
  DEFAULT_SILENCE_STRIP_OPTIONS,
  SilenceStripOptions,
  detectSilentRangesFromPeaks,
} from '../audio-engine';
import { findAssetById, invertClipSourceSpanToLocalTicks } from '../core';
import styles from './InspectorPanel.module.css';

type CaptionStyleId = 'clean-cinema' | 'pill-box' | 'short-punch';

const CAPTION_PRESETS: Record<CaptionStyleId, Partial<ClipTitleParams>> = {
  'clean-cinema': {
    fontSize: 42,
    fontWeight: 600,
    fillColor: '#ffffff',
    outline: { enabled: true, color: '#000000', width: 3 },
    backgroundBox: { enabled: false, color: '#000000', opacity: 65, padding: 10, cornerRadius: 8 },
  },
  'pill-box': {
    fontSize: 40,
    fontWeight: 700,
    fillColor: '#ffffff',
    outline: { enabled: false, color: '#000000', width: 0 },
    backgroundBox: { enabled: true, color: '#111318', opacity: 82, padding: 14, cornerRadius: 12 },
  },
  'short-punch': {
    fontSize: 58,
    fontWeight: 900,
    fillColor: '#fde047',
    outline: { enabled: true, color: '#000000', width: 5 },
    backgroundBox: { enabled: false, color: '#000000', opacity: 65, padding: 10, cornerRadius: 8 },
  },
};

export function AiCaptionsSilenceCard({ clip }: { readonly clip: TimelineClip }): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [status, setStatus] = useState<WhisperModelStatus | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [styleId, setStyleId] = useState<CaptionStyleId>('clean-cinema');
  const [lastSegs, setLastSegs] = useState<readonly WhisperSegment[]>([]);

  const [silOpts, setSilOpts] = useState<SilenceStripOptions>(DEFAULT_SILENCE_STRIP_OPTIONS);
  const [silPreview, setSilPreview] = useState<{ count: number; sec: number; ranges: readonly { startTicks: number; endTicks: number }[] } | null>(null);

  useEffect(() => {
    void window.yedpBridge?.captions.getStatus().then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    const bridge = window.yedpBridge;
    if (!bridge) return;
    return bridge.media.onJobProgress((ev) => {
      if (ev.kind === 'captions') {
        setBusyMsg(ev.percent >= 100 ? null : `${ev.stage} (${ev.percent}%)`);
      }
    });
  }, []);

  const handleInstall = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    if (!bridge || busyMsg) return;
    setBusyMsg('Installing Whisper...');
    try {
      const next = await bridge.captions.install(`whisper-dl-${Date.now()}`);
      setStatus(next);
    } finally {
      setBusyMsg(null);
    }
  };

  const handleTranscribe = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    const asset = findAssetById(project, clip.assetId);
    if (!bridge || !asset || asset.isOffline || !asset.hasAudio || busyMsg) return;
    setBusyMsg('Transcribing speech...');
    try {
      const totalSpanTicks = Math.max(1, computeClipSourceSpanTicks(clip, clip.durationTicks));
      const res = await bridge.captions.transcribe({
        jobId: `whisper-${clip.id}-${Date.now()}`,
        filePath: asset.filePath,
        startSec: ticksToSeconds(clip.sourceInTicks),
        durationSec: ticksToSeconds(totalSpanTicks),
        fps: project.sequence.fps,
      });
      setLastSegs(res.segments);
      if (res.segments.length === 0) {
        setBusyMsg('No speech detected.');
        return;
      }
      const preset = CAPTION_PRESETS[styleId];
      const baseId = `cap-${Date.now().toString(36)}`;
      const tpf = ticksPerFrame(project.sequence.fps);
      const isRev = Boolean(clip.params.reversed);
      const mapSrcToLocal = (srcOffset: number): number => {
        const consumed = isRev ? Math.max(0, totalSpanTicks - srcOffset) : srcOffset;
        return snapTicksToFrame(invertClipSourceSpanToLocalTicks(clip, consumed), project.sequence.fps);
      };
      dispatch({
        type: 'createTitleClipsBatch',
        items: res.segments.map((seg, i) => {
          const localA = mapSrcToLocal(seg.startTicks);
          const localB = mapSrcToLocal(seg.endTicks);
          const localStart = Math.min(localA, localB);
          const localEnd = Math.max(localA, localB);
          return {
            clipId: `${baseId}-${i}`,
            startTicks: clip.timelineStartTicks + localStart,
            durationTicks: Math.max(tpf, localEnd - localStart),
            text: seg.text,
            titlePatch: preset,
          };
        }),
        newTrackName: 'SUBTITLES',
      });
      setBusyMsg(`Created ${res.segments.length} captions`);
    } catch (err) {
      setBusyMsg(err instanceof Error ? err.message : 'Transcription failed.');
    }
  };

  const handleExportSrt = async (): Promise<void> => {
    const bridge = window.yedpBridge;
    if (!bridge) return;
    const timelineSegs = extractSubtitleSegmentsFromProject(project);
    const segs = timelineSegs.length > 0 ? timelineSegs : lastSegs;
    if (segs.length === 0) {
      setBusyMsg('No subtitle clips or captions to export.');
      return;
    }
    const srt = generateSrtFromSegments(segs);
    const saved = await bridge.exportMedia.saveSrtFile(`${project.projectName}_Captions`, srt);
    if (saved) setBusyMsg('Exported .SRT');
  };

  const handleScanSilence = async (): Promise<{ count: number; sec: number; ranges: readonly { startTicks: number; endTicks: number }[] } | null> => {
    const bridge = window.yedpBridge;
    const asset = findAssetById(project, clip.assetId);
    if (!bridge || !asset || asset.isOffline || !asset.hasAudio) return null;
    const info = await bridge.cache.getInfo(projectFilePath);
    const wf = await bridge.media.extractWaveform({
      jobId: `sil-wf-${asset.id}-${Date.now()}`,
      assetId: asset.id,
      filePath: asset.filePath,
      cacheRoot: info.activeCacheRoot,
    });
    const res = detectSilentRangesFromPeaks({
      peaks: wf.peaks,
      assetDurationTicks: asset.durationTicks,
      clip,
      options: silOpts,
      fps: project.sequence.fps,
    });
    const out = { count: res.ranges.length, sec: ticksToSeconds(res.totalRemovedTicks), ranges: res.ranges };
    setSilPreview(out);
    return out;
  };

  const handleStripSilence = async (): Promise<void> => {
    const preview = silPreview ?? (await handleScanSilence());
    if (!preview || preview.ranges.length === 0) {
      setBusyMsg('No silent pauses found matching threshold.');
      return;
    }
    dispatch({ type: 'stripSilenceRanges', ranges: preview.ranges });
    setSilPreview(null);
    setBusyMsg(`Stripped ${preview.count} pause(s) (-${preview.sec.toFixed(1)}s)`);
  };

  return (
    <CollapsibleSection title="AI Captions & Silence Cut" defaultOpen={false}>
      {!status?.installed ? (
        <button type="button" className={styles.primaryBtn} disabled={Boolean(busyMsg)} onClick={() => void handleInstall()}>
          {busyMsg ?? 'Download Whisper Model (~57 MB)'}
        </button>
      ) : (
        <>
          <div className={styles.row}>
            <span>Caption Style</span>
            <select className={styles.select} value={styleId} onChange={(e) => setStyleId(e.target.value as CaptionStyleId)}>
              <option value="clean-cinema">Clean Cinema</option>
              <option value="pill-box">Pill Box</option>
              <option value="short-punch">Short-Form Punch</option>
            </select>
          </div>
          <div className={styles.btnGrid2}>
            <button type="button" className={styles.primaryBtn} disabled={Boolean(busyMsg)} onClick={() => void handleTranscribe()}>
              Generate Captions
            </button>
            <button type="button" className={styles.secondaryBtn} onClick={() => void handleExportSrt()}>
              Export .SRT
            </button>
          </div>
        </>
      )}
      <div style={{ marginTop: 8, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
        <ParamSlider label="Min Silence" value={silOpts.minSilenceMs} min={150} max={2000} step={50} defaultValue={450} formatValue={(v) => `${Math.round(v)} ms`} onBeginTransaction={() => {}} onPreview={(v) => setSilOpts((p) => ({ ...p, minSilenceMs: v }))} onCommit={() => {}} onReset={(v) => setSilOpts((p) => ({ ...p, minSilenceMs: v }))} />
        <ParamSlider label="Threshold" value={silOpts.thresholdDb} min={-55} max={-18} step={1} defaultValue={-34} formatValue={(v) => `${Math.round(v)} dB`} onBeginTransaction={() => {}} onPreview={(v) => setSilOpts((p) => ({ ...p, thresholdDb: v }))} onCommit={() => {}} onReset={(v) => setSilOpts((p) => ({ ...p, thresholdDb: v }))} />
        <ParamSlider label="Padding" value={silOpts.paddingMs} min={0} max={300} step={10} defaultValue={100} formatValue={(v) => `${Math.round(v)} ms`} onBeginTransaction={() => {}} onPreview={(v) => setSilOpts((p) => ({ ...p, paddingMs: v }))} onCommit={() => {}} onReset={(v) => setSilOpts((p) => ({ ...p, paddingMs: v }))} />
        <div className={styles.btnGrid2}>
          <button type="button" className={styles.secondaryBtn} onClick={() => void handleScanSilence()}>
            Scan Pauses
          </button>
          <button type="button" className={styles.primaryBtn} onClick={() => void handleStripSilence()}>
            Strip Silence
          </button>
        </div>
        {silPreview && (
          <div className={styles.hint}>
            Found {silPreview.count} pause(s) • Will remove {silPreview.sec.toFixed(1)}s
          </div>
        )}
      </div>
      {busyMsg && <div className={styles.hint}>{busyMsg}</div>}
    </CollapsibleSection>
  );
}
