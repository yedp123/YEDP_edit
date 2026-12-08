import {
  ClipTitleParams,
  DEFAULT_TITLE_PARAMS,
  TitleAlign,
  TitleFontWeight,
} from '../../contracts';
import { booleanOr, finiteNumberOr } from './serializerClipNormalizers';

const VALID_TITLE_ALIGN = new Set<TitleAlign>(['left', 'center', 'right']);
const VALID_TITLE_WEIGHT = new Set<TitleFontWeight>([400, 600, 700, 900]);

export function normalizeClipTitleParams(
  raw: Partial<ClipTitleParams> | undefined
): ClipTitleParams {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_TITLE_PARAMS,
      outline: { ...DEFAULT_TITLE_PARAMS.outline },
      shadow: { ...DEFAULT_TITLE_PARAMS.shadow },
      glow: { ...DEFAULT_TITLE_PARAMS.glow },
      backgroundBox: { ...DEFAULT_TITLE_PARAMS.backgroundBox },
    };
  }
  const rawWeight = Number(raw.fontWeight) as TitleFontWeight;
  return {
    text: typeof raw.text === 'string' ? raw.text : DEFAULT_TITLE_PARAMS.text,
    fontFamily:
      typeof raw.fontFamily === 'string' && raw.fontFamily.trim().length > 0
        ? raw.fontFamily
        : DEFAULT_TITLE_PARAMS.fontFamily,
    fontSize: finiteNumberOr(raw.fontSize, DEFAULT_TITLE_PARAMS.fontSize, 12, 400),
    fontWeight: VALID_TITLE_WEIGHT.has(rawWeight) ? rawWeight : DEFAULT_TITLE_PARAMS.fontWeight,
    italic: booleanOr(raw.italic, DEFAULT_TITLE_PARAMS.italic),
    align: VALID_TITLE_ALIGN.has(raw.align as TitleAlign)
      ? (raw.align as TitleAlign)
      : DEFAULT_TITLE_PARAMS.align,
    letterSpacing: finiteNumberOr(raw.letterSpacing, DEFAULT_TITLE_PARAMS.letterSpacing, -10, 60),
    lineHeight: finiteNumberOr(raw.lineHeight, DEFAULT_TITLE_PARAMS.lineHeight, 0.7, 3),
    fillColor:
      typeof raw.fillColor === 'string' && raw.fillColor.length > 0
        ? raw.fillColor
        : DEFAULT_TITLE_PARAMS.fillColor,
    fillOpacity: finiteNumberOr(raw.fillOpacity, DEFAULT_TITLE_PARAMS.fillOpacity, 0, 100),
    outline: {
      enabled: booleanOr(raw.outline?.enabled, DEFAULT_TITLE_PARAMS.outline.enabled),
      color:
        typeof raw.outline?.color === 'string' && raw.outline.color.length > 0
          ? raw.outline.color
          : DEFAULT_TITLE_PARAMS.outline.color,
      width: finiteNumberOr(raw.outline?.width, DEFAULT_TITLE_PARAMS.outline.width, 0, 40),
    },
    shadow: {
      enabled: booleanOr(raw.shadow?.enabled, DEFAULT_TITLE_PARAMS.shadow.enabled),
      color:
        typeof raw.shadow?.color === 'string' && raw.shadow.color.length > 0
          ? raw.shadow.color
          : DEFAULT_TITLE_PARAMS.shadow.color,
      opacity: finiteNumberOr(raw.shadow?.opacity, DEFAULT_TITLE_PARAMS.shadow.opacity, 0, 100),
      offsetX: finiteNumberOr(raw.shadow?.offsetX, DEFAULT_TITLE_PARAMS.shadow.offsetX, -100, 100),
      offsetY: finiteNumberOr(raw.shadow?.offsetY, DEFAULT_TITLE_PARAMS.shadow.offsetY, -100, 100),
      blur: finiteNumberOr(raw.shadow?.blur, DEFAULT_TITLE_PARAMS.shadow.blur, 0, 60),
    },
    glow: {
      enabled: booleanOr(raw.glow?.enabled, DEFAULT_TITLE_PARAMS.glow.enabled),
      color:
        typeof raw.glow?.color === 'string' && raw.glow.color.length > 0
          ? raw.glow.color
          : DEFAULT_TITLE_PARAMS.glow.color,
      intensity: finiteNumberOr(raw.glow?.intensity, DEFAULT_TITLE_PARAMS.glow.intensity, 0, 100),
      blur: finiteNumberOr(raw.glow?.blur, DEFAULT_TITLE_PARAMS.glow.blur, 0, 80),
    },
    backgroundBox: {
      enabled: booleanOr(raw.backgroundBox?.enabled, DEFAULT_TITLE_PARAMS.backgroundBox.enabled),
      color:
        typeof raw.backgroundBox?.color === 'string' && raw.backgroundBox.color.length > 0
          ? raw.backgroundBox.color
          : DEFAULT_TITLE_PARAMS.backgroundBox.color,
      opacity: finiteNumberOr(
        raw.backgroundBox?.opacity,
        DEFAULT_TITLE_PARAMS.backgroundBox.opacity,
        0,
        100
      ),
      padding: finiteNumberOr(
        raw.backgroundBox?.padding,
        DEFAULT_TITLE_PARAMS.backgroundBox.padding,
        0,
        80
      ),
      cornerRadius: finiteNumberOr(
        raw.backgroundBox?.cornerRadius,
        DEFAULT_TITLE_PARAMS.backgroundBox.cornerRadius,
        0,
        60
      ),
    },
  };
}
