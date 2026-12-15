import {
  AnimatablePropertyKey,
  BlendMode,
  ClipCrop,
  ClipKeyframeMap,
  ClipMaskLayer,
  ClipShotMatchParams,
  DEFAULT_CROP,
  DEFAULT_GRADE,
  DEFAULT_SHOT_MATCH_PARAMS,
  GradeParams,
  KeyframeEasing,
  KeyframePoint,
  MaskBlendOp,
  MaskPathKeyframe,
  MaskPoint,
  MaskShape,
} from '../../contracts';

export function finiteNumberOr(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

export function booleanOr(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

const VALID_MASK_SHAPES = new Set<MaskShape>([
  'none',
  'rectangle',
  'ellipse',
  'polygon',
  'lasso',
]);
const VALID_MASK_MODES = new Set<MaskBlendOp>(['add', 'subtract', 'intersect']);
const VALID_EASINGS = new Set<KeyframeEasing>([
  'linear',
  'ease-in-out',
  'ease-in',
  'ease-out',
  'hold',
]);
const VALID_BLEND_MODES = new Set<BlendMode>(['normal', 'screen', 'multiply', 'overlay']);
const VALID_ANIMATABLE_PROPS = new Set<AnimatablePropertyKey>([
  'opacity',
  'transform.positionX',
  'transform.positionY',
  'transform.scaleX',
  'transform.scaleY',
  'transform.rotationDeg',
  'crop.left',
  'crop.top',
  'crop.right',
  'crop.bottom',
  'speed',
  'audio.volumeDb',
  'grade.exposure',
  'grade.contrast',
  'grade.saturation',
  'grade.temperature',
]);

export function sanitizeMaskPoints(rawPoints: unknown): MaskPoint[] {
  const points: MaskPoint[] = [];
  if (!Array.isArray(rawPoints)) return points;
  for (const pt of rawPoints) {
    if (pt && typeof pt === 'object') {
      const p = pt as { x?: unknown; y?: unknown };
      if (
        typeof p.x === 'number' &&
        Number.isFinite(p.x) &&
        typeof p.y === 'number' &&
        Number.isFinite(p.y)
      ) {
        points.push({
          x: Math.max(-5, Math.min(6, p.x)),
          y: Math.max(-5, Math.min(6, p.y)),
        });
      }
    }
  }
  return points;
}

export function normalizeBlendMode(raw: unknown): BlendMode {
  return VALID_BLEND_MODES.has(raw as BlendMode) ? (raw as BlendMode) : 'normal';
}

export function normalizeClipCrop(raw: Partial<ClipCrop> | undefined): ClipCrop {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CROP };
  return {
    left: finiteNumberOr(raw.left, 0, 0, 100),
    top: finiteNumberOr(raw.top, 0, 0, 100),
    right: finiteNumberOr(raw.right, 0, 0, 100),
    bottom: finiteNumberOr(raw.bottom, 0, 0, 100),
  };
}

export function normalizeGradeParams(raw: Partial<GradeParams> | undefined): GradeParams {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_GRADE };
  return {
    exposure: finiteNumberOr(raw.exposure, 0, -4, 4),
    contrast: finiteNumberOr(raw.contrast, 0, -100, 100),
    highlights: finiteNumberOr(raw.highlights, 0, -100, 100),
    shadows: finiteNumberOr(raw.shadows, 0, -100, 100),
    blacks: finiteNumberOr(raw.blacks, 0, -100, 100),
    temperature: finiteNumberOr(raw.temperature, 0, -100, 100),
    tint: finiteNumberOr(raw.tint, 0, -100, 100),
    saturation: finiteNumberOr(raw.saturation, 0, -100, 100),
    shadowTemp: finiteNumberOr(raw.shadowTemp, 0, -100, 100),
    shadowTint: finiteNumberOr(raw.shadowTint, 0, -100, 100),
    highlightTemp: finiteNumberOr(raw.highlightTemp, 0, -100, 100),
    highlightTint: finiteNumberOr(raw.highlightTint, 0, -100, 100),
    strength: finiteNumberOr(raw.strength, 100, 0, 100),
    grainAmount: finiteNumberOr(raw.grainAmount, 0, 0, 100),
    grainSize: finiteNumberOr(raw.grainSize, 50, 25, 100),
    halation: finiteNumberOr(raw.halation, 0, 0, 100),
    deflicker: finiteNumberOr(raw.deflicker, 0, 0, 100),
    lutPath: typeof raw.lutPath === 'string' && raw.lutPath.trim() ? raw.lutPath : null,
    lutName: typeof raw.lutName === 'string' && raw.lutName.trim() ? raw.lutName : null,
    lutIntensity: finiteNumberOr(raw.lutIntensity, 100, 0, 100),
  };
}

