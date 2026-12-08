import { ClipAudioParams } from '../../contracts';
import {
  CLIP_WARNING_DBFS,
  DE_ESSER_FREQ_HZ,
  DE_ESSER_Q,
  MASTER_LIMITER_CEILING_DB,
  MIN_DBFS,
  PRESENCE_PEAK_FREQ_HZ,
  StereoMeterLevels,
  WARMTH_SHELF_FREQ_HZ,
  computeCompressorSettings,
  computeDeEsserSettings,
  computeRoomAirMix,
  dbToLinearGain,
  dbfsToNormalized,
  linearToDbfs,
} from './audioDspMath';
import { getStudioRoomImpulseBuffer } from './roomImpulse';

export { CLIP_WARNING_DBFS, MIN_DBFS, dbfsToNormalized };

/**
 * Master stereo bus: Brickwall Limiter (-1 dB) -> ChannelSplitter -> L/R AnalyserNodes -> Destination.
 * Works identically on live `AudioContext` and `OfflineAudioContext` for 100% Preview == Export parity.
 */
export class MasterAudioBus {
  readonly input: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly limiter: DynamicsCompressorNode;
  private readonly analyserL: AnalyserNode | null = null;
  private readonly analyserR: AnalyserNode | null = null;
  private readonly bufL: Float32Array<ArrayBuffer> | null = null;
  private readonly bufR: Float32Array<ArrayBuffer> | null = null;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.setLimiterEnabled(true);

    this.input.connect(this.limiter);
    this.limiter.connect(ctx.destination);

    if (typeof ctx.createAnalyser === 'function' && typeof ctx.createChannelSplitter === 'function') {
      const splitter = ctx.createChannelSplitter(2);
      this.analyserL = ctx.createAnalyser();
      this.analyserR = ctx.createAnalyser();
      this.analyserL.fftSize = 256;
      this.analyserR.fftSize = 256;
      this.bufL = new Float32Array(new ArrayBuffer(this.analyserL.fftSize * 4));
      this.bufR = new Float32Array(new ArrayBuffer(this.analyserR.fftSize * 4));

      this.limiter.connect(splitter);
      splitter.connect(this.analyserL, 0);
      splitter.connect(this.analyserR, 1);
    }
  }

  setLimiterEnabled(enabled: boolean): void {
    const t = this.ctx.currentTime;
    this.limiter.threshold.setValueAtTime(enabled ? MASTER_LIMITER_CEILING_DB : 0, t);
    this.limiter.knee.setValueAtTime(0, t);
    this.limiter.ratio.setValueAtTime(enabled ? 20 : 1, t);
    this.limiter.attack.setValueAtTime(0.001, t);
    this.limiter.release.setValueAtTime(0.05, t);
  }

  getStereoLevels(): StereoMeterLevels {
    if (!this.analyserL || !this.analyserR || !this.bufL || !this.bufR) {
      return { leftDb: MIN_DBFS, rightDb: MIN_DBFS, leftNorm: 0, rightNorm: 0 };
    }
    this.analyserL.getFloatTimeDomainData(this.bufL);
    this.analyserR.getFloatTimeDomainData(this.bufR);

    let peakL = 0;
    let peakR = 0;
    for (let i = 0; i < this.bufL.length; i++) {
      const al = Math.abs(this.bufL[i] ?? 0);
      const ar = Math.abs(this.bufR[i] ?? 0);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
    }

    const leftDb = linearToDbfs(peakL);
    const rightDb = linearToDbfs(peakR);
    return {
      leftDb,
      rightDb,
      leftNorm: dbfsToNormalized(leftDb),
      rightNorm: dbfsToNormalized(rightDb),
    };
  }
}

