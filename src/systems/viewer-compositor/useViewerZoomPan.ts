import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

export interface ViewerPan {
  readonly x: number;
  readonly y: number;
}

export interface ViewerFrameSize {
  readonly width: number;
  readonly height: number;
}

export function computeUniformViewerFrameSize(
  containerW: number,
  containerH: number,
  seqW: number,
  seqH: number
): ViewerFrameSize {
  const safeSeqW = Math.max(1, seqW);
  const safeSeqH = Math.max(1, seqH);
  const availW = Math.max(64, Math.min(containerW * 0.84, containerW - 36, 960));
  const availH = Math.max(36, Math.min(containerH * 0.84, containerH - 64));
  const scale = Math.min(availW / safeSeqW, availH / safeSeqH);
  return {
    width: Math.max(16, Math.round(safeSeqW * scale)),
    height: Math.max(16, Math.round(safeSeqH * scale)),
  };
}

export function useViewerZoomPan(
  aspectW = 1920,
  aspectH = 1080
): {
  readonly viewerRef: React.RefObject<HTMLDivElement | null>;
  readonly frameSize: ViewerFrameSize;
  readonly viewZoom: number;
  readonly viewPan: ViewerPan;
  readonly handPan: boolean;
  readonly setHandPan: React.Dispatch<React.SetStateAction<boolean>>;
  readonly setZoomLevel: (zoom: number) => void;
  readonly resetView: () => void;
  readonly handleWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
  readonly handlePanPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
} {
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({
    w: 880,
    h: 480,
  });
  const [viewZoom, setViewZoom] = useState(1);
  const [viewPan, setViewPan] = useState<ViewerPan>({ x: 0, y: 0 });
  const [handPan, setHandPan] = useState(false);

  useLayoutEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const syncSize = (): void => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setContainerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    syncSize();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => syncSize()) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  const frameSize = useMemo(
    () => computeUniformViewerFrameSize(containerSize.w, containerSize.h, aspectW, aspectH),
    [aspectH, aspectW, containerSize.h, containerSize.w]
  );

  const resetView = useCallback((): void => {
    setViewZoom(1);
    setViewPan({ x: 0, y: 0 });
  }, []);

  const setZoomLevel = useCallback((zoom: number): void => {
    const clamped = Math.max(0.25, Math.min(8, zoom));
    setViewZoom(clamped);
    if (clamped === 1) {
      setViewPan({ x: 0, y: 0 });
    }
  }, []);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>): void => {
      e.preventDefault();
      const el = viewerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - (rect.left + rect.width / 2);
      const cy = e.clientY - (rect.top + rect.height / 2);
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.max(0.25, Math.min(8, Number((viewZoom * factor).toFixed(3))));
      if (nextZoom === viewZoom) return;
      const ratio = nextZoom / viewZoom;
      setViewZoom(nextZoom);
      setViewPan((prev) => ({
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      }));
    },
    [viewZoom]
  );

  const handlePanPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      const isMiddle = e.button === 1;
      const isHand = e.button === 0 && handPan;
      if (!isMiddle && !isHand) return;

      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origPan = viewPan;

      const onMove = (mv: PointerEvent): void => {
        setViewPan({
          x: origPan.x + (mv.clientX - startX),
          y: origPan.y + (mv.clientY - startY),
        });
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [handPan, viewPan]
  );

  return {
    viewerRef,
    frameSize,
    viewZoom,
    viewPan,
    handPan,
    setHandPan,
    setZoomLevel,
    resetView,
    handleWheel,
    handlePanPointerDown,
  };
}
