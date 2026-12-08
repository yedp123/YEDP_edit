/**
 * Installed System Font Discovery (Cached, Non-Blocking)
 *
 * Enumerates installed font families on Windows via System.Drawing
 * (with fallback for other OSes / restricted environments).
 */

import { execFile } from 'node:child_process';

const FALLBACK_FONTS: readonly string[] = [
  'Arial',
  'Arial Black',
  'Bahnschrift',
  'Calibri',
  'Cambria',
  'Comic Sans MS',
  'Consolas',
  'Courier New',
  'Georgia',
  'Impact',
  'Lucida Console',
  'Palatino Linotype',
  'Segoe UI',
  'Tahoma',
  'Times New Roman',
  'Trebuchet MS',
  'Verdana',
];

let cachedFonts: readonly string[] | null = null;
let inflightPromise: Promise<readonly string[]> | null = null;

function execAsync(cmd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      [...args],
      { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(stdout);
      }
    );
  });
}

function normalizeFontList(rawLines: readonly string[]): readonly string[] {
  const unique = new Set<string>();
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('@')) continue;
    unique.add(trimmed);
  }
  if (unique.size === 0) {
    for (const fallback of FALLBACK_FONTS) {
      unique.add(fallback);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}

async function enumerateSystemFonts(): Promise<readonly string[]> {
  try {
    if (process.platform === 'win32') {
      const script =
        'Add-Type -AssemblyName System.Drawing; ' +
        '(New-Object System.Drawing.Text.InstalledFontCollection).Families | ' +
        'ForEach-Object { $_.Name }';
      const stdout = await execAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        script,
      ]);
      return normalizeFontList(stdout.split(/\r?\n/));
    }
    const stdout = await execAsync('fc-list', [':', 'family']);
    const splitNames = stdout
      .split(/\r?\n/)
      .flatMap((line) => line.split(','));
    return normalizeFontList(splitNames);
  } catch {
    return normalizeFontList(FALLBACK_FONTS);
  }
}

export async function listInstalledFonts(): Promise<readonly string[]> {
  if (cachedFonts) return cachedFonts;
  if (!inflightPromise) {
    inflightPromise = enumerateSystemFonts().then((fonts) => {
      cachedFonts = fonts;
      inflightPromise = null;
      return fonts;
    });
  }
  return inflightPromise;
}
