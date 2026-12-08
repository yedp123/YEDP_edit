export type ScopeMode = 'parade' | 'waveform' | 'histogram';

export interface HistogramBins {
  readonly r: Uint32Array;
  readonly g: Uint32Array;
  readonly b: Uint32Array;
  readonly maxCount: number;
}

export function computeRgbHistogram(
  data: Uint8ClampedArray,
  binsCount = 64
): HistogramBins {
  const r = new Uint32Array(binsCount);
  const g = new Uint32Array(binsCount);
  const b = new Uint32Array(binsCount);
  const scale = (binsCount - 1) / 255;

  for (let i = 0; i < data.length; i += 4) {
    r[Math.round((data[i] ?? 0) * scale)]!++;
    g[Math.round((data[i + 1] ?? 0) * scale)]!++;
    b[Math.round((data[i + 2] ?? 0) * scale)]!++;
  }

  let maxCount = 1;
  for (let i = 0; i < binsCount; i++) {
    if (r[i]! > maxCount) maxCount = r[i]!;
    if (g[i]! > maxCount) maxCount = g[i]!;
    if (b[i]! > maxCount) maxCount = b[i]!;
  }
  return { r, g, b, maxCount };
}

export function drawScopeCanvas(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  frame: { width: number; height: number; data: Uint8ClampedArray },
  mode: ScopeMode
): void {
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#14161a';
  ctx.fillRect(0, 0, cw, ch);

  // 25 / 50 / 75 IRE graticule lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    const y = Math.round(ch * frac) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(cw, y);
    ctx.stroke();
  }

  if (mode === 'histogram') {
    const bins = computeRgbHistogram(frame.data, 64);
    const barW = cw / 64;
    ctx.globalCompositeOperation = 'lighter';
    const channels = [
      { arr: bins.r, color: 'rgba(239, 68, 68, 0.65)' },
      { arr: bins.g, color: 'rgba(34, 197, 94, 0.65)' },
      { arr: bins.b, color: 'rgba(59, 130, 246, 0.65)' },
    ];
    for (const chInfo of channels) {
      ctx.fillStyle = chInfo.color;
      for (let i = 0; i < 64; i++) {
        const h = (chInfo.arr[i]! / bins.maxCount) * (ch - 6);
        ctx.fillRect(i * barW, ch - h, Math.max(1, barW), h);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    return;
  }

  const { width: fw, height: fh, data } = frame;
  if (fw <= 0 || fh <= 0) return;

  if (mode === 'waveform') {
    ctx.fillStyle = 'rgba(180, 225, 255, 0.24)';
    for (let x = 0; x < fw; x++) {
      const dx = Math.floor((x / fw) * cw);
      for (let y = 0; y < fh; y++) {
        const idx = (y * fw + x) * 4;
        const luma =
          (0.2126 * (data[idx] ?? 0) +
            0.7152 * (data[idx + 1] ?? 0) +
            0.0722 * (data[idx + 2] ?? 0)) /
          255;
        const dy = Math.round((1 - luma) * (ch - 4)) + 2;
        ctx.fillRect(dx, dy, 1.5, 1.5);
      }
    }
    return;
  }

  // RGB Parade (3 side-by-side thirds)
  const thirdW = cw / 3;
  const cols = [
    { offset: 0, chIdx: 0, color: 'rgba(248, 113, 113, 0.28)' },
    { offset: thirdW, chIdx: 1, color: 'rgba(74, 222, 128, 0.28)' },
    { offset: thirdW * 2, chIdx: 2, color: 'rgba(96, 165, 250, 0.28)' },
  ];
  for (const col of cols) {
    ctx.fillStyle = col.color;
    for (let x = 0; x < fw; x++) {
      const dx = col.offset + (x / fw) * thirdW;
      for (let y = 0; y < fh; y++) {
        const idx = (y * fw + x) * 4;
        const val = (data[idx + col.chIdx] ?? 0) / 255;
        const dy = Math.round((1 - val) * (ch - 4)) + 2;
        ctx.fillRect(dx, dy, 1.2, 1.2);
      }
    }
  }
}
