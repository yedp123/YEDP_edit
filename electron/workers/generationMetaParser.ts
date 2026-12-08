import * as fs from 'node:fs';
import { AssetGenerationMeta } from '../../src/contracts/project-types';

function parseA1111Parameters(raw: string): AssetGenerationMeta {
  const negIdx = raw.indexOf('Negative prompt:');
  const stepsIdx = raw.search(/\bSteps:\s*\d+/i);
  const promptEnd = negIdx >= 0 ? negIdx : stepsIdx >= 0 ? stepsIdx : raw.length;
  const prompt = raw.slice(0, promptEnd).trim() || undefined;

  let negativePrompt: string | undefined;
  if (negIdx >= 0) {
    const negStart = negIdx + 'Negative prompt:'.length;
    const negEnd = stepsIdx > negStart ? stepsIdx : raw.length;
    negativePrompt = raw.slice(negStart, negEnd).trim() || undefined;
  }

  const seedMatch = raw.match(/\bSeed:\s*([0-9]+)/i);
  const modelMatch = raw.match(/\bModel:\s*([^,\r\n]+)/i);
  return {
    ...(prompt ? { prompt } : {}),
    ...(negativePrompt ? { negativePrompt } : {}),
    ...(seedMatch?.[1] ? { seed: seedMatch[1] } : {}),
    ...(modelMatch?.[1] ? { model: modelMatch[1].trim() } : {}),
  };
}

function parseComfyPromptJson(raw: string): AssetGenerationMeta | null {
  try {
    const obj = JSON.parse(raw) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;
    if (!obj || typeof obj !== 'object') return null;
    const prompts: string[] = [];
    let seed: string | undefined;
    let model: string | undefined;

    for (const node of Object.values(obj)) {
      if (!node || typeof node !== 'object') continue;
      const cls = String(node.class_type ?? '');
      const inp = node.inputs;
      if (!inp) continue;
      if (cls.includes('CLIPTextEncode') && typeof inp.text === 'string' && inp.text.trim()) {
        prompts.push(inp.text.trim());
      }
      if (seed === undefined && (typeof inp.seed === 'number' || typeof inp.noise_seed === 'number')) {
        seed = String(inp.seed ?? inp.noise_seed);
      }
      if (model === undefined && (typeof inp.ckpt_name === 'string' || typeof inp.unet_name === 'string')) {
        model = String(inp.ckpt_name ?? inp.unet_name);
      }
    }
    if (prompts.length === 0 && !seed && !model) return null;
    return {
      ...(prompts[0] ? { prompt: prompts[0] } : {}),
      ...(prompts[1] ? { negativePrompt: prompts[1] } : {}),
      ...(seed ? { seed } : {}),
      ...(model ? { model } : {}),
    };
  } catch {
    return null;
  }
}

export function parsePngTextChunksFromBuffer(buf: Buffer): AssetGenerationMeta | undefined {
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 16 || !buf.subarray(0, 8).equals(PNG_SIG)) return undefined;

  const kv: Record<string, string> = {};
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('latin1');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'tEXt') {
      const chunk = buf.subarray(dataStart, dataEnd);
      const nul = chunk.indexOf(0);
      if (nul > 0) {
        const key = chunk.subarray(0, nul).toString('latin1');
        const val = chunk.subarray(nul + 1).toString('utf8');
        kv[key] = val;
      }
    } else if (type === 'iTXt') {
      const chunk = buf.subarray(dataStart, dataEnd);
      const nul1 = chunk.indexOf(0);
      if (nul1 > 0 && nul1 + 2 < chunk.length && chunk[nul1 + 1] === 0) {
        const key = chunk.subarray(0, nul1).toString('latin1');
        let p = nul1 + 3;
        const nul2 = chunk.indexOf(0, p);
        if (nul2 >= 0) {
          const nul3 = chunk.indexOf(0, nul2 + 1);
          if (nul3 >= 0) {
            kv[key] = chunk.subarray(nul3 + 1).toString('utf8');
          }
        }
      }
    } else if (type === 'IEND' || type === 'IDAT') {
      if (type === 'IEND') break;
    }
    offset = dataEnd + 4;
  }

  if (kv.parameters) return parseA1111Parameters(kv.parameters);
  if (kv.prompt) {
    const comfy = parseComfyPromptJson(kv.prompt);
    if (comfy) return comfy;
    return { prompt: kv.prompt.trim() };
  }
  const fallback = kv.Description ?? kv.Comment ?? kv.description ?? kv.comment;
  if (fallback?.trim()) return { prompt: fallback.trim() };
  return undefined;
}

export function parseFfprobeTagsMeta(
  tags?: Record<string, unknown>
): AssetGenerationMeta | undefined {
  if (!tags || typeof tags !== 'object') return undefined;
  const norm: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags)) {
    if (typeof v === 'string' && v.trim()) norm[k.toLowerCase()] = v.trim();
  }
  const rawBlob = norm.parameters ?? norm.prompt ?? norm.comment ?? norm.description;
  if (rawBlob) {
    if (rawBlob.startsWith('{')) {
      const comfy = parseComfyPromptJson(rawBlob);
      if (comfy) return comfy;
    }
    if (rawBlob.includes('Steps:') || rawBlob.includes('Negative prompt:')) {
      return parseA1111Parameters(rawBlob);
    }
    return {
      prompt: rawBlob,
      ...(norm.seed ? { seed: norm.seed } : {}),
      ...(norm.model ? { model: norm.model } : {}),
    };
  }
  if (norm.seed || norm.model) {
    return {
      ...(norm.seed ? { seed: norm.seed } : {}),
      ...(norm.model ? { model: norm.model } : {}),
    };
  }
  return undefined;
}

export async function extractPngMetaFromFile(filePath: string): Promise<AssetGenerationMeta | undefined> {
  try {
    const fh = await fs.promises.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(512 * 1024);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return parsePngTextChunksFromBuffer(buf.subarray(0, bytesRead));
    } finally {
      await fh.close();
    }
  } catch {
    return undefined;
  }
}
