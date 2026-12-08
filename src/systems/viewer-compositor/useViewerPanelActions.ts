import React, { useEffect, useState } from 'react';
import { MediaAsset, ProjectState, Ticks, formatTimecode } from '../../contracts';
import { ViewerMode } from '../../shared';
import { EditorCommand } from '../core';
import { sourceTransportClock, transportClock } from '../playback-engine';
import { ensureProxiesForAssets } from './canvasRenderer';
import { saveCurrentFrameSnapshotPng } from './snapshotCapture';
import { WebGL2Compositor } from './webglCompositor';

export function useViewerPanelActions(opts: {
  readonly project: ProjectState;
  readonly projectFilePath: string | null;
  readonly activeDuration: Ticks;
  readonly viewerMode: ViewerMode;
  readonly previewAssetId: string | null;
  readonly previewAsset: MediaAsset | null;
  readonly proxyEnabled: boolean;
  readonly toggleProxy: () => void;
  readonly eyedropperClipId: string | null;
  readonly setEyedropperClipId: (id: string | null) => void;
  readonly dispatch: (cmd: EditorCommand) => void;
  readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
  readonly glRef: React.MutableRefObject<WebGL2Compositor | null>;
  readonly timecodeRef: React.RefObject<HTMLDivElement | null>;
}): {
  readonly isPlaying: boolean;
  readonly snapState: 'idle' | 'saving' | 'saved';
  readonly handleToggleProxy: () => void;
  readonly handleEyedropperPick: (e: React.PointerEvent<HTMLDivElement>) => void;
  readonly handleSaveSnapshot: () => Promise<void>;
} {
  const {
    project,
    projectFilePath,
    activeDuration,
    viewerMode,
    previewAsset,
    proxyEnabled,
    toggleProxy,
    eyedropperClipId,
    setEyedropperClipId,
    dispatch,
    canvasRef,
    glRef,
    timecodeRef,
  } = opts;

  const [isPlaying, setIsPlaying] = useState(false);
  const [snapState, setSnapState] = useState<'idle' | 'saving' | 'saved'>('idle');

  useEffect(() => {
    transportClock.setSequenceParams(project.sequence.fps, activeDuration);
    transportClock.setInOutPoints(
      project.sequence.inPointTicks ?? null,
      project.sequence.outPointTicks ?? null
    );
  }, [
    project.sequence.fps,
    activeDuration,
    project.sequence.inPointTicks,
    project.sequence.outPointTicks,
  ]);

  useEffect(() => {
    if (viewerMode === 'source' && previewAsset) {
      transportClock.pause();
      sourceTransportClock.setSequenceParams(
        previewAsset.fps ?? project.sequence.fps,
        previewAsset.durationTicks
      );
      sourceTransportClock.seek(0, true);
    } else {
      sourceTransportClock.pause();
    }
  }, [viewerMode, previewAsset, project.sequence.fps]);

  useEffect(() => {
    const activeClock = viewerMode === 'source' && previewAsset ? sourceTransportClock : transportClock;
    const activeFps =
      viewerMode === 'source' && previewAsset
        ? (previewAsset.fps ?? project.sequence.fps)
        : project.sequence.fps;
    return activeClock.subscribe((snap) => {
      if (timecodeRef.current) {
        timecodeRef.current.textContent = formatTimecode(snap.playheadTicks, activeFps);
      }
      setIsPlaying((prev) => (prev === snap.isPlaying ? prev : snap.isPlaying));
    });
  }, [viewerMode, previewAsset, project.sequence.fps, timecodeRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      glRef.current = new WebGL2Compositor(canvas);
    } catch {
      glRef.current = null;
    }
    return () => {
      glRef.current?.dispose();
      glRef.current = null;
    };
  }, [canvasRef, glRef]);

  useEffect(() => {
    if (!eyedropperClipId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setEyedropperClipId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [eyedropperClipId, setEyedropperClipId]);

  const handleToggleProxy = (): void => {
    const nextOn = !proxyEnabled;
    toggleProxy();
    if (nextOn) {
      void ensureProxiesForAssets(project.assets, projectFilePath, dispatch);
    }
  };

  const handleEyedropperPick = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.stopPropagation();
    e.preventDefault();
    if (!eyedropperClipId || !glRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    const rgb = glRef.current.samplePixelRgbAtNormalized(nx, ny);
    if (rgb) {
      dispatch({
        type: 'updateClipParams',
        clipId: eyedropperClipId,
        params: {
          colorKey: { enabled: true, targetR: rgb[0], targetG: rgb[1], targetB: rgb[2] },
        },
      });
    }
    setEyedropperClipId(null);
  };

  const handleSaveSnapshot = async (): Promise<void> => {
    if (snapState === 'saving') return;
    setSnapState('saving');
    try {
      const snap = transportClock.getSnapshot();
      const savedPath = await saveCurrentFrameSnapshotPng({
        project,
        playheadTicks: snap.playheadTicks,
        viewerMode,
        previewAsset,
      });
      if (savedPath) {
        setSnapState('saved');
        setTimeout(() => setSnapState('idle'), 1600);
      } else {
        setSnapState('idle');
      }
    } catch {
      setSnapState('idle');
    }
  };

  return {
    isPlaying,
    snapState,
    handleToggleProxy,
    handleEyedropperPick,
    handleSaveSnapshot,
  };
}
