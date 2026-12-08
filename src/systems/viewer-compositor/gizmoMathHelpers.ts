export function rotateDeltaToLocal(
  dx: number,
  dy: number,
  rotationDeg: number
): { readonly localDx: number; readonly localDy: number } {
  if (Math.abs(rotationDeg) < 0.001) return { localDx: dx, localDy: dy };
  const rad = (-rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    localDx: dx * c - dy * s,
    localDy: dx * s + dy * c,
  };
}
