import { ExportCodec, ExportProgressEvent, ExportRequest, ExportResult, ProjectState, Ticks } from '../../contracts';
import {
  projectNeedsCompositorPipe,
  runCompositorFramePipeExport,
} from './compositorExportRunner';
import { renderOfflineAudioMixdown } from './offlineAudioMixdown';

export interface RunSingleExportOptions {
  readonly jobId: string;
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly outputPath: string;
  readonly width: number;
  readonly height: number;
  readonly fps: { readonly num: number; readonly den: number };
  readonly codec: ExportCodec;
  readonly crf: number;
  readonly audioBitrate: 192 | 320;
  readonly rangeStartTicks?: Ticks;
  readonly rangeEndTicks?: Ticks;
  readonly onProgress: (ev: ExportProgressEvent) => void;
  readonly isCancelled: () => boolean;
}

export async function runSingleExportJob(opts: RunSingleExportOptions): Promise<ExportResult> {
  const bridge = window.yedpBridge;
  if (!bridge) return { ok: false, error: 'Electron bridge unavailable.' };

  const {
    jobId,
    project,
    projectFilePath,
    outputPath,
    width,
    height,
    fps,
    codec,
    crf,
    audioBitrate,
    rangeStartTicks,
    rangeEndTicks,
    onProgress,
    isCancelled,
  } = opts;

  let preRenderedAudioPath: string | undefined;
  try {
    onProgress({
      jobId,
      stage: 'Rendering WebAudio mixdown (48kHz)...',
      percent: 2,
      currentFrame: 0,
      totalFrames: 1,
      etaSeconds: null,
    });
    const wavBytes = await renderOfflineAudioMixdown(
      project,
      projectFilePath,
      codec,
      rangeStartTicks,
      rangeEndTicks
    );
    if (isCancelled()) {
      return { ok: false, cancelled: true, error: 'Export cancelled by user.' };
    }
    if (wavBytes) {
      preRenderedAudioPath = await bridge.exportMedia.writeTempAudioWav(jobId, wavBytes);
    }
  } catch {
    // Fall back to FFmpeg audio mix if OfflineAudioContext fails
  }

  if (isCancelled()) {
    return { ok: false, cancelled: true, error: 'Export cancelled by user.' };
  }

  const req: ExportRequest = {
    jobId,
    project,
    outputPath,
    width,
    height,
    fps,
    codec,
    crf,
    audioBitrateKbps: audioBitrate,
    preRenderedAudioPath,
    rangeStartTicks,
    rangeEndTicks,
  };

  const useCompositorPipe =
    codec !== 'wav' && projectNeedsCompositorPipe(project, width, height);
  return useCompositorPipe
    ? await runCompositorFramePipeExport(req, onProgress, isCancelled)
    : await bridge.exportMedia.startExport(req);
}
