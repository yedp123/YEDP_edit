import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  TimelineTrack,
  createDefaultClipParams,
  ticksPerFrame,
} from '../../src/contracts';
import {
  TransportClock,
  areClipsContiguousSplit,
  dbToLinearGain,
  findActiveAndNextClip,
  isTrackAudible,
  resolveAssetMediaUrl,
  seekSlotCoalesced,
} from '../../src/systems/playback-engine';

describe('TransportClock', () => {
  it('supports frame-exact stepping, Home/End, and J/K/L shuttle rates', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});

    const clock = new TransportClock();
    const tpf = ticksPerFrame(FPS_24);
    clock.setSequenceParams(FPS_24, 10 * tpf);

    clock.stepFrames(3);
    expect(clock.getPlayheadTicks()).toBe(3 * tpf);

    clock.seekToEnd();
    expect(clock.getPlayheadTicks()).toBe(10 * tpf);

    clock.seekToStart();
    expect(clock.getPlayheadTicks()).toBe(0);

    clock.shuttleForward();
    expect(clock.getIsPlaying()).toBe(true);
    expect(clock.getPlaybackRate()).toBe(1);

    clock.shuttleForward();
    expect(clock.getPlaybackRate()).toBe(2);

    clock.shuttleBackward();
    expect(clock.getPlaybackRate()).toBe(1);

    clock.pause();
    expect(clock.getIsPlaying()).toBe(false);
    expect(clock.getPlaybackRate()).toBe(1);

    vi.unstubAllGlobals();
  });
});

describe('DecoderPool helpers & coalesced seeking', () => {
  it('coalesces rapid scrub seeks behind isSeeking guard until seeked fires', () => {
    const ee = new EventEmitter();
    let currentTime = 0;
    const fakeVideo = {
      readyState: 4,
      get currentTime() {
        return currentTime;
      },
      set currentTime(val: number) {
        currentTime = val;
      },
      addEventListener: ee.on.bind(ee),
      removeEventListener: ee.off.bind(ee),
    } as unknown as HTMLVideoElement;

    const slot = {
      id: 0,
      video: fakeVideo,
      frameCache: null as HTMLCanvasElement | null,
      hasCachedFrame: false,
      srcUrl: 'media://local/clip.mp4',
      clipKey: 'c1',
      trackId: 'v1',
      isSeeking: false,
      pendingSeekSec: null as number | null,
      lastTargetSec: null as number | null,
      lastSeekDoneMs: 0,
      lastUsedMs: 0,
    };

    seekSlotCoalesced(slot, 1.0);
    expect(slot.isSeeking).toBe(true);
    expect(currentTime).toBe(1.0);

    // Rapid scrub updates while seek is in flight should coalesce to the latest target
    seekSlotCoalesced(slot, 2.0);
    seekSlotCoalesced(slot, 3.5);
    seekSlotCoalesced(slot, 4.25);
    expect(currentTime).toBe(1.0);
    expect(slot.pendingSeekSec).toBe(4.25);

    // Emulate browser 'seeked' completing
    slot.isSeeking = false;
    const next = slot.pendingSeekSec!;
    slot.pendingSeekSec = null;
    seekSlotCoalesced(slot, next);
    expect(currentTime).toBe(4.25);
  });

  it('snapshots decoded video frame onto frameCache before seeking so upper reversed layers never drop out', () => {
    const drawImage = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
    } as unknown as HTMLCanvasElement;

    const fakeVideo = {
      readyState: 4,
      videoWidth: 1280,
      videoHeight: 720,
      currentTime: 2.0,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLVideoElement;

    const slot = {
      id: 1,
      video: fakeVideo,
      frameCache: fakeCanvas,
      hasCachedFrame: false,
      srcUrl: 'media://local/rev.mp4',
      clipKey: 'prog:rev1',
      trackId: 'track-v2',
      isSeeking: false,
      pendingSeekSec: null as number | null,
      lastTargetSec: null as number | null,
      lastSeekDoneMs: 0,
      lastUsedMs: 0,
    };

    seekSlotCoalesced(slot, 1.95);
    expect(slot.isSeeking).toBe(true);
    expect(slot.hasCachedFrame).toBe(true);
    expect(fakeCanvas.width).toBe(1280);
    expect(fakeCanvas.height).toBe(720);
    expect(drawImage).toHaveBeenCalledTimes(1);
  });

  it('switches between original mediaUrl and proxyPath when Proxy mode toggles', () => {
    const asset: MediaAsset = {
      id: 'a1',
      name: 'shot.mp4',
      filePath: 'D:\\Media\\shot.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: 5 * TICKS_PER_SECOND,
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: true,
      audioChannels: 2,
      sampleRateHz: 48000,
      codec: 'H264',
      isVfr: false,
      fileSizeBytes: 1000,
      isOffline: false,
      proxyPath: 'D:\\Project\\.yedp-cache\\proxies\\abc.mp4',
      waveformPath: null,
      cleanedAudioPath: null,
    };

    expect(resolveAssetMediaUrl(asset, false)).toBe('media://local/D%3A%2FMedia%2Fshot.mp4?rev=1000_0');
    expect(resolveAssetMediaUrl(asset, true)).toBe(
      'media://local/D%3A%2FProject%2F.yedp-cache%2Fproxies%2Fabc.mp4?rev=1000_0'
    );
    expect(resolveAssetMediaUrl({ ...asset, isOffline: true }, false)).toBeNull();
  });

  it('finds active and upcoming next clip for 1.5s pre-warm', () => {
    const track: TimelineTrack = {
      id: 'v1',
      name: 'Video 1',
      kind: 'video',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      transitions: [],
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 'v1',
          name: 'c1',
          timelineStartTicks: 0,
          durationTicks: 3 * TICKS_PER_SECOND,
          sourceInTicks: 0,
          linkedClipId: null,
          params: createDefaultClipParams(),
        },
        {
          id: 'c2',
          assetId: 'a2',
          trackId: 'v1',
          name: 'c2',
          timelineStartTicks: 3 * TICKS_PER_SECOND,
          durationTicks: 2 * TICKS_PER_SECOND,
          sourceInTicks: 0,
          linkedClipId: null,
          params: createDefaultClipParams(),
        },
      ],
    };

    const { active, next } = findActiveAndNextClip(track, 2 * TICKS_PER_SECOND);
    expect(active?.id).toBe('c1');
    expect(next?.id).toBe('c2');
    expect(areClipsContiguousSplit(active!, next!, ticksPerFrame(FPS_24))).toBe(false);

    const splitRight = {
      ...next!,
      assetId: 'a1',
      sourceInTicks: 3 * TICKS_PER_SECOND,
    };
    expect(areClipsContiguousSplit(active!, splitRight, ticksPerFrame(FPS_24))).toBe(true);
  });
});

describe('AudioPlaybackSync helpers', () => {
  it('respects track mute and solo flags and converts dB to linear gain', () => {
    const baseTrack: TimelineTrack = {
      id: 'a1',
      name: 'Audio 1',
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    };

    expect(isTrackAudible(baseTrack, false)).toBe(true);
    expect(isTrackAudible(baseTrack, true)).toBe(false);
    expect(isTrackAudible({ ...baseTrack, solo: true }, true)).toBe(true);
    expect(isTrackAudible({ ...baseTrack, solo: true, muted: true }, true)).toBe(false);

    expect(dbToLinearGain(0)).toBe(1);
    expect(dbToLinearGain(-60)).toBe(0);
    expect(dbToLinearGain(-6)).toBeCloseTo(0.501, 2);
  });
});
