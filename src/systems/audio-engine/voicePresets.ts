import { ClipAudioParams } from '../../contracts';

export type VoicePresetId = 'flat' | 'de-harsh-ai' | 'warm-narrator' | 'crisp-dialogue';

export interface VoicePresetDefinition {
  readonly id: VoicePresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly patch: Pick<
    ClipAudioParams,
    | 'highPassEnabled'
    | 'warmth'
    | 'voicePresence'
    | 'deEsser'
    | 'compression'
    | 'limiterEnabled'
    | 'roomAir'
    | 'bypassFx'
  >;
}

export const VOICE_PRESETS: readonly VoicePresetDefinition[] = Object.freeze([
  {
    id: 'flat',
    label: 'Flat / Reset',
    shortLabel: 'Flat',
    description: 'Neutral EQ, zero de-essing, zero compression, and dry room.',
    patch: {
      highPassEnabled: false,
      warmth: 0,
      voicePresence: 0,
      deEsser: 0,
      compression: 0,
      limiterEnabled: true,
      roomAir: 0,
      bypassFx: false,
    },
  },
  {
    id: 'de-harsh-ai',
    label: 'De-Harsh AI Voice',
    shortLabel: 'De-Harsh AI',
    description: 'Tames 6.2 kHz digital AI fizz and adds 165 Hz chest body with zero artificial reverb.',
    patch: {
      highPassEnabled: true,
      warmth: 3.0,
      voicePresence: -1.0,
      deEsser: 65,
      compression: 28,
      limiterEnabled: true,
      roomAir: 0,
      bypassFx: false,
    },
  },
  {
    id: 'warm-narrator',
    label: 'Warm Studio Narrator',
    shortLabel: 'Warm Narrator',
    description: 'Rich broadcast low-mid warmth and smooth compression (dry vocal booth, zero reverb).',
    patch: {
      highPassEnabled: true,
      warmth: 4.5,
      voicePresence: 2.0,
      deEsser: 45,
      compression: 45,
      limiterEnabled: true,
      roomAir: 0,
      bypassFx: false,
    },
  },
  {
    id: 'crisp-dialogue',
    label: 'Crisp Dialogue',
    shortLabel: 'Crisp Dialogue',
    description: 'Trims low-mid mud and boosts 3.2 kHz articulation with controlled sibilance and dry room.',
    patch: {
      highPassEnabled: true,
      warmth: -1.5,
      voicePresence: 3.5,
      deEsser: 50,
      compression: 40,
      limiterEnabled: true,
      roomAir: 0,
      bypassFx: false,
    },
  },
]);

export function buildVoicePresetPatch(presetId: VoicePresetId): Partial<ClipAudioParams> {
  const found = VOICE_PRESETS.find((p) => p.id === presetId) ?? VOICE_PRESETS[0]!;
  return { ...found.patch };
}

/**
 * Applies a 1-click Voice Preset while preserving clip-level `volumeDb`, `pan`, `muted`,
 * and Tier 2 offline cleanup state (`noiseReductionEnabled`, `normalizeVoiceEnabled`, `cleanedCachePath`).
 */
export function applyVoicePreset(
  current: ClipAudioParams,
  presetId: VoicePresetId
): ClipAudioParams {
  return {
    ...current,
    ...buildVoicePresetPatch(presetId),
  };
}

function approxEq(a: number, b: number, eps = 0.05): boolean {
  return Math.abs(a - b) <= eps;
}

export function detectActiveVoicePreset(audio: ClipAudioParams): VoicePresetId | 'custom' {
  for (const preset of VOICE_PRESETS) {
    const p = preset.patch;
    if (
      audio.highPassEnabled === p.highPassEnabled &&
      approxEq(audio.warmth, p.warmth) &&
      approxEq(audio.voicePresence, p.voicePresence) &&
      approxEq(audio.deEsser, p.deEsser) &&
      approxEq(audio.compression, p.compression) &&
      audio.limiterEnabled === p.limiterEnabled &&
      approxEq(audio.roomAir, p.roomAir)
    ) {
      return preset.id;
    }
  }
  return 'custom';
}
