export interface EdgeAutoScroller {
  readonly updatePointer: (clientX: number, clientY: number) => void;
  readonly stop: () => void;
}

export function findTracksScrollContainer(el: HTMLElement | null): HTMLElement | null {
  return el?.closest('[data-tracks-scroll="true"]') as HTMLElement | null;
}

export function createEdgeAutoScroller(
  scrollEl: HTMLElement | null,
  onScrolled: (dxScrolled: number, dyScrolled: number) => void
): EdgeAutoScroller {
  let rafId = 0;
  let lastX = 0;
  let lastY = 0;
  let active = false;

  const computeSpeed = (distInsideEdge: number, edgeSize: number): number => {
    const ratio = Math.max(0, Math.min(1, 1 - distInsideEdge / edgeSize));
    return Math.round(2 + ratio * 20);
  };

  const step = (): void => {
    if (!active || !scrollEl) {
      rafId = 0;
      return;
    }
    const rect = scrollEl.getBoundingClientRect();
    const edgeX = 44;
    const edgeY = 26;
    let dx = 0;
    let dy = 0;

    if (lastX < rect.left + edgeX) {
      dx = -computeSpeed(lastX - rect.left, edgeX);
    } else if (lastX > rect.right - edgeX) {
      dx = computeSpeed(rect.right - lastX, edgeX);
    }

    if (lastY < rect.top + edgeY) {
      dy = -computeSpeed(lastY - rect.top, edgeY);
    } else if (lastY > rect.bottom - edgeY) {
      dy = computeSpeed(rect.bottom - lastY, edgeY);
    }

    if (dx !== 0 || dy !== 0) {
      const prevLeft = scrollEl.scrollLeft;
      const prevTop = scrollEl.scrollTop;
      scrollEl.scrollLeft = Math.max(0, prevLeft + dx);
      scrollEl.scrollTop = Math.max(0, prevTop + dy);
      const actualDx = scrollEl.scrollLeft - prevLeft;
      const actualDy = scrollEl.scrollTop - prevTop;
      if (actualDx !== 0 || actualDy !== 0) {
        onScrolled(actualDx, actualDy);
      }
      rafId = window.requestAnimationFrame(step);
    } else {
      rafId = 0;
    }
  };

  return {
    updatePointer: (clientX: number, clientY: number): void => {
      lastX = clientX;
      lastY = clientY;
      active = true;
      if (rafId === 0 && scrollEl) {
        rafId = window.requestAnimationFrame(step);
      }
    },
    stop: (): void => {
      active = false;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}
