#!/usr/bin/env node
/**
 * Antigravity Stop Hook Wrapper for YEDP Edit Architecture Guardrails.
 * Reads Stop event payload from stdin; runs check-architecture.mjs only on normal turn completion.
 * Prevents an AI agent from finishing a turn with >350-line files or cross-system boundary leaks.
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const checkScript = path.resolve(path.dirname(__filename), 'check-architecture.mjs');

let raw = '';
process.stdin.setEncoding('utf-8');
process.stdin.on('data', (chunk) => {
  raw += chunk;
});

process.stdin.on('end', () => {
  try {
    const payload = raw.trim() ? JSON.parse(raw) : {};
    // Avoid infinite loops: only gate normal completions that haven't already forced continuation
    if (payload.continuationActive || (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL')) {
      process.stdout.write(JSON.stringify({ decision: 'allow' }));
      return;
    }

    const res = spawnSync(process.execPath, [checkScript], { encoding: 'utf-8' });
    if (res.status !== 0) {
      const details = (res.stderr || res.stdout || 'Architecture check failed').trim();
      process.stdout.write(
        JSON.stringify({
          decision: 'continue',
          reason: `Mechanical Architecture Guardrail failed! Fix these violations before finishing:\n${details}`
        })
      );
      return;
    }

    process.stdout.write(JSON.stringify({ decision: 'allow' }));
  } catch {
    process.stdout.write(JSON.stringify({ decision: 'allow' }));
  }
});
