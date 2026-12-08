import {
  ClipAudioParams,
  ClipTransition,
  MediaAsset,
  ProjectState,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  TimelineTrack,
  TransitionKind,
} from '../../contracts';
import {
  ClipDspChain,
  getLiveAudioContext,
  getLiveMasterBus,
  resolveEffectiveAudioPath,
} from '../audio-engine';
import { findAssetById } from '../core';

export const MAX_RAM_AUDIO_ASSET_TICKS = 20 * 60 * TICKS_PER_SECOND;
export const MAX_RAM_AUDIO_CACHE_BYTES = 512 * 1024 * 1024;
export const SCRUB_GRAIN_SEC = 0.055;
export const SCRUB_THROTTLE_MS = 36;

export function playWebAudioScrubGrain(
  buffer: AudioBuffer,
  offsetSec: number,
  audioParams: ClipAudioParams
): void {
  const audioCtx = getLiveAudioContext();
  const bus = getLiveMasterBus();
  if (!audioCtx || !bus || offsetSec < 0 || offsetSec >= buffer.duration) return;
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  bus.setLimiterEnabled(!audioParams.bypassFx && audioParams.limiterEnabled);

  const now = audioCtx.currentTime;
  const dur = Math.min(SCRUB_GRAIN_SEC, buffer.duration - offsetSec);
  if (dur <= 0.008) return;

  const src = audioCtx.createBufferSource();
  src.buffer = buffer;

  const env = audioCtx.createGain();
  env.gain.setValueAtTime(0, now);
  env.gain.linearRampToValueAtTime(1, now + 0.006);
  env.gain.setValueAtTime(1, Math.max(now + 0.006, now + dur - 0.012));
  env.gain.linearRampToValueAtTime(0, now + dur);

  const dsp = new ClipDspChain(audioCtx, bus, audioParams, true);
  src.connect(env);
  env.connect(dsp.input);
  src.start(now, offsetSec, dur);
  src.onended = () => {
    src.disconnect();
    env.disconnect();
    dsp.dispose();
  };
}

const AUDIO_AFFECTING_TRANSITIONS = new Set<TransitionKind>([
  'audio-crossfade',
  'cross-dissolve',
  'dip-to-black',
  'dip-to-white',
  'flash-white',
]);

export function shouldTransitionFadeAudio(
  trackKind: 'video' | 'audio',
  tr: ClipTransition
): boolean {
  if (trackKind === 'audio') return true;
  return AUDIO_AFFECTING_TRANSITIONS.has(tr.kind);
}

export function computeClipAudioFadeGain(
  clip: TimelineClip,
  track: TimelineTrack,
  playheadTicks: Ticks
): number {
  let fadeGain = 1;
  const localTicks = playheadTicks - clip.timelineStartTicks;
  const remTicks = clip.timelineStartTicks + clip.durationTicks - playheadTicks;
  if (clip.fadeInTicks && clip.fadeInTicks > 0 && localTicks < clip.fadeInTicks) {
    const p = Math.max(0, Math.min(1, localTicks / clip.fadeInTicks));
    fadeGain = Math.min(fadeGain, Math.sin(p * Math.PI * 0.5));
  }
  if (clip.fadeOutTicks && clip.fadeOutTicks > 0 && remTicks < clip.fadeOutTicks) {
    const p = Math.max(0, Math.min(1, remTicks / clip.fadeOutTicks));
    fadeGain = Math.min(fadeGain, Math.sin(p * Math.PI * 0.5));
  }
  for (const tr of track.transitions) {
    if (!shouldTransitionFadeAudio(track.kind, tr)) continue;
    const dur = Math.max(1, tr.durationTicks);
    if (tr.toClipId === clip.id && localTicks >= 0 && localTicks < dur) {
      const p = Math.max(0, Math.min(1, localTicks / dur));
      fadeGain = Math.min(fadeGain, Math.sin(p * Math.PI * 0.5));
    }
    if (tr.fromClipId === clip.id && remTicks >= 0 && remTicks < dur) {
      const p = Math.max(0, Math.min(1, remTicks / dur));
      fadeGain = Math.min(fadeGain, Math.sin(p * Math.PI * 0.5));
    }
  }
  return fadeGain;
}

export function collectTimelineReferencedAudioTargets(
  project: ProjectState
): readonly { asset: MediaAsset; effectivePath: string }[] {
  const seen = new Set<string>();
  const out: { asset: MediaAsset; effectivePath: string }[] = [];
  for (const track of project.tracks) {
    if (track.muted) continue;
    if (track.kind === 'video' && !track.visible) continue;
    for (const clip of track.clips) {
      if (clip.params.audio.muted || clip.params.freezeFrame) continue;
      const asset = findAssetById(project, clip.assetId);
      if (!asset || !asset.hasAudio || asset.isOffline || asset.filePath.startsWith('mock://')) {
        continue;
      }
      if (asset.durationTicks > MAX_RAM_AUDIO_ASSET_TICKS) continue;
      const effPath = resolveEffectiveAudioPath(asset, clip.params.audio);
      if (!seen.has(effPath)) {
        seen.add(effPath);
        out.push({ asset, effectivePath: effPath });
      }
    }
  }
  return out;
}

export function estimateAudioBufferBytes(buf: AudioBuffer): number {
  return buf.length * Math.max(1, buf.numberOfChannels) * 4;
}
