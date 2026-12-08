/**
 * Cached HiDPI Text & Title Texture Renderer
 *
 * Renders ClipTitleParams onto an offscreen sequence-resolution RGBA canvas
 * ONLY when title parameters or sequence dimensions change.
 * Used identically by WebGL2Compositor (live preview) and compositorExportRunner (MP4 export).
 */

import { ClipTitleParams, MediaAsset, TITLE_SYNTHETIC_ASSET_ID } from '../../contracts';

interface CachedTitleEntry {
  key: string;
  canvas: HTMLCanvasElement;
}

const titleCache = new Map<string, CachedTitleEntry>();

export function createSyntheticTitleAsset(
  seqWidth: number,
  seqHeight: number
): MediaAsset {
  return {
    id: TITLE_SYNTHETIC_ASSET_ID,
    name: 'Title',
    filePath: '',
    folderId: null,
    kind: 'image',
    durationTicks: 0,
    width: Math.max(1, seqWidth),
    height: Math.max(1, seqHeight),
    fps: null,
    hasVideo: true,
    hasAudio: false,
    audioChannels: 0,
    sampleRateHz: 0,
    codec: 'rgba',
    isVfr: false,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    fileSizeBytes: 0,
  };
}

function hexToRgba(hex: string, opacityPct: number): string {
  const clean = hex.replace('#', '');
  const alpha = Math.max(0, Math.min(1, opacityPct / 100));
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16) || 0;
    const g = parseInt(clean[1]! + clean[1]!, 16) || 0;
    const b = parseInt(clean[2]! + clean[2]!, 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function measureLineWidth(
  ctx: CanvasRenderingContext2D,
  line: string,
  letterSpacing: number
): number {
  if (!line) return 0;
  if (Math.abs(letterSpacing) < 0.05) {
    return ctx.measureText(line).width;
  }
  let width = 0;
  for (let i = 0; i < line.length; i++) {
    width += ctx.measureText(line[i]!).width;
    if (i < line.length - 1) width += letterSpacing;
  }
  return width;
}

function drawLineText(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right',
  letterSpacing: number,
  mode: 'fill' | 'stroke'
): void {
  if (!line) return;
  if (Math.abs(letterSpacing) < 0.05) {
    if (mode === 'stroke') ctx.strokeText(line, x, y);
    else ctx.fillText(line, x, y);
    return;
  }

  const totalW = measureLineWidth(ctx, line, letterSpacing);
  let cursorX = x;
  if (align === 'center') cursorX = x - totalW / 2;
  else if (align === 'right') cursorX = x - totalW;

  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (mode === 'stroke') ctx.strokeText(ch, cursorX, y);
    else ctx.fillText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + letterSpacing;
  }
  ctx.textAlign = prevAlign;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function renderTitleToCanvas(
  title: ClipTitleParams,
  width: number,
  height: number,
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const canvas = targetCanvas ?? document.createElement('canvas');
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, w, h);

  const lines = (title.text || '').split(/\r?\n/);
  const fontSize = Math.max(12, title.fontSize);
  const lineH = fontSize * Math.max(0.7, title.lineHeight);
  const fontStyle = title.italic ? 'italic' : 'normal';
  const safeFamily = title.fontFamily.includes(' ')
    ? `"${title.fontFamily}"`
    : title.fontFamily;
  ctx.font = `${fontStyle} ${title.fontWeight} ${fontSize}px ${safeFamily}, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = title.align;

  const totalBlockH = lines.length * lineH;
  const firstLineY = h / 2 - totalBlockH / 2 + lineH / 2;

  let maxLineW = 0;
  for (const line of lines) {
    maxLineW = Math.max(maxLineW, measureLineWidth(ctx, line, title.letterSpacing));
  }

  let anchorX = w / 2;
  if (title.align === 'left') anchorX = Math.max(40, w / 2 - maxLineW / 2);
  else if (title.align === 'right') anchorX = Math.min(w - 40, w / 2 + maxLineW / 2);

  // 1. Background Box / Subtitle Pill
  if (title.backgroundBox.enabled && maxLineW > 0) {
    const pad = title.backgroundBox.padding;
    const outlineExtra = title.outline.enabled ? title.outline.width : 0;
    const boxW = maxLineW + (pad + outlineExtra) * 2;
    const boxH = totalBlockH + (pad + outlineExtra) * 2;
    let boxX = anchorX - boxW / 2;
    if (title.align === 'left') boxX = anchorX - pad - outlineExtra;
    else if (title.align === 'right') boxX = anchorX - maxLineW - pad - outlineExtra;
    const boxY = h / 2 - boxH / 2;

    ctx.save();
    ctx.fillStyle = hexToRgba(title.backgroundBox.color, title.backgroundBox.opacity);
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, title.backgroundBox.cornerRadius);
    ctx.fill();
    ctx.restore();
  }

  // 2. Outer Glow (multi-pass behind stroke & fill)
  if (title.glow.enabled && title.glow.intensity > 0) {
    ctx.save();
    ctx.shadowColor = hexToRgba(title.glow.color, title.glow.intensity);
    ctx.shadowBlur = Math.max(1, title.glow.blur);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = hexToRgba(title.glow.color, title.glow.intensity);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < lines.length; i++) {
        drawLineText(
          ctx,
          lines[i]!,
          anchorX,
          firstLineY + i * lineH,
          title.align,
          title.letterSpacing,
          'fill'
        );
      }
    }
    ctx.restore();
  }

  // 3. Drop Shadow (applied to outer silhouette)
  const applyShadow = (): void => {
    if (title.shadow.enabled && title.shadow.opacity > 0) {
      ctx.shadowColor = hexToRgba(title.shadow.color, title.shadow.opacity);
      ctx.shadowOffsetX = title.shadow.offsetX;
      ctx.shadowOffsetY = title.shadow.offsetY;
      ctx.shadowBlur = Math.max(0, title.shadow.blur);
    } else {
      ctx.shadowColor = 'transparent';
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.shadowBlur = 0;
    }
  };

  // 4. Round-Join Outline BEHIND Fill (so thick strokes never eat glyph interiors)
  if (title.outline.enabled && title.outline.width > 0) {
    ctx.save();
    applyShadow();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = title.outline.width * 2;
    ctx.strokeStyle = title.outline.color;
    for (let i = 0; i < lines.length; i++) {
      drawLineText(
        ctx,
        lines[i]!,
        anchorX,
        firstLineY + i * lineH,
        title.align,
        title.letterSpacing,
        'stroke'
      );
    }
    ctx.restore();
  }

  // 5. Crisp Text Fill on top
  ctx.save();
  if (!title.outline.enabled || title.outline.width <= 0) {
    applyShadow();
  }
  ctx.fillStyle = hexToRgba(title.fillColor, title.fillOpacity);
  for (let i = 0; i < lines.length; i++) {
    drawLineText(
      ctx,
      lines[i]!,
      anchorX,
      firstLineY + i * lineH,
      title.align,
      title.letterSpacing,
      'fill'
    );
  }
  ctx.restore();

  return canvas;
}

export function getCachedTitleCanvas(
  clipId: string,
  title: ClipTitleParams,
  seqWidth: number,
  seqHeight: number
): HTMLCanvasElement {
  const key = `${seqWidth}x${seqHeight}|${JSON.stringify(title)}`;
  const existing = titleCache.get(clipId);
  if (existing && existing.key === key) {
    return existing.canvas;
  }
  const canvas = renderTitleToCanvas(title, seqWidth, seqHeight, existing?.canvas);
  titleCache.set(clipId, { key, canvas });
  if (titleCache.size > 64) {
    const firstKey = titleCache.keys().next().value;
    if (firstKey !== undefined && firstKey !== clipId) {
      titleCache.delete(firstKey);
    }
  }
  return canvas;
}
