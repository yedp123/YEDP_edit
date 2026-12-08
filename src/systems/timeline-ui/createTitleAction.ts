import { useEditorStore } from '../../shared';
import { transportClock } from '../playback-engine';

export function createTitleClipAtPlayhead(): void {
  const store = useEditorStore.getState();
  const playheadTicks = transportClock.getPlayheadTicks();
  const clipId = `title-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  store.dispatch({
    type: 'createTitleClip',
    clipId,
    startTicks: playheadTicks,
    targetTrackId: store.targetVideoTrackId ?? undefined,
  });
  store.selectClips([clipId]);
  store.setActiveTab('composition');
}
