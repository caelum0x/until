// Asks the worker; does the work here when a worker cannot be had (old browser, blocked script, Node).
import { JOBS, type JobName, type Jobs } from './jobs.ts';
import type { Answer, Ask } from './worker.ts';

interface Waiting { resolve: (v: unknown) => void; reject: (e: Error) => void; here: () => unknown }

const waiting = new Map<number, Waiting>();
let worker: Worker | null | undefined; // undefined: not tried yet
let last = 0;

const runHere = (job: JobName, args: unknown[]) => (JOBS[job] as (...a: unknown[]) => unknown)(...args);

/** The worker died or never loaded: what was asked of it is done here, and nothing is asked of it again. */
function giveUp() {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) {
    try { w.resolve(w.here()); } catch (e) { w.reject(e as Error); }
  }
  waiting.clear();
}

function start(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    const made = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    made.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = waiting.get(data.id);
      if (!w) return;
      waiting.delete(data.id);
      if ('error' in data) w.reject(new Error(data.error));
      else w.resolve(data.value);
    };
    made.onerror = made.onmessageerror = giveUp;
    return made;
  } catch (e) {
    console.warn('no worker', e);
    return null;
  }
}

export function inBackground<K extends JobName>(job: K, ...args: Parameters<Jobs[K]>): Promise<ReturnType<Jobs[K]>> {
  if (worker === undefined) worker = start();
  const to = worker;
  if (!to) return new Promise((resolve) => resolve(runHere(job, args) as ReturnType<Jobs[K]>));
  return new Promise((resolve, reject) => {
    const id = ++last;
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, here: () => runHere(job, args) });
    to.postMessage({ id, job, args } satisfies Ask);
  });
}

/** sha256 of a paper of any size without holding the page: the browser's own, or the worker where there is none (a page without https). */
export async function sha256Of(bytes: Uint8Array): Promise<Uint8Array> {
  const own = globalThis.crypto?.subtle;
  return own ? new Uint8Array(await own.digest('SHA-256', bytes as BufferSource)) : inBackground('sha256', bytes);
}
