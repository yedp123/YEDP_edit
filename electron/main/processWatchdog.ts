import { ChildProcess, execFile } from 'node:child_process';

function forceKillProcessTree(proc: ChildProcess): void {
  const pid = proc.pid;
  try {
    proc.kill('SIGKILL');
  } catch {
    // ignore if already exited
  }

  if (process.platform === 'win32' && pid !== undefined && pid > 0) {
    try {
      execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => {
        // ignore errors if process already exited
      });
    } catch {
      // ignore
    }
  }
}

const MAX_CANCELLED_HISTORY = 256;

/**
 * Tracks every spawned sidecar ChildProcess keyed by `jobId` so concurrent
 * background jobs never collide and Windows never retains zombie file locks.
 */
export class ProcessWatchdog {
  private readonly jobs = new Map<string, Set<ChildProcess>>();
  private readonly cancelledJobs = new Set<string>();

  register(jobId: string, proc: ChildProcess): void {
    if (this.cancelledJobs.has(jobId)) {
      forceKillProcessTree(proc);
      return;
    }
    let set = this.jobs.get(jobId);
    if (!set) {
      set = new Set<ChildProcess>();
      this.jobs.set(jobId, set);
    }
    set.add(proc);

    const cleanup = (): void => {
      const current = this.jobs.get(jobId);
      if (!current) return;
      current.delete(proc);
      if (current.size === 0) {
        this.jobs.delete(jobId);
      }
    };

    proc.once('close', cleanup);
    proc.once('error', cleanup);
  }

  isCancelled(jobId: string): boolean {
    return this.cancelledJobs.has(jobId);
  }

  clearCancelled(jobId: string): void {
    this.cancelledJobs.delete(jobId);
  }

  killJob(jobId: string): boolean {
    if (this.cancelledJobs.size >= MAX_CANCELLED_HISTORY) {
      const oldest = this.cancelledJobs.values().next().value;
      if (oldest !== undefined) this.cancelledJobs.delete(oldest);
    }
    this.cancelledJobs.add(jobId);
    const procs = this.jobs.get(jobId);
    if (!procs || procs.size === 0) return false;

    for (const proc of Array.from(procs)) {
      forceKillProcessTree(proc);
    }
    this.jobs.delete(jobId);
    return true;
  }

  killAll(): void {
    for (const [jobId, procs] of Array.from(this.jobs.entries())) {
      this.cancelledJobs.add(jobId);
      for (const proc of Array.from(procs)) {
        forceKillProcessTree(proc);
      }
    }
    this.jobs.clear();
  }

  killJobsMatching(pattern: RegExp): number {
    let killed = 0;
    for (const jobId of Array.from(this.jobs.keys())) {
      if (pattern.test(jobId) && this.killJob(jobId)) {
        killed += 1;
      }
    }
    return killed;
  }

  hasJob(jobId: string): boolean {
    const procs = this.jobs.get(jobId);
    return Boolean(procs && procs.size > 0);
  }

  getActiveJobCount(): number {
    return this.jobs.size;
  }
}

export const processWatchdog = new ProcessWatchdog();
