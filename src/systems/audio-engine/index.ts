export { VuMeter } from './VuMeter';
export type { VuTransportSource } from './VuMeter';
export {
  ClipDspChain,
  MasterAudioBus,
  getLiveAudioContext,
  getLiveMasterBus,
  getLiveStereoMeterLevels,
} from './audioGraph';
export {
  CLIP_WARNING_DBFS,
  DE_ESSER_FREQ_HZ,
  MASTER_LIMITER_CEILING_DB,
  MIN_DBFS,
  PRESENCE_PEAK_FREQ_HZ,
  WARMTH_SHELF_FREQ_HZ,
  computeCompressorSettings,
  computeDeEsserSettings,
  computeRoomAirMix,
  dbToLinearGain,
  dbfsToNormalized,
  linearToDbfs,
  resolveEffectiveAudioPath,
  reverseAudioBuffer,
} from './audioDspMath';
export {
  DEFAULT_AUTO_DUCK_OPTIONS,
  buildAutoDuckVolumeKeyframes,
  detectDialogueActivitySpans,
} from './autoDuckMath';
export type { AutoDuckOptions, DialogueActivitySpan } from './autoDuckMath';
export { autoDuckClipUnderDialogue } from './autoDuckService';
export {
  DEFAULT_SILENCE_STRIP_OPTIONS,
  detectSilentRangesFromPeaks,
} from './silenceStripMath';
export type { DetectedSilenceResult, SilenceStripOptions } from './silenceStripMath';
export type {
  CompressorSettings,
  DeEsserSettings,
  RoomAirMix,
  StereoMeterLevels,
} from './audioDspMath';
export {
  STUDIO_ROOM_DURATION_SEC,
  generateStudioRoomImpulseData,
  getStudioRoomImpulseBuffer,
} from './roomImpulse';
export type { StudioRoomImpulseData } from './roomImpulse';
export {
  VOICE_PRESETS,
  applyVoicePreset,
  buildVoicePresetPatch,
  detectActiveVoicePreset,
} from './voicePresets';
export type { VoicePresetDefinition, VoicePresetId } from './voicePresets';
export {
  isClipAudioCleaning,
  requestClipAudioCleanup,
  subscribeAudioCleanup,
} from './audioCleanupService';
