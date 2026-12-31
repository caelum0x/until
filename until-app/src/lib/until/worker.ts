// Off the main thread: keys and signatures take hundreds of milliseconds, the paper must not stutter meanwhile.
import { JOBS, type JobName } from './jobs.ts';

export type Ask = { id: number; job: JobName; args: unknown[] };
export type Answer = { id: number; value: unknown } | { id: number; error: string };

const post = (answer: Answer) => (self as unknown as { postMessage(m: Answer): void }).postMessage(answer);

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  try {
    const run = JOBS[data.job] as (...args: unknown[]) => unknown;
    post({ id: data.id, value: run(...data.args) });
  } catch (e) {
    post({ id: data.id, error: e instanceof Error ? e.message : String(e) });
  }
};
