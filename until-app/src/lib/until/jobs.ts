// Key making and signing, as one table: the worker runs it, and the page runs the very same where there are no workers.
import { sha256 } from './hash.ts';
import { newDailyKey, newSigner, paperFromWords, signDailyWithKey, signPaperWithKey } from './signer.ts';

export const JOBS = {
  newSigner,
  newDailyKey,
  paperFromWords,
  signDaily: signDailyWithKey,
  signPaper: signPaperWithKey,
  sha256,
};
export type Jobs = typeof JOBS;
export type JobName = keyof Jobs;
