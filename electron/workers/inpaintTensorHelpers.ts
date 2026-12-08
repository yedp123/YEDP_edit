import { RoiBox } from './inpaintMath';

export const LAMA_INPUT_SIZE = 512;

export function cropAndResizeRoiToLamaTensors(
  frameRgb: Uint8Array,
  frameW: number,
  roi: RoiBox,
  maskBinary: Uint8Array
): { readonly imageTensor: Float32Array; readonly maskTensor: Float32Array } {
  const S = LAMA_INPUT_SIZE;
  const imageTensor = new Float32Array(3 * S * S);
  const maskTensor = new Float32Array(S * S);

  for (let dy = 0; dy < S; dy++) {
    const sy = Math.min(roi.height - 1, Math.floor((dy * roi.height) / S));
    for (let dx = 0; dx < S; dx++) {
      const sx = Math.min(roi.width - 1, Math.floor((dx * roi.width) / S));
      const mVal = maskBinary[sy * roi.width + sx]!;
      const dstIdx = dy * S + dx;
      maskTensor[dstIdx] = mVal > 0 ? 1 : 0;

      const srcIdx = ((roi.y + sy) * frameW + (roi.x + sx)) * 3;
      const zeroMask = mVal > 0 ? 0 : 1;
      imageTensor[dstIdx] = (frameRgb[srcIdx]! / 255) * zeroMask;
      imageTensor[S * S + dstIdx] = (frameRgb[srcIdx + 1]! / 255) * zeroMask;
      imageTensor[2 * S * S + dstIdx] = (frameRgb[srcIdx + 2]! / 255) * zeroMask;
    }
  }
  return { imageTensor, maskTensor };
}

export function resizeLamaOutputToRoiRgb(
  outputData: Float32Array,
  roi: RoiBox
): Uint8Array {
  const S = LAMA_INPUT_SIZE;
  const plane = S * S;
  let maxSample = 0;
  for (let i = 0; i < Math.min(2048, outputData.length); i++) {
    const v = Math.abs(outputData[i]!);
    if (v > maxSample) maxSample = v;
  }
  const scale = maxSample <= 1.5 ? 255 : 1;

  const outRgb = new Uint8Array(roi.width * roi.height * 3);
  for (let y = 0; y < roi.height; y++) {
    const sy = Math.min(S - 1, Math.floor((y * S) / roi.height));
    for (let x = 0; x < roi.width; x++) {
      const sx = Math.min(S - 1, Math.floor((x * S) / roi.width));
      const sIdx = sy * S + sx;
      const dIdx = (y * roi.width + x) * 3;
      outRgb[dIdx] = Math.max(0, Math.min(255, Math.round(outputData[sIdx]! * scale)));
      outRgb[dIdx + 1] = Math.max(0, Math.min(255, Math.round(outputData[plane + sIdx]! * scale)));
      outRgb[dIdx + 2] = Math.max(0, Math.min(255, Math.round(outputData[2 * plane + sIdx]! * scale)));
    }
  }
  return outRgb;
}
