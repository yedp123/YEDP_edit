import {
  FPS_24,
  RationalFps,
  Ticks,
  assertNonNegativeTicks,
  snapTicksToFrame,
  ticksPerFrame,
  ticksToSeconds,
  secondsToTicks,
} from '../../contracts';
import {
  notifyPlayheadBridge,
  registerPlayheadBridge,
  setActivePlayheadTicks,
} from '../../shared';

export interface TransportSnapshot {
  readonly playheadTicks: Ticks;
  readonly isPlaying: boolean;
  readonly playbackRate: number;
  readonly loopInOut: boolean;
}

export type TransportListener = (snapshot: TransportSnapshot) => void;

const SHUTTLE_RATES = [-4, -2, -1, 0, 1, 2, 4] as const;

/**
 * 60fps transient playback & scrubbing clock living outside React state.
 * Drives Viewer canvas, timecode, Timeline playhead, and VU Meter via direct subscriptions.
 */
export class TransportClock {
  private playheadTicks: Ticks = 0;
  private isPlaying = false;
  private playbackRate = 1;
  private fps: RationalFps = FPS_24;
  private durationTicks: Ticks = 0;
  private loopInOut = false;
  private inPointTicks: Ticks | null = null;
  private outPointTicks: Ticks | null = null;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private readonly listeners = new Set<TransportListener>();

  setSequenceParams(fps: RationalFps, durationTicks: Ticks): void {
    this.fps = fps;
    this.durationTicks = Math.max(0, durationTicks);
  }

  setInOutPoints(inTicks: Ticks | null, outTicks: Ticks | null): void {
    this.inPointTicks = inTicks;
    this.outPointTicks = outTicks;
  }

  setLoopInOut(enabled: boolean): void {
    if (this.loopInOut === enabled) return;
    this.loopInOut = enabled;
    this.notify();
  }

  getLoopInOut(): boolean {
    return this.loopInOut;
  }

  getSnapshot(): TransportSnapshot {
    return {
      playheadTicks: this.playheadTicks,
      isPlaying: this.isPlaying,
      playbackRate: this.playbackRate,
      loopInOut: this.loopInOut,
    };
  }

  getPlayheadTicks(): Ticks {
    return this.playheadTicks;
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  getPlaybackRate(): number {
    return this.playbackRate;
  }

  subscribe(listener: TransportListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  seek(ticks: Ticks, snapToFrame = true): void {
    const clamped = Math.max(0, Math.round(ticks));
    const next = snapToFrame ? snapTicksToFrame(clamped, this.fps) : assertNonNegativeTicks(clamped);
    if (next === this.playheadTicks) return;
    this.playheadTicks = next;
    this.notify();
  }

  seekToStart(): void {
    this.seek(0, true);
  }

  seekToEnd(): void {
    this.seek(this.durationTicks, true);
  }

  stepFrames(deltaFrames: number): void {
    if (this.isPlaying) this.pause();
    const tpf = ticksPerFrame(this.fps);
    const next = Math.max(0, this.playheadTicks + deltaFrames * tpf);
    this.seek(next, true);
  }

  play(rate = 1): void {
    const nextRate = rate === 0 ? 1 : rate;
    this.playbackRate = nextRate;
    if (this.isPlaying) {
      this.notify();
      return;
    }
    this.isPlaying = true;
    this.lastFrameMs = performance.now();
    this.notify();
    this.scheduleLoop();
  }

  pause(): void {
    this.playbackRate = 1;
    if (!this.isPlaying) return;
    this.isPlaying = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.playheadTicks = snapTicksToFrame(this.playheadTicks, this.fps);
    this.notify();
  }

  togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play(1);
    }
  }

  shuttleBackward(): void {
    if (!this.isPlaying) {
      this.play(-1);
      return;
    }
    const idx = SHUTTLE_RATES.indexOf(this.playbackRate as (typeof SHUTTLE_RATES)[number]);
    const prevIdx = idx > 0 ? idx - 1 : 0;
    const rate = SHUTTLE_RATES[prevIdx] ?? -1;
    if (rate === 0) this.pause();
    else this.play(rate);
  }

  shuttleForward(): void {
    if (!this.isPlaying) {
      this.play(1);
      return;
    }
    const idx = SHUTTLE_RATES.indexOf(this.playbackRate as (typeof SHUTTLE_RATES)[number]);
    const nextIdx = idx >= 0 && idx < SHUTTLE_RATES.length - 1 ? idx + 1 : SHUTTLE_RATES.length - 1;
    const rate = SHUTTLE_RATES[nextIdx] ?? 1;
    if (rate === 0) this.pause();
    else this.play(rate);
  }

  private scheduleLoop(): void {
    const tick = (nowMs: number): void => {
      if (!this.isPlaying) return;
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      const deltaTicks = secondsToTicks(dtSec * Math.abs(this.playbackRate));
      let next =
        this.playbackRate >= 0
          ? this.playheadTicks + deltaTicks
          : Math.max(0, this.playheadTicks - deltaTicks);

      if (this.playbackRate < 0 && next <= 0) {
        this.playheadTicks = 0;
        this.pause();
        return;
      }
      if (
        this.loopInOut &&
        this.inPointTicks !== null &&
        this.outPointTicks !== null &&
        this.outPointTicks > this.inPointTicks &&
        this.playbackRate > 0 &&
        next >= this.outPointTicks
      ) {
        next = this.inPointTicks;
      } else if (this.durationTicks > 0 && next >= this.durationTicks && this.playbackRate > 0) {
        next = 0;
      }
      this.playheadTicks = next;
      this.notify();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  getPlayheadSeconds(): number {
    return ticksToSeconds(this.playheadTicks);
  }
}

export const transportClock = new TransportClock();
export const sourceTransportClock = new TransportClock();
registerPlayheadBridge((ticks) => transportClock.seek(ticks));
transportClock.subscribe((snap) => {
  setActivePlayheadTicks(snap.playheadTicks);
  notifyPlayheadBridge(snap.playheadTicks);
});