/**
 * Per-clip Tier 1 WebAudio Voice DSP chain (100% identical in Live AudioContext & OfflineAudioContext):
 * Volume -> StereoPanner -> 85Hz HighPass -> 165Hz Warmth Shelf -> 3.2kHz Presence
 * -> 6.2kHz De-Esser (Pre-Emphasis + Fast Comp + Surgical Post-Cut) -> Voice Compressor
 * -> Makeup Gain -> Parallel Dry + Studio Room Early-Reflection Convolver -> MasterBus.
 */
export class ClipDspChain {
  readonly input: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly panner: StereoPannerNode;
  private readonly highPass: BiquadFilterNode;
  private readonly warmth: BiquadFilterNode;
  private readonly presence: BiquadFilterNode;
  private readonly deEssPre: BiquadFilterNode;
  private readonly deEssComp: DynamicsCompressorNode;
  private readonly deEssPost: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly makeup: GainNode;
  private readonly dryOut: GainNode;
  private readonly roomSend: GainNode;
  private readonly roomConvolver: ConvolverNode;

  constructor(ctx: BaseAudioContext, bus: MasterAudioBus, params: ClipAudioParams, immediate = false) {
    this.ctx = ctx;
    this.input = ctx.createGain();
    this.panner = ctx.createStereoPanner();

    this.highPass = ctx.createBiquadFilter();
    this.highPass.type = 'highpass';
    this.highPass.Q.value = 0.707;

    this.warmth = ctx.createBiquadFilter();
    this.warmth.type = 'lowshelf';
    this.warmth.frequency.value = WARMTH_SHELF_FREQ_HZ;

    this.presence = ctx.createBiquadFilter();
    this.presence.type = 'peaking';
    this.presence.frequency.value = PRESENCE_PEAK_FREQ_HZ;
    this.presence.Q.value = 1.0;

    this.deEssPre = ctx.createBiquadFilter();
    this.deEssPre.type = 'peaking';
    this.deEssPre.frequency.value = DE_ESSER_FREQ_HZ;
    this.deEssPre.Q.value = DE_ESSER_Q;

    this.deEssComp = ctx.createDynamicsCompressor();

    this.deEssPost = ctx.createBiquadFilter();
    this.deEssPost.type = 'peaking';
    this.deEssPost.frequency.value = DE_ESSER_FREQ_HZ;
    this.deEssPost.Q.value = DE_ESSER_Q;

    this.compressor = ctx.createDynamicsCompressor();
    this.makeup = ctx.createGain();
    this.dryOut = ctx.createGain();
    this.roomSend = ctx.createGain();
    this.roomConvolver = ctx.createConvolver();
    this.roomConvolver.normalize = false;
    this.roomConvolver.buffer = getStudioRoomImpulseBuffer(ctx);

    this.input.connect(this.panner);
    this.panner.connect(this.highPass);
    this.highPass.connect(this.warmth);
    this.warmth.connect(this.presence);
    this.presence.connect(this.deEssPre);
    this.deEssPre.connect(this.deEssComp);
    this.deEssComp.connect(this.deEssPost);
    this.deEssPost.connect(this.compressor);
    this.compressor.connect(this.makeup);

    this.makeup.connect(this.dryOut);
    this.dryOut.connect(bus.input);

    // Put roomSend before ConvolverNode so 0% roomAir propagates silence (0% FFT CPU)
    this.makeup.connect(this.roomSend);
    this.roomSend.connect(this.roomConvolver);
    this.roomConvolver.connect(bus.input);

    this.updateParams(params, 1, immediate);
  }

