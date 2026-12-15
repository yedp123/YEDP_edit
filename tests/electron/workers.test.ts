import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';

const fakeUserData = path.join(os.tmpdir(), `yedp-test-userdata-${ process.pid }`);

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => fakeUserData,
  },
}));

import { TICKS_PER_SECOND } from '../../src/contracts';
import { getCacheInfo, purgeCache, updateCacheSettings } from '../../electron/main/cacheManager';
import { ProcessWatchdog } from '../../electron/main/processWatchdog';
import { hashFileKey, pathToMediaUrl } from '../../electron/workers/binaryLookup';
import { detectIsVfr, parseFfprobeJson, parseRationalFps } from '../../electron/workers/probeWorker';
import { downsamplePcmPeaks } from '../../electron/workers/waveformWorker';

describe('ProcessWatchdog', () => {
  it('tracks multiple concurrent jobs by jobId and kills targeted or all jobs', () => {
    const watchdog = new ProcessWatchdog();
    const makeFakeProc = (): ChildProcess & { killedSignal?: string } => {
      const ee = new EventEmitter() as ChildProcess & { killedSignal?: string };
      ee.kill = ((sig?: NodeJS.Signals | number) => {
        ee.killedSignal = String(sig ?? 'SIGTERM');
        return true;
      }) as ChildProcess['kill'];
      return ee;
    };

    const p1 = makeFakeProc();
    const p2 = makeFakeProc();
    watchdog.register('job-a', p1);
    watchdog.register('job-b', p2);

    expect(watchdog.getActiveJobCount()).toBe(2);
    expect(watchdog.killJob('job-a')).toBe(true);
    expect(p1.killedSignal).toBe('SIGKILL');
    expect(watchdog.isCancelled('job-a')).toBe(true);
    expect(watchdog.hasJob('job-a')).toBe(false);
    expect(watchdog.hasJob('job-b')).toBe(true);

    watchdog.killAll();
    expect(p2.killedSignal).toBe('SIGKILL');
    expect(watchdog.getActiveJobCount()).toBe(0);
  });
});

describe('probeWorker parsing & VFR detection', () => {
  it('parses rational FPS and detects VFR accurately', () => {
    const ntsc = parseRationalFps('24000/1001');
    expect(ntsc).toEqual({ num: 24000, den: 1001 });

    expect(detectIsVfr({ num: 30, den: 1 }, { num: 30000, den: 1001 })).toBe(false);
    expect(detectIsVfr({ num: 30, den: 1 }, { num: 27430, den: 1000 })).toBe(true);
  });

  it('extracts video, audio, VFR, and exact Ticks from ffprobe JSON', () => {
    const res = parseFfprobeJson('C:\\Clips\\Take 01.mp4', 123456, {
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '24/1',
          avg_frame_rate: '24/1',
          duration: '4.5',
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          channels: 2,
          sample_rate: '48000',
        },
      ],
    });

    expect(res.kind).toBe('video');
    expect(res.durationTicks).toBe(4.5 * TICKS_PER_SECOND);
    expect(res.fps).toEqual({ num: 24, den: 1 });
    expect(res.isVfr).toBe(false);
    expect(res.hasAudio).toBe(true);
    expect(res.audioChannels).toBe(2);
    expect(res.sampleRateHz).toBe(48000);
    expect(res.mediaUrl).toBe('media://local/C%3A%2FClips%2FTake%2001.mp4');
  });

  it('handles image files with default duration and null fps', () => {
    const res = parseFfprobeJson('C:\\Stills\\frame.png', 5000, {
      streams: [{ codec_type: 'video', codec_name: 'png', width: 3840, height: 2160 }],
    });
    expect(res.kind).toBe('image');
    expect(res.fps).toBeNull();
    expect(res.durationTicks).toBe(5 * TICKS_PER_SECOND);
  });
});

describe('waveformWorker & binaryLookup helpers', () => {
  it('downsamples 16-bit PCM buffers into normalized [0..1] peaks', () => {
    const buf = Buffer.alloc(320); // 160 samples -> 4 buckets of 40 samples (200 peaks/sec)
    buf.writeInt16LE(16384, 0); // ~0.5
    buf.writeInt16LE(-32768, 160); // 1.0
    const peaks = downsamplePcmPeaks([buf]);
    expect(peaks).toEqual([0.5, 0, 1, 0]);
  });

  it('produces deterministic media URLs and cache keys', () => {
    expect(pathToMediaUrl('D:\\Media\\Clip #1.mp4')).toBe('media://local/D%3A%2FMedia%2FClip%20%231.mp4');
    const k1 = hashFileKey('C:\\a.mp4', 100, 1000.9);
    const k2 = hashFileKey('c:\\a.mp4', 100, 1000.1);
    expect(k1).toBe(k2);
    expect(k1.length).toBe(16);
  });

  it('tracks cache folder usage inside .yedp-cache, protects non-cache user files, enforces limit, and purges cleanly', async () => {
    const customDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-cache-test-'));
    try {
      // Simulate user's own source folder D:\MyFilm\audio\recording.wav — MUST NEVER BE TOUCHED!
      await fs.promises.mkdir(path.join(customDir, 'audio'), { recursive: true });
      const userRecording = path.join(customDir, 'audio', 'recording.wav');
      await fs.promises.writeFile(userRecording, Buffer.alloc(5000));

      const cacheRoot = path.join(customDir, '.yedp-cache');
      await fs.promises.mkdir(path.join(cacheRoot, 'proxies'), { recursive: true });
      const oldFile = path.join(cacheRoot, 'proxies', 'proxy_0000111122223333.mp4');
      const newFile = path.join(cacheRoot, 'proxies', 'proxy_4444555566667777.mp4');
      await fs.promises.writeFile(oldFile, Buffer.alloc(1500));
      await fs.promises.utimes(oldFile, new Date(1000), new Date(1000));
      await fs.promises.writeFile(newFile, Buffer.alloc(1500));

      const afterLimit = await updateCacheSettings(
        { customCacheDir: customDir, maxSizeBytes: 2000 },
        null
      );
      expect(afterLimit.fileCount).toBe(1);
      expect(afterLimit.usedBytes).toBe(1500);
      expect(fs.existsSync(oldFile)).toBe(false);
      expect(fs.existsSync(newFile)).toBe(true);
      expect(fs.existsSync(userRecording)).toBe(true);

      const purged = await purgeCache(null);
      expect(purged.freedBytes).toBe(1500);
      expect(fs.existsSync(userRecording)).toBe(true);
      const finalInfo = await getCacheInfo(null);
      expect(finalInfo.fileCount).toBe(0);
    } finally {
      await fs.promises.rm(customDir, { recursive: true, force: true });
      await fs.promises.rm(fakeUserData, { recursive: true, force: true });
    }
  });
});
