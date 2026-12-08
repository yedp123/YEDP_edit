import { useEditorStore } from '../../shared';
import { transportClock } from '../playback-engine';

export function createAdjustmentClipAtPlayhead(): void {
  const store = useEditorStore.getState();
  const playheadTicks = transportClock.getPlayheadTicks();
  const clipId = `adj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  store.dispatch({
    type: 'createAdjustmentClip',
    clipId,
    startTicks: playheadTicks,
  });
  store.selectClips([clipId]);
  store.setActiveTab('color');
}
