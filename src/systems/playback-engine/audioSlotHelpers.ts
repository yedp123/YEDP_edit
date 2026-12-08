export interface AudioSlot {
  readonly id: number;
  readonly audio: HTMLAudioElement;
  srcUrl: string;
  clipKey: string;
  trackId: string;
  isSeeking: boolean;
  pendingSeekSec: number | null;
  lastTargetSec: number | null;
  lastSeekDoneMs: number;
  lastUsedMs: number;
}

export function seekAudio(slot: AudioSlot, targetSec: number): void {
  const safe = Math.max(0, targetSec);
  if (slot.isSeeking || slot.audio.readyState < 1) {
    slot.pendingSeekSec = safe;
    return;
  }
  slot.isSeeking = true;
  slot.audio.currentTime = safe;
}

export function createAudioSlot(id: number): AudioSlot {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.crossOrigin = 'anonymous';
  const slot: AudioSlot = {
    id,
    audio,
    srcUrl: '',
    clipKey: '',
    trackId: '',
    isSeeking: false,
    pendingSeekSec: null,
    lastTargetSec: null,
    lastSeekDoneMs: 0,
    lastUsedMs: 0,
  };

  audio.addEventListener('loadedmetadata', () => {
    if (slot.pendingSeekSec !== null) {
      const next = slot.pendingSeekSec;
      slot.pendingSeekSec = null;
      seekAudio(slot, next);
    }
  });

  audio.addEventListener('seeked', () => {
    slot.isSeeking = false;
    slot.lastSeekDoneMs = performance.now();
    if (slot.pendingSeekSec !== null) {
      const next = slot.pendingSeekSec;
      slot.pendingSeekSec = null;
      seekAudio(slot, next);
    }
  });

  audio.addEventListener('error', () => {
    slot.isSeeking = false;
    slot.pendingSeekSec = null;
  });
  return slot;
}