export function normalizeShotMatchParams(
  raw: Partial<ClipShotMatchParams> | undefined
): ClipShotMatchParams {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SHOT_MATCH_PARAMS };
  return {
    referenceClipId: typeof raw.referenceClipId === 'string' ? raw.referenceClipId : null,
    referenceAssetId: typeof raw.referenceAssetId === 'string' ? raw.referenceAssetId : null,
    matchScore:
      typeof raw.matchScore === 'number' && Number.isFinite(raw.matchScore)
        ? Math.max(0, Math.min(100, raw.matchScore))
        : null,
  };
}

function normalizeMaskPathKeyframe(raw: unknown): MaskPathKeyframe | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<MaskPathKeyframe>;
  if (typeof r.sourceOffsetTicks !== 'number' || !Number.isSafeInteger(r.sourceOffsetTicks)) {
    return null;
  }
  const easing: KeyframeEasing = VALID_EASINGS.has(r.easing as KeyframeEasing)
    ? (r.easing as KeyframeEasing)
    : 'linear';
  return {
    sourceOffsetTicks: Math.max(0, r.sourceOffsetTicks),
    easing,
    centerX: finiteNumberOr(r.centerX, 0.5, -5, 6),
    centerY: finiteNumberOr(r.centerY, 0.5, -5, 6),
    width: finiteNumberOr(r.width, 0.6, 0.01, 4),
    height: finiteNumberOr(r.height, 0.6, 0.01, 4),
    points: sanitizeMaskPoints(r.points),
  };
}

export function normalizeClipMasksStack(rawMasks: unknown): ClipMaskLayer[] | undefined {
  if (!Array.isArray(rawMasks)) return undefined;
  const result: ClipMaskLayer[] = [];
  rawMasks.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const m = item as Partial<ClipMaskLayer>;
    const points = sanitizeMaskPoints(m.points);
    const kfs = Array.isArray(m.pathKeyframes)
      ? m.pathKeyframes
          .map(normalizeMaskPathKeyframe)
          .filter((k): k is MaskPathKeyframe => k !== null)
          .sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks)
      : undefined;
    result.push({
      id: typeof m.id === 'string' && m.id.trim() ? m.id : `mask-${idx + 1}`,
      name: typeof m.name === 'string' && m.name.trim() ? m.name : `Mask ${idx + 1}`,
      enabled: booleanOr(m.enabled, true),
      mode: VALID_MASK_MODES.has(m.mode as MaskBlendOp) ? (m.mode as MaskBlendOp) : 'add',
      shape: VALID_MASK_SHAPES.has(m.shape as MaskShape) ? (m.shape as MaskShape) : 'rectangle',
      centerX: finiteNumberOr(m.centerX, 0.5, -5, 6),
      centerY: finiteNumberOr(m.centerY, 0.5, -5, 6),
      width: finiteNumberOr(m.width, 0.6, 0.01, 4),
      height: finiteNumberOr(m.height, 0.6, 0.01, 4),
      feather: finiteNumberOr(m.feather, 0, 0, 100),
      opacity: finiteNumberOr(m.opacity, 100, 0, 100),
      invert: booleanOr(m.invert, false),
      points,
      closed: typeof m.closed === 'boolean' ? m.closed : points.length >= 3,
      ...(kfs && kfs.length > 0 ? { pathKeyframes: kfs } : {}),
    });
  });
  return result;
}

export function normalizeClipKeyframes(raw: unknown): ClipKeyframeMap | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const out: ClipKeyframeMap = {};
  let hasAny = false;

  const parseSeries = (arr: unknown, propKey?: string): KeyframePoint[] => {
    if (!Array.isArray(arr)) return [];
    const pts: KeyframePoint[] = [];
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      const p = entry as Partial<KeyframePoint>;
      if (
        typeof p.sourceOffsetTicks === 'number' &&
        Number.isSafeInteger(p.sourceOffsetTicks) &&
        typeof p.value === 'number' &&
        Number.isFinite(p.value)
      ) {
        const clampedVal =
          propKey === 'speed'
            ? Math.max(0.25, Math.min(4, p.value))
            : Math.max(-100000, Math.min(100000, p.value));
        pts.push({
          sourceOffsetTicks: Math.max(0, p.sourceOffsetTicks),
          value: clampedVal,
          easing: VALID_EASINGS.has(p.easing as KeyframeEasing)
            ? (p.easing as KeyframeEasing)
            : 'linear',
        });
      }
    }
    pts.sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks);
    return pts;
  };

  for (const [key, val] of Object.entries(record)) {
    if (key === 'transform.scale') {
      const legacyPts = parseSeries(val, key);
      if (legacyPts.length > 0) {
        if (!record['transform.scaleX']) out['transform.scaleX'] = legacyPts;
        if (!record['transform.scaleY']) out['transform.scaleY'] = legacyPts.map((p) => ({ ...p }));
        hasAny = true;
      }
      continue;
    }
    if (!VALID_ANIMATABLE_PROPS.has(key as AnimatablePropertyKey)) continue;
    const pts = parseSeries(val, key);
    if (pts.length > 0) {
      out[key as AnimatablePropertyKey] = pts;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}
