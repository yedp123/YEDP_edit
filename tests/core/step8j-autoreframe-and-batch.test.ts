import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import {
  BatchQueueItem,
  deriveBatchOutputPath,
  runBatchExportQueue,
} from '../../src/systems/export-engine';
import {
  buildDeadZoneReframeKeyframes,
  computeSubjectCentroid,
  computeTitleReframeFontSize,
} from '../../src/systems/shot-matcher';

describe('Step 8J: Smart Auto-Reframe & Batch Export Queue', () => {
  it('clamps dead-zone smoothed pan keyframes inside fill bounds so black edges never appear', () => {
    const tpf = framesToTicks(1, FPS_24);
    // 1920x1080 media reframed to 1080x1920 (fillScale = 1920/1080 = 1.7778, renderedW = 3413.33, maxPanX = 1166.67)
    const seqW = 1080;
    const seqH = 1920;
    const mediaW = 1920;
    const mediaH = 1080;
    const fillScale = Math.max(seqW / mediaW, seqH / mediaH);
    const maxPanX = (mediaW * fillScale - seqW) / 2;

    const { posXKeyframes, posYKeyframes } = buildDeadZoneReframeKeyframes({
      samples: [
        { sourceOffsetTicks: 0, cx: 0.0, cy: 0.5 }, // extreme left subject
        { sourceOffsetTicks: tpf * 24, cx: 0.02, cy: 0.5 }, // inside dead-zone -> smoothed/ignored
        { sourceOffsetTicks: tpf * 48, cx: 1.0, cy: 0.5 }, // extreme right subject
      ],
      seqW,
      seqH,
      mediaW,
      mediaH,
    });

    expect(posXKeyframes.length).toBeGreaterThanOrEqual(2);
    for (const kf of posXKeyframes) {
      expect(Math.abs(kf.value)).toBeLessThanOrEqual(maxPanX + 0.15);
    }
    expect(posYKeyframes.length).toBe(0); // mediaH * fillScale === seqH -> zero vertical pan needed

    // Matte centroid prioritizes foreground matte
    const matte = {
      width: 10,
      height: 10,
      data: new Uint8ClampedArray(10 * 10 * 4),
    };
    // Put white matte pixel at (x=8, y=2)
    const mIdx = (2 * 10 + 8) * 4;
    matte.data[mIdx] = 255;
    matte.data[mIdx + 1] = 255;
    matte.data[mIdx + 2] = 255;
    matte.data[mIdx + 3] = 255;
    const centroid = computeSubjectCentroid(matte, matte);
    expect(centroid.cx).toBeCloseTo(0.85, 2);
    expect(centroid.cy).toBeCloseTo(0.25, 2);
  });

  it('applies autoReframeSequence in 1 Undo step (fill, keyframes, title safe scale) and restores on Ctrl+Z', () => {
    const tpf = framesToTicks(1, FPS_24);
    const asset: MediaAsset = {
      id: 'a1',
      name: 'wide.mp4',
      filePath: 'C:/media/wide.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: tpf * 120,
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: true,
      audioChannels: 2,
      sampleRateHz: 48000,
      codec: 'h264',
      isVfr: false,
      fileSizeBytes: 1000,
      isOffline: false,
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
    };

    const history = new CommandHistory(createEmptyProject({ projectName: 'ReframeTest' }));
    history.execute({ type: 'importAsset', asset });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: tpf * 48,
    });
    history.execute({
      type: 'createTitleClip',
      clipId: 't1',
      startTicks: 0,
      durationTicks: tpf * 48,
      title: { text: 'Hello' },
    });

    const before = history.state;
    const origTitle = before.tracks.flatMap((t) => t.clips).find((c) => c.id === 't1')!.title!;
    const scaledFont = computeTitleReframeFontSize(origTitle, 1920, 1080);
    expect(scaledFont).toBeLessThan(origTitle.fontSize);

    history.execute({
      type: 'autoReframeSequence',
      width: 1080,
      height: 1920,
      clipUpdates: [
        {
          clipId: 'c1',
          posXKeyframes: [{ sourceOffsetTicks: 0, value: 120, easing: 'ease-in-out' }],
        },
        {
          clipId: 't1',
          titleFontSize: scaledFont,
        },
      ],
    });

    const after = history.state;
    expect(after.sequence.width).toBe(1080);
    expect(after.sequence.height).toBe(1920);
    const c1 = after.tracks.find((t) => t.id === 'track-v1')!.clips.find((c) => c.id === 'c1')!;
    expect(c1.params.transform.spatialConform).toBe('fill');
    expect(c1.keyframes?.['transform.positionX']?.[0]?.value).toBe(120);

    history.undo();
    expect(history.state).toEqual(before);
  });

  it('runs batch export queue sequentially and cancels item #2 cleanly while preserving item #1', async () => {
    const proj = createEmptyProject({ projectName: 'BatchTest' });
    const base = 'C:/Exports/MyEdit.mp4';
    expect(deriveBatchOutputPath(base, '1080p-h264')).toBe('C:/Exports/MyEdit_1080p.mp4');
    expect(deriveBatchOutputPath(base, 'wav')).toBe('C:/Exports/MyEdit_Audio.wav');
    expect(deriveBatchOutputPath(base, 'srt')).toBe('C:/Exports/MyEdit_Captions.srt');

    let items: BatchQueueItem[] = [
      {
        id: 'q1',
        presetId: '1080p-h264',
        label: '1080p H.264',
        outputPath: deriveBatchOutputPath(base, '1080p-h264'),
        status: 'queued',
        percent: 0,
        stage: 'Queued',
      },
      {
        id: 'q2',
        presetId: 'wav',
        label: 'WAV',
        outputPath: deriveBatchOutputPath(base, 'wav'),
        status: 'queued',
        percent: 0,
        stage: 'Queued',
      },
      {
        id: 'q3',
        presetId: 'srt',
        label: 'SRT',
        outputPath: deriveBatchOutputPath(base, 'srt'),
        status: 'queued',
        percent: 0,
        stage: 'Queued',
      },
    ];

    const seenJobIds = new Set<string>();
    let cancelAll = false;

    await runBatchExportQueue({
      items,
      project: proj,
      projectFilePath: null,
      onUpdateItem: (id, patch) => {
        items = items.map((it) => (it.id === id ? { ...it, ...patch } : it));
      },
      isAllCancelled: () => cancelAll,
      isItemCancelled: () => false,
      executor: async ({ item, jobId }) => {
        seenJobIds.add(jobId);
        if (item.id === 'q1') {
          return { ok: true, outputPath: item.outputPath };
        }
        // Simulate cancelling during item #2
        cancelAll = true;
        return { ok: false, cancelled: true, error: 'Cancelled' };
      },
    });

    expect(seenJobIds.size).toBe(2); // unique jobIds, item #3 never started
    expect(items[0]!.status).toBe('done');
    expect(items[1]!.status).toBe('cancelled');
    expect(items[2]!.status).toBe('cancelled');
  });
});
