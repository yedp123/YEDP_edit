import { RationalFps, TICKS_PER_SECOND, formatTimecode, framesToTicks } from '../../contracts';
import { ticksToPx } from './timelineGeometry';

export interface RulerTickItem {
  readonly key: string;
  readonly left: number;
  readonly label: string | null;
  readonly isMajor: boolean;
}

export function computeRulerTicks(opts: {
  readonly widthPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly visibleStartPx: number;
  readonly visibleEndPx: number;
}): RulerTickItem[] {
  const { widthPx, pxPerSec, fps, visibleStartPx, visibleEndPx } = opts;
  const startPx = Math.max(0, visibleStartPx - 120);
  const endPx = Math.min(widthPx, visibleEndPx + 120);
  const items: RulerTickItem[] = [];

  if (pxPerSec >= 320) {
    // Frame-level mode: major ticks every 0.5s or 5f, minor ticks every 1f
    const fpsRate = fps.num / fps.den;
    const framePx = pxPerSec / Math.max(1, fpsRate);
    const labelEveryFrames = framePx >= 48 ? 1 : framePx >= 18 ? 5 : Math.max(1, Math.round(fpsRate / 2));
    const startFrame = Math.max(0, Math.floor((startPx / pxPerSec) * fpsRate));
    const endFrame = Math.ceil((endPx / pxPerSec) * fpsRate);

    for (let f = startFrame; f <= endFrame; f++) {
      const tickTime = framesToTicks(f, fps);
      const left = ticksToPx(tickTime, pxPerSec);
      const isMajor = f % labelEveryFrames === 0;
      const isSec = f % Math.max(1, Math.round(fpsRate)) === 0;
      if (!isMajor && framePx < 7) continue;
      items.push({
        key: `f-${f}`,
        left,
        label: isMajor
          ? isSec
            ? formatTimecode(tickTime, fps)
            : `+${f % Math.max(1, Math.round(fpsRate))}f`
          : null,
        isMajor: isSec || isMajor,
      });
    }
    return items;
  }

  const stepSec =
    pxPerSec > 180
      ? 0.5
      : pxPerSec > 90
        ? 1
        : pxPerSec > 45
          ? 2
          : pxPerSec > 18
            ? 5
            : pxPerSec > 8
              ? 15
              : pxPerSec > 3
                ? 30
                : pxPerSec > 1
                  ? 60
                  : pxPerSec > 0.35
                    ? 180
                    : 600;

  const firstIdx = Math.max(0, Math.floor(startPx / pxPerSec / stepSec));
  const lastIdx = Math.ceil(endPx / pxPerSec / stepSec);

  for (let i = firstIdx; i <= lastIdx; i++) {
    const s = i * stepSec;
    const tickTime = Math.round(s * TICKS_PER_SECOND);
    items.push({
      key: `s-${i}`,
      left: s * pxPerSec,
      label:
        stepSec < 1
          ? formatTimecode(tickTime, fps)
          : formatTimecode(tickTime, fps).slice(0, 8),
      isMajor: true,
    });
  }
  return items;
}
