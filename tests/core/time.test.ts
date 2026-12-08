import { describe, expect, it } from 'vitest';
import {
  FPS_23_976,
  FPS_24,
  FPS_25,
  FPS_29_97,
  FPS_30,
  FPS_59_94,
  FPS_60,
  RationalFps,
  TICKS_PER_SECOND,
  assertPositiveTicks,
  assertValidTicks,
  formatTimecode,
  framesToTicks,
  secondsToTicks,
  snapTicksToFrame,
  ticksPerFrame,
  ticksToFrames,
  ticksToSeconds,
} from '../../src/contracts';

describe('Exact Integer Time (Flicks = 705,600,000/sec)', () => {
  it('divides cleanly with zero remainder across 24, 25, 30, 60, and NTSC frame rates', () => {
    expect(TICKS_PER_SECOND).toBe(705_600_000);

    const expectedTicksPerFrame: Array<[RationalFps, number]> = [
      [FPS_24, 29_400_000],
      [FPS_25, 28_224_000],
      [FPS_30, 23_520_000],
      [FPS_60, 11_760_000],
      [FPS_23_976, 29_429_400],
      [FPS_29_97, 23_543_520],
      [FPS_59_94, 11_771_760],
    ];

    for (const [fps, expected] of expectedTicksPerFrame) {
      const exactNumerator = TICKS_PER_SECOND * fps.den;
      expect(exactNumerator % fps.num).toBe(0);
      expect(ticksPerFrame(fps)).toBe(expected);
      expect(Number.isSafeInteger(ticksPerFrame(fps))).toBe(true);
    }
  });

  it('round-trips frames <-> ticks exactly across 24, 25, 30, 60, and 24000/1001 fps', () => {
    const rates = [FPS_24, FPS_25, FPS_30, FPS_60, FPS_23_976];
    const sampleFrames = [0, 1, 2, 23, 24, 25, 29, 30, 59, 60, 1440, 86_400, 259_200];

    for (const fps of rates) {
      const tpf = ticksPerFrame(fps);
      for (const frame of sampleFrames) {
        const ticks = framesToTicks(frame, fps);
        expect(Number.isSafeInteger(ticks)).toBe(true);
        expect(ticks).toBe(frame * tpf);
        expect(ticksToFrames(ticks, fps)).toBe(frame);
        expect(snapTicksToFrame(ticks, fps)).toBe(ticks);
      }
    }
  });

  it('snaps arbitrary sub-frame ticks cleanly to sequence frame boundaries', () => {
    const tpf24 = ticksPerFrame(FPS_24); // 29,400,000
    expect(snapTicksToFrame(tpf24 * 10 + 1_000, FPS_24, 'round')).toBe(tpf24 * 10);
    expect(snapTicksToFrame(tpf24 * 10 + 20_000_000, FPS_24, 'round')).toBe(tpf24 * 11);
    expect(snapTicksToFrame(tpf24 * 10 + 28_000_000, FPS_24, 'floor')).toBe(tpf24 * 10);
    expect(snapTicksToFrame(tpf24 * 10 + 1, FPS_24, 'ceil')).toBe(tpf24 * 11);

    const tpfNtsc = ticksPerFrame(FPS_23_976); // 29,429,400
    expect(snapTicksToFrame(tpfNtsc * 5 + 42, FPS_23_976, 'round')).toBe(tpfNtsc * 5);
  });

  it('formats HH:MM:SS:FF timecode accurately across integer and NTSC rates', () => {
    expect(formatTimecode(0, FPS_24)).toBe('00:00:00:00');
    expect(formatTimecode(framesToTicks(23, FPS_24), FPS_24)).toBe('00:00:00:23');
    expect(formatTimecode(framesToTicks(24, FPS_24), FPS_24)).toBe('00:00:01:00');
    expect(formatTimecode(framesToTicks(24 * 60 + 5, FPS_24), FPS_24)).toBe('00:01:00:05');
    expect(formatTimecode(framesToTicks(24 * 3600 + 24 * 12 + 9, FPS_24), FPS_24)).toBe(
      '01:00:12:09'
    );

    expect(formatTimecode(framesToTicks(24, FPS_25), FPS_25)).toBe('00:00:00:24');
    expect(formatTimecode(framesToTicks(25, FPS_25), FPS_25)).toBe('00:00:01:00');

    expect(formatTimecode(framesToTicks(29, FPS_30), FPS_30)).toBe('00:00:00:29');
    expect(formatTimecode(framesToTicks(30, FPS_30), FPS_30)).toBe('00:00:01:00');

    expect(formatTimecode(framesToTicks(59, FPS_60), FPS_60)).toBe('00:00:00:59');
    expect(formatTimecode(framesToTicks(60, FPS_60), FPS_60)).toBe('00:00:01:00');

    // 23.976 (24000/1001) uses 24-frame nominal NDF timecode
    expect(formatTimecode(framesToTicks(23, FPS_23_976), FPS_23_976)).toBe('00:00:00:23');
    expect(formatTimecode(framesToTicks(24, FPS_23_976), FPS_23_976)).toBe('00:00:01:00');
  });

  it('rejects floating-point numbers where exact integer Ticks are required', () => {
    expect(() => assertValidTicks(0.5)).toThrow(RangeError);
    expect(() => assertValidTicks(Number.NaN)).toThrow(RangeError);
    expect(() => assertPositiveTicks(0)).toThrow(RangeError);
    expect(() => framesToTicks(1.25, FPS_24)).toThrow(RangeError);

    const twoSecTicks = secondsToTicks(2.5);
    expect(twoSecTicks).toBe(1_764_000_000);
    expect(ticksToSeconds(twoSecTicks)).toBe(2.5);
  });
});
