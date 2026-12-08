import { SpatialConform } from '../../contracts';

/**
 * Computes the base pixel dimensions of a media layer inside a composition
 * before user Scale/Position/Rotation are applied:
 * - 'none' (default): True 1:1 native pixel size (1 media pixel = 1 sequence pixel).
 * - 'fit': Uniformly scaled to fit inside sequence bounds without cropping.
 * - 'fill': Uniformly scaled to cover sequence bounds completely.
 */
export function computeSpatialBaseSize(
  seqW: number,
  seqH: number,
  mediaW?: number,
  mediaH?: number,
  conform: SpatialConform = 'none'
): [number, number] {
  if (!mediaW || !mediaH || mediaW <= 0 || mediaH <= 0) {
    return [seqW, seqH];
  }
  if (conform === 'none') {
    return [mediaW, mediaH];
  }
  const s =
    conform === 'fill'
      ? Math.max(seqW / mediaW, seqH / mediaH)
      : Math.min(seqW / mediaW, seqH / mediaH);
  return [mediaW * s, mediaH * s];
}
