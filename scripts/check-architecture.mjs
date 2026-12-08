#!/usr/bin/env node
/**
 * YEDP Edit — Mechanical Architecture & Anti-Monolith Guardrail
 *
 * Enforces:
 *  1. File size caps (Soft warn: >250 lines, Hard fail: >350 lines; Entrypoints: >150 lines)
 *  2. System isolation & downward dependency matrix across src/contracts, src/systems/*, electron/*
 *  3. Public barrel rule (cross-system imports must target '../<system>' index, never deep internals)
 *  4. Pure Core firewall (zero DOM/React/WebGL/Electron globals or imports in src/systems/core)
 *  5. Integer Time check (flags floating-point *Sec / *Seconds fields in src/systems/core)
 *  6. Presence of living memory ledgers (implementation.md and abandonned.md)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

const SOFT_MAX_LINES = 250;
const HARD_MAX_LINES = 350;
const ENTRYPOINT_MAX_LINES = 150;

const ENTRYPOINT_FILES = new Set([
  'src/main.ts',
  'src/main.tsx',
  'src/app-shell/App.tsx',
  'electron/main/index.ts'
]);

const ALLOWED_SYSTEM_DEPS = {
  'core': new Set([]),
  'color-grade': new Set([]),
  'audio-engine': new Set(['core']),
  'project-assets': new Set(['core']),
  'playback-engine': new Set(['core', 'audio-engine']),
  'timeline-ui': new Set(['core', 'playback-engine', 'audio-engine']),
  'shot-matcher': new Set(['core', 'color-grade']),
  'viewer-compositor': new Set(['core', 'color-grade', 'playback-engine']),
  'inspector': new Set(['core', 'color-grade', 'shot-matcher', 'audio-engine']),
  'export-engine': new Set(['core', 'color-grade', 'viewer-compositor', 'audio-engine'])
};

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.css']);
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'dist-electron', 'release', 'bin', '.git', '.yedp-cache']);

const errors = [];
const warnings = [];

function relPath(absPath) {
  return path.relative(ROOT, absPath).replace(/\\/g, '/');
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function extractImports(sourceText) {
  const specs = [];
  const staticRe = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = staticRe.exec(sourceText)) !== null) specs.push(m[1]);
  while ((m = dynamicRe.exec(sourceText)) !== null) specs.push(m[1]);
  return specs;
}

function checkLedgers() {
  for (const ledger of ['implementation.md', 'abandonned.md', 'AGENTS.md']) {
    const p = path.join(ROOT, ledger);
    if (!fs.existsSync(p) || fs.statSync(p).size < 50) {
      errors.push(`[LEDGER] Missing or empty required root file: ${ledger}`);
    }
  }
}

function checkFileLines(rel, content) {
  const lineCount = content.split(/\r?\n/).length;
  if (ENTRYPOINT_FILES.has(rel) && lineCount > ENTRYPOINT_MAX_LINES) {
    errors.push(
      `[ENTRYPOINT-SIZE] ${rel} has ${lineCount} lines (max ${ENTRYPOINT_MAX_LINES} for entrypoints). Keep bootstrap files thin.`
    );
    return;
  }
  if (lineCount > HARD_MAX_LINES) {
    errors.push(
      `[MONOLITH-BLOCK] ${rel} has ${lineCount} lines (hard limit ${HARD_MAX_LINES}). Split into smaller cohesive modules.`
    );
  } else if (lineCount > SOFT_MAX_LINES) {
    warnings.push(
      `[SIZE-WARN] ${rel} has ${lineCount} lines (soft limit ${SOFT_MAX_LINES}, hard limit ${HARD_MAX_LINES}). Plan to split before adding features.`
    );
  }
}

function resolveImportTarget(fromFileAbs, spec) {
  if (!spec.startsWith('.')) return { external: true, spec };
  const resolved = path.resolve(path.dirname(fromFileAbs), spec);
  return { external: false, rel: relPath(resolved), rawSpec: spec };
}

function checkBoundaries(absFile, rel, content) {
  if (rel.endsWith('.css')) return;

  const imports = extractImports(content);
  const inSrc = rel.startsWith('src/');
  const inContracts = rel.startsWith('src/contracts/');
  const systemMatch = rel.match(/^src\/systems\/([^/]+)\//);
  const currentSystem = systemMatch ? systemMatch[1] : null;

  if (currentSystem && !(currentSystem in ALLOWED_SYSTEM_DEPS)) {
    warnings.push(
      `[UNREGISTERED-SYSTEM] src/systems/${currentSystem} is not registered in ALLOWED_SYSTEM_DEPS in scripts/check-architecture.mjs.`
    );
  }

  // Pure Core checks (zero browser/UI globals + zero float-second field names)
  if (currentSystem === 'core') {
    const bannedGlobals = /\b(window|document|HTMLVideoElement|HTMLCanvasElement|WebGL2RenderingContext|AudioContext|ipcRenderer)\b/;
    const gm = content.match(bannedGlobals);
    if (gm) {
      errors.push(`[IMPURE-CORE] ${rel} references impure runtime global "${gm[1]}". Keep src/systems/core 100% pure.`);
    }
    const floatTimeField = /\b\w+(?:Sec|Seconds)\s*\??\s*:\s*number\b/;
    const fm = content.match(floatTimeField);
    if (fm) {
      errors.push(
        `[FLOAT-TIME-BAN] ${rel} declares "${fm[0].trim()}". Use exact integer Ticks (src/contracts/time.ts), never float seconds.`
      );
    }
  }

  for (const spec of imports) {
    const target = resolveImportTarget(absFile, spec);

    // Renderer must never import Node/Electron modules directly
    if (inSrc && target.external) {
      const bannedRendererPkgs = new Set(['electron', 'fs', 'node:fs', 'child_process', 'node:child_process', 'os', 'node:os']);
      if (bannedRendererPkgs.has(spec)) {
        errors.push(`[CRASH-FIREWALL] Renderer file ${rel} imports "${spec}" directly. Use window.yedpBridge IPC contract.`);
      }
      if ((inContracts || currentSystem === 'core' || currentSystem === 'color-grade') && (spec === 'react' || spec === 'react-dom' || spec.startsWith('react/'))) {
        errors.push(`[PURE-LAYER] ${rel} must stay framework-agnostic and cannot import "${spec}".`);
      }
      continue;
    }

    if (target.external) continue;
    const targetRel = target.rel;

    // Renderer cannot reach into electron/
    if (inSrc && targetRel.startsWith('electron/')) {
      errors.push(`[CRASH-FIREWALL] ${rel} imports "${spec}" inside electron/. Share types via src/contracts/ instead.`);
    }

    // Contracts cannot import from anywhere outside src/contracts/
    if (inContracts && !targetRel.startsWith('src/contracts')) {
      errors.push(`[CONTRACTS-PURITY] ${rel} imports "${spec}" (${targetRel}). src/contracts/ must have zero upward dependencies.`);
    }

    // Core & Color-Grade cannot import from shared UI, app-shell, or other systems
    if ((currentSystem === 'core' || currentSystem === 'color-grade') && !targetRel.startsWith(`src/systems/${currentSystem}`) && !targetRel.startsWith('src/contracts')) {
      errors.push(`[PURE-SYSTEM] ${rel} imports "${spec}" (${targetRel}). ${currentSystem} may only import from src/contracts/.`);
    }

    // Cross-system import checks
    const targetSysMatch = targetRel.match(/^src\/systems\/([^/]+)(?:\/(.*))?$/);
    if (currentSystem && targetSysMatch) {
      const targetSystem = targetSysMatch[1];
      const subPath = targetSysMatch[2] || '';

      if (targetSystem !== currentSystem) {
        const allowed = ALLOWED_SYSTEM_DEPS[currentSystem];
        if (allowed && !allowed.has(targetSystem)) {
          errors.push(
            `[SYSTEM-ISOLATION] ${rel} (${currentSystem}) cannot import from system "${targetSystem}" (${spec}). Dispatch via core or check ARCHITECTURE.md.`
          );
        } else if (subPath !== '' && subPath !== 'index' && subPath !== 'index.ts' && subPath !== 'index.tsx') {
          errors.push(
            `[DEEP-IMPORT-BAN] ${rel} deep-imports "${spec}" inside system "${targetSystem}". Import only from its public barrel "../${targetSystem}".`
          );
        }
      }
    }

    // Systems must never import upward from app-shell
    if (currentSystem && targetRel.startsWith('src/app-shell')) {
      errors.push(`[UPWARD-IMPORT] System file ${rel} cannot import upward from src/app-shell (${spec}).`);
    }
  }
}

checkLedgers();
const files = [...walkFiles(path.join(ROOT, 'src')), ...walkFiles(path.join(ROOT, 'electron'))];

for (const abs of files) {
  const rel = relPath(abs);
  const content = fs.readFileSync(abs, 'utf-8');
  checkFileLines(rel, content);
  checkBoundaries(abs, rel, content);
}

console.log(`Checked ${files.length} source file(s) against YEDP Edit architecture guardrails.`);

if (warnings.length > 0) {
  console.warn(`\nWarnings (${warnings.length}):`);
  for (const w of warnings) console.warn(`  ⚠ ${w}`);
}

if (errors.length > 0) {
  console.error(`\nArchitecture Violations (${errors.length}):`);
  for (const e of errors) console.error(`  ✖ ${e}`);
  process.exit(1);
}

console.log('✓ All architecture, line-count, purity, and ledger checks passed.');