  updateParams(params: ClipAudioParams, fadeMultiplier = 1, immediate = false): void {
    const t = this.ctx.currentTime;
    const bypass = Boolean(params.bypassFx);
    const gainVal = dbToLinearGain(params.volumeDb) * Math.max(0, Math.min(1, fadeMultiplier));
    const panVal = Math.max(-1, Math.min(1, params.pan / 100));
    const hpFreq = !bypass && params.highPassEnabled ? 85 : 10;
    const warmthDb = bypass ? 0 : Math.max(-12, Math.min(12, params.warmth ?? 0));
    const presenceDb = bypass ? 0 : params.voicePresence;
    const deEss = computeDeEsserSettings(params.deEsser ?? 0, bypass);
    const comp = computeCompressorSettings(params.compression, bypass);
    const room = computeRoomAirMix(params.roomAir ?? 0, bypass);

    if (immediate) {
      this.input.gain.setValueAtTime(gainVal, t);
      this.panner.pan.setValueAtTime(panVal, t);
      this.highPass.frequency.setValueAtTime(hpFreq, t);
      this.warmth.gain.setValueAtTime(warmthDb, t);
      this.presence.gain.setValueAtTime(presenceDb, t);
      this.deEssPre.gain.setValueAtTime(deEss.preEmphasisDb, t);
      this.deEssPost.gain.setValueAtTime(deEss.postCutDb, t);
      this.makeup.gain.setValueAtTime(comp.makeupGain, t);
      this.dryOut.gain.setValueAtTime(room.dryGain, t);
      this.roomSend.gain.setValueAtTime(room.wetGain, t);
    } else {
      const tc = 0.015;
      this.input.gain.setTargetAtTime(gainVal, t, tc);
      this.panner.pan.setTargetAtTime(panVal, t, tc);
      this.highPass.frequency.setTargetAtTime(hpFreq, t, tc);
      this.warmth.gain.setTargetAtTime(warmthDb, t, tc);
      this.presence.gain.setTargetAtTime(presenceDb, t, tc);
      this.deEssPre.gain.setTargetAtTime(deEss.preEmphasisDb, t, tc);
      this.deEssPost.gain.setTargetAtTime(deEss.postCutDb, t, tc);
      this.makeup.gain.setTargetAtTime(comp.makeupGain, t, tc);
      this.dryOut.gain.setTargetAtTime(room.dryGain, t, tc);
      this.roomSend.gain.setTargetAtTime(room.wetGain, t, tc);
    }

    this.deEssComp.threshold.setValueAtTime(deEss.thresholdDb, t);
    this.deEssComp.ratio.setValueAtTime(deEss.ratio, t);
    this.deEssComp.knee.setValueAtTime(deEss.kneeDb, t);
    this.deEssComp.attack.setValueAtTime(deEss.attackSec, t);
    this.deEssComp.release.setValueAtTime(deEss.releaseSec, t);

    this.compressor.threshold.setValueAtTime(comp.thresholdDb, t);
    this.compressor.ratio.setValueAtTime(comp.ratio, t);
    this.compressor.knee.setValueAtTime(comp.kneeDb, t);
    this.compressor.attack.setValueAtTime(comp.attackSec, t);
    this.compressor.release.setValueAtTime(comp.releaseSec, t);
  }

  dispose(): void {
    this.input.disconnect();
    this.panner.disconnect();
    this.highPass.disconnect();
    this.warmth.disconnect();
    this.presence.disconnect();
    this.deEssPre.disconnect();
    this.deEssComp.disconnect();
    this.deEssPost.disconnect();
    this.compressor.disconnect();
    this.makeup.disconnect();
    this.dryOut.disconnect();
    this.roomSend.disconnect();
    this.roomConvolver.disconnect();
  }
}

let liveCtx: AudioContext | null = null;
let liveBus: MasterAudioBus | null = null;

export function getLiveAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;
  if (!liveCtx) {
    liveCtx = new AudioContext();
    liveBus = new MasterAudioBus(liveCtx);
  }
  return liveCtx;
}

export function getLiveMasterBus(): MasterAudioBus | null {
  getLiveAudioContext();
  return liveBus;
}

export function getLiveStereoMeterLevels(): StereoMeterLevels {
  return liveBus
    ? liveBus.getStereoLevels()
    : { leftDb: MIN_DBFS, rightDb: MIN_DBFS, leftNorm: 0, rightNorm: 0 };
}
