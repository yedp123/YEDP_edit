import { ExportRequest } from '../../src/contracts/ipc-types';
import { MediaAsset } from '../../src/contracts/project-types';
import { Ticks, ticksToFrames, ticksToSeconds } from '../../src/contracts/time';
import {
  appendAtempoFilters,
  findFadeDurationsSec,
  getTimelineMaxTicks,
  isTrackAudible,
  sliceClipToExportRange,
} from './exportPlanHelpers';

export interface BuiltExportPlan {
  readonly inputPaths: readonly string[];
  readonly filterScript: string;
  readonly hasVideoOut: boolean;
  readonly hasAudioOut: boolean;
  readonly totalDurationTicks: Ticks;
  readonly totalDurationSec: number;
  readonly totalFrames: number;
  readonly outWidth: number;
  readonly outHeight: number;
}

/**
 * Pure, deterministic FFmpeg `-filter_complex_script` generator from `ProjectState`.
 * Reads ONLY `asset.filePath` (never `.yedp-cache/proxies/`).
 */
export function buildExportFilterPlan(req: ExportRequest): BuiltExportPlan {
  const { project, codec } = req;
  const timelineEndTicks = getTimelineMaxTicks(project);
  const rangeStartTicks = Math.max(0, req.rangeStartTicks ?? 0);
  const rangeEndTicks =
    req.rangeEndTicks !== undefined && req.rangeEndTicks > rangeStartTicks
      ? Math.min(req.rangeEndTicks, timelineEndTicks > 0 ? timelineEndTicks : req.rangeEndTicks)
      : timelineEndTicks;
  const totalDurationTicks = Math.max(0, rangeEndTicks - rangeStartTicks);
  if (totalDurationTicks <= 0) {
    throw new Error('Timeline has no active clips to export.');
  }

  const safeW = Number.isFinite(req.width) && req.width > 0 ? req.width : 1920;
  const safeH = Number.isFinite(req.height) && req.height > 0 ? req.height : 1080;
  const outWidth = Math.max(2, Math.floor(safeW / 2) * 2);
  const outHeight = Math.max(2, Math.floor(safeH / 2) * 2);
  const totalDurationSec = Math.max(0.05, ticksToSeconds(totalDurationTicks));
  const totalFrames = Math.max(1, ticksToFrames(totalDurationTicks, req.fps));
  const fpsStr = `${req.fps.num}/${req.fps.den}`;

  const assetById = new Map<string, MediaAsset>(project.assets.map((a) => [a.id, a]));
  const inputIndexByPath = new Map<string, number>();
  const inputPaths: string[] = [];

  const registerFilePathInput = (filePath: string): number => {
    let idx = inputIndexByPath.get(filePath);
    if (idx === undefined) {
      idx = inputPaths.length;
      inputIndexByPath.set(filePath, idx);
      inputPaths.push(filePath);
    }
    return idx;
  };

  const registerAssetInput = (assetId: string): { asset: MediaAsset; idx: number } => {
    const asset = assetById.get(assetId);
    if (!asset) throw new Error(`Missing media asset "${assetId}".`);
    if (asset.isOffline) throw new Error(`Media asset "${asset.name}" is offline. Relink before exporting.`);
    if (
      asset.filePath.startsWith('mock://') ||
      asset.filePath.startsWith('\\\\') ||
      asset.filePath.startsWith('//') ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(asset.filePath)
    ) {
      throw new Error(`Invalid or remote media path for "${asset.name}".`);
    }
    const idx = registerFilePathInput(asset.filePath);
    return { asset, idx };
  };

  const lines: string[] = [];
  const wantsVideo = codec !== 'wav';
  let hasVideoOut = false;

  if (wantsVideo) {
    const pixFmt = codec === 'prores' ? 'yuv422p10le' : 'yuv420p';
    const rawBg = project.sequence.backgroundColor;
    const ffmpegBg =
      typeof rawBg === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawBg)
        ? `0x${rawBg.slice(1).toLowerCase()}`
        : 'black';
    lines.push(
      `color=c=${ffmpegBg}:s=${outWidth}x${outHeight}:r=${fpsStr}:d=${totalDurationSec.toFixed(6)},format=rgba[vbase_0]`
    );

    const visibleVideoTracks = project.tracks.filter((t) => t.kind === 'video' && t.visible).reverse();
    let stage = 0;

    for (const track of visibleVideoTracks) {
      for (const clip of track.clips) {
        const sliced = sliceClipToExportRange(clip, rangeStartTicks, rangeEndTicks);
        if (!sliced) continue;
        const { asset, idx } = registerAssetInput(clip.assetId);
        if (!asset.hasVideo && asset.kind !== 'image') continue;

        const inSec = ticksToSeconds(sliced.effSourceInTicks);
        const durSec = ticksToSeconds(sliced.effDurTicks);
        const sourceDurSec = ticksToSeconds(sliced.sourceSpanTicks);
        const startSec = ticksToSeconds(sliced.relStartTicks);
        const endSec = startSec + durSec;
        const { fadeInSec, fadeOutSec } = findFadeDurationsSec(
          clip,
          track.transitions,
          sliced.sliceOffsetTicks,
          sliced.effDurTicks
        );
        const oneFrameSec = Math.max(0.01, (req.fps.den / req.fps.num) * 2);

        let srcTrim: string;
        if (asset.kind === 'image') {
          srcTrim = `[${idx}:v]loop=loop=-1:size=1:start=0,trim=start=0:duration=${durSec.toFixed(6)},setpts=PTS-STARTPTS`;
        } else if (sliced.isFreeze) {
          srcTrim = `[${idx}:v]trim=start=${inSec.toFixed(6)}:duration=${oneFrameSec.toFixed(6)},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${durSec.toFixed(6)},trim=start=0:duration=${durSec.toFixed(6)},setpts=PTS-STARTPTS`;
        } else if (sliced.clipReversed) {
          srcTrim = `[${idx}:v]trim=start=${inSec.toFixed(6)}:duration=${sourceDurSec.toFixed(6)},setpts=PTS-STARTPTS,reverse,setpts=(PTS-STARTPTS)/${sliced.clipSpeed.toFixed(6)}`;
        } else if (Math.abs(sliced.clipSpeed - 1) > 0.001) {
          srcTrim = `[${idx}:v]trim=start=${inSec.toFixed(6)}:duration=${sourceDurSec.toFixed(6)},setpts=(PTS-STARTPTS)/${sliced.clipSpeed.toFixed(6)}`;
        } else {
          srcTrim = `[${idx}:v]trim=start=${inSec.toFixed(6)}:duration=${durSec.toFixed(6)},setpts=PTS-STARTPTS`;
        }

        const parts: string[] = [
          srcTrim,
          `fps=${fpsStr}`,
          `scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease`,
          `pad=${outWidth}:${outHeight}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
          'setsar=1',
          'format=rgba',
        ];

        const opacity = Math.max(0, Math.min(100, clip.params.opacity));
        if (opacity < 99.9) {
          parts.push(`colorchannelmixer=aa=${(opacity / 100).toFixed(4)}`);
        }
        if (fadeInSec > 0.005) {
          parts.push(`fade=t=in:st=0:d=${fadeInSec.toFixed(4)}:alpha=1`);
        }
        if (fadeOutSec > 0.005) {
          const outSt = Math.max(0, durSec - fadeOutSec);
          parts.push(`fade=t=out:st=${outSt.toFixed(4)}:d=${fadeOutSec.toFixed(4)}:alpha=1`);
        }
        parts.push(`setpts=PTS+${startSec.toFixed(6)}/TB[vclip_${stage}]`);
        lines.push(parts.join(','));

        lines.push(
          `[vbase_${stage}][vclip_${stage}]overlay=x=0:y=0:eof_action=pass:enable='between(t,${startSec.toFixed(6)},${endSec.toFixed(6)})'[vbase_${stage + 1}]`
        );
        stage += 1;
      }
    }

    lines.push(`[vbase_${stage}]format=${pixFmt}[vout]`);
    hasVideoOut = true;
  }

  const anySolo = project.tracks.some((t) => t.solo);
  const audioClipLabels: string[] = [];

  if (!req.preRenderedAudioPath) {
    for (const track of project.tracks) {
      if (!isTrackAudible(track, anySolo)) continue;
      if (track.kind === 'video' && !track.visible) continue;

      for (const clip of track.clips) {
        if (clip.params.audio.muted || clip.params.freezeFrame) continue;
        const sliced = sliceClipToExportRange(clip, rangeStartTicks, rangeEndTicks);
        if (!sliced) continue;
        const asset = assetById.get(clip.assetId);
        if (!asset || !asset.hasAudio) continue;

        const { idx: rawIdx } = registerAssetInput(clip.assetId);
        const wantsClean =
          !clip.params.audio.bypassFx &&
          (clip.params.audio.noiseReductionEnabled || clip.params.audio.normalizeVoiceEnabled);
        const cleanPath = clip.params.audio.cleanedCachePath ?? asset.cleanedAudioPath;
        const idx =
          wantsClean && cleanPath && !cleanPath.startsWith('mock://')
            ? registerFilePathInput(cleanPath)
            : rawIdx;
        const inSec = ticksToSeconds(sliced.effSourceInTicks);
        const durSec = ticksToSeconds(sliced.effDurTicks);
        const sourceDurSec = ticksToSeconds(sliced.sourceSpanTicks);
        const delayMs = Math.max(0, Math.round(ticksToSeconds(sliced.relStartTicks) * 1000));
        const volDb = Number.isFinite(clip.params.audio.volumeDb) ? clip.params.audio.volumeDb : 0;
        const { fadeInSec, fadeOutSec } = findFadeDurationsSec(
          clip,
          track.transitions,
          sliced.sliceOffsetTicks,
          sliced.effDurTicks
        );

        const label = `aclip_${audioClipLabels.length}`;
        const aParts: string[] = [
          `[${idx}:a]atrim=start=${inSec.toFixed(6)}:duration=${sourceDurSec.toFixed(6)}`,
          'asetpts=PTS-STARTPTS',
          'aresample=48000',
          'aformat=sample_fmts=fltp:channel_layouts=stereo',
        ];
        if (sliced.clipReversed) {
          aParts.push('areverse');
        }
        appendAtempoFilters(aParts, sliced.clipSpeed);
        if (Math.abs(volDb) > 0.01) {
          aParts.push(`volume=${volDb.toFixed(2)}dB`);
        }
        if (fadeInSec > 0.005) {
          aParts.push(`afade=t=in:st=0:d=${fadeInSec.toFixed(4)}`);
        }
        if (fadeOutSec > 0.005) {
          const outSt = Math.max(0, durSec - fadeOutSec);
          aParts.push(`afade=t=out:st=${outSt.toFixed(4)}:d=${fadeOutSec.toFixed(4)}`);
        }
        if (delayMs > 0) {
          aParts.push(`adelay=${delayMs}|${delayMs}`);
        }
        lines.push(`${aParts.join(',')}[${label}]`);
        audioClipLabels.push(`[${label}]`);
      }
    }
  }

  let hasAudioOut = Boolean(req.preRenderedAudioPath);
  if (!req.preRenderedAudioPath && audioClipLabels.length > 0) {
    lines.push(
      `anullsrc=r=48000:cl=stereo,atrim=duration=${totalDurationSec.toFixed(6)},asetpts=PTS-STARTPTS[abed]`
    );
    const mixInputs = `[abed]${audioClipLabels.join('')}`;
    lines.push(
      `${mixInputs}amix=inputs=${audioClipLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`
    );
    hasAudioOut = true;
  } else if (!req.preRenderedAudioPath && codec === 'wav') {
    lines.push(
      `anullsrc=r=48000:cl=stereo,atrim=duration=${totalDurationSec.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
    );
    hasAudioOut = true;
  }

  return {
    inputPaths,
    filterScript: `${lines.join(';\n')}\n`,
    hasVideoOut,
    hasAudioOut,
    totalDurationTicks,
    totalDurationSec,
    totalFrames,
    outWidth,
    outHeight,
  };
}
