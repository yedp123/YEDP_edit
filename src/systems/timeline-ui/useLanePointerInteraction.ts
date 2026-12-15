import { useState } from 'react';
import { ProjectState } from '../../contracts';
import { transportClock } from '../playback-engine';
import { MarqueeRect, computeMarqueeIntersectingClipIds } from './MarqueeOverlay';
import { createEdgeAutoScroller } from './timelineAutoScroll';
import { TrackGapRange, findGapAtTrackTicks, pxToTicks } from './timelineGeometry';
import { expandMarqueeWithLinked } from './timelineLinkHelpers';

export function useLanePointerInteraction(opts: {
  project: ProjectState;
  pxPerSec: number;
  linkEnabled: boolean;
  tracksScrollRef: React.RefObject<HTMLDivElement | null>;
  tracksCanvasRef: React.RefObject<HTMLDivElement | null>;
  selectClips: (ids: readonly string[]) => void;
  setSelectedMarkerId: (id: string | null) => void;
  setSelectedTransitionId: (id: string | null) => void;
  setSelectedGap: (gap: TrackGapRange | null) => void;
}): {
  readonly marqueeRect: MarqueeRect | null;
  readonly handleCanvasPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
} {
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const targetEl = e.target as HTMLElement;
    if (e.button !== 0 || targetEl.dataset.laneBg !== 'true') return;
    const canvas = opts.tracksCanvasRef.current;
    const scrollEl = opts.tracksScrollRef.current;
    if (!canvas || !scrollEl) return;

    e.preventDefault();
    const startRect = canvas.getBoundingClientRect();
    const startX = Math.max(0, e.clientX - startRect.left);
    const startY = Math.max(0, e.clientY - startRect.top);
    const trackId = targetEl.dataset.trackId;
    const fps = opts.project.sequence.fps;

    if (e.shiftKey) {
      let lastClientX = e.clientX;
      let lastClientY = e.clientY;
      let latestRect: MarqueeRect = { left: startX, top: startY, width: 0, height: 0 };

      const updateMarquee = (): void => {
        const curRect = canvas.getBoundingClientRect();
        const curX = Math.max(0, lastClientX - curRect.left);
        const curY = Math.max(0, lastClientY - curRect.top);
        latestRect = {
          left: Math.min(startX, curX),
          top: Math.min(startY, curY),
          width: Math.abs(curX - startX),
          height: Math.abs(curY - startY),
        };
        setMarqueeRect(latestRect);
      };

      const scroller = createEdgeAutoScroller(scrollEl, updateMarquee);
      const onMove = (mv: PointerEvent): void => {
        lastClientX = mv.clientX;
        lastClientY = mv.clientY;
        scroller.updatePointer(mv.clientX, mv.clientY);
        updateMarquee();
      };
      const onUp = (): void => {
        scroller.stop();
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setMarqueeRect(null);
        if (latestRect.width >= 4 || latestRect.height >= 4) {
          const rawHits = computeMarqueeIntersectingClipIds(
            opts.project.tracks,
            latestRect,
            opts.pxPerSec
          );
          const hits = expandMarqueeWithLinked(opts.project.tracks, rawHits, opts.linkEnabled);
          opts.selectClips(hits);
          opts.setSelectedGap(null);
          opts.setSelectedMarkerId(null);
          opts.setSelectedTransitionId(null);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      return;
    }

    // Unmodified click/drag on empty lane background: scrub playhead + detect gap click
    const wasPlaying = transportClock.getIsPlaying();
    if (wasPlaying) transportClock.pause();

    let lastClientX = e.clientX;
    let didDrag = false;
    const seekAtClientX = (clientX: number): void => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, clientX - rect.left);
      transportClock.seek(pxToTicks(x, opts.pxPerSec, fps));
    };
    seekAtClientX(e.clientX);

    const scroller = createEdgeAutoScroller(scrollEl, () => seekAtClientX(lastClientX));
    const onMove = (mv: PointerEvent): void => {
      if (Math.abs(mv.clientX - e.clientX) >= 3) didDrag = true;
      lastClientX = mv.clientX;
      scroller.updatePointer(mv.clientX, mv.clientY);
      seekAtClientX(mv.clientX);
    };
    const onUp = (): void => {
      scroller.stop();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (wasPlaying) transportClock.play();

      if (!didDrag) {
        opts.selectClips([]);
        opts.setSelectedMarkerId(null);
        opts.setSelectedTransitionId(null);
        const clickedTrack = trackId
          ? opts.project.tracks.find((t) => t.id === trackId)
          : undefined;
        const clickedTicks = pxToTicks(startX, opts.pxPerSec, fps);
        const gap = clickedTrack ? findGapAtTrackTicks(clickedTrack, clickedTicks) : null;
        opts.setSelectedGap(gap);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return { marqueeRect, handleCanvasPointerDown };
}
