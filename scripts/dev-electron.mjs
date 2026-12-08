#!/usr/bin/env node
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEV_URL = 'http://localhost:5173';
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function runCommand(cmd, args, extraEnv = {}) {
  return spawn(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
}

function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const probe = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(probe, 200);
      });
    };
    probe();
  });
}

async function main() {
  const buildProc = runCommand(npmCmd, ['run', 'build:electron']);
  const buildCode = await new Promise((resolve) => buildProc.on('exit', resolve));
  if (buildCode !== 0) {
    process.exit(buildCode ?? 1);
  }

  const viteProc = runCommand(npmCmd, ['run', 'dev:vite']);
  const cleanup = () => {
    if (!viteProc.killed) viteProc.kill();
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  await waitForServer(DEV_URL);

  const electronBin = path.join(ROOT, 'node_modules', '.bin', isWin ? 'electron.cmd' : 'electron');
  const electronProc = runCommand(electronBin, ['.'], { VITE_DEV_SERVER_URL: DEV_URL });

  electronProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
