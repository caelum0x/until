// What is sealed when somebody seals their work: one line that names a commit, and if there is one, a contract.
// The line is the document. Its keys stand in one order, so the same facts always give the same fingerprint.

export interface WorkRecord {
  v: 1; kind: 'work';
  /** github.com/owner/name */
  repo: string; commit: string; tree: string;
  /** What git says. Whoever makes a commit can type this date. */
  committed: string;
  contract: string | null; codehash: string | null; block: number | null;
  readAt: string;
}

const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const moment = (v: unknown): v is string => typeof v === 'string' && MOMENT.test(v) && !Number.isNaN(Date.parse(v));
const like = (v: unknown, re: RegExp): v is string => typeof v === 'string' && re.test(v);
export const REPO = /^github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const GIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function recordLine(r: WorkRecord): string {
  const { v, kind, repo, commit, tree, committed, contract, codehash, block, readAt } = r;
  return JSON.stringify({ v, kind, repo, commit, tree, committed, contract, codehash, block, readAt });
}

/** Strict: a line that is written in any other way is not a record. */
export function parseRecord(line: unknown): WorkRecord {
  if (typeof line !== 'string' || line.length > 1000) throw new Error('a record is one short line');
  let r: WorkRecord;
  try { r = JSON.parse(line) as WorkRecord; } catch { throw new Error('the record is not JSON'); }
  const plain = r && r.v === 1 && r.kind === 'work' && like(r.repo, REPO) && like(r.commit, GIT) && like(r.tree, GIT) && moment(r.committed) && moment(r.readAt);
  const none = plain && r.contract === null && r.codehash === null && r.block === null;
  const one = plain && like(r.contract, /^0x[0-9a-f]{40}$/) && like(r.codehash, /^0x[0-9a-f]{64}$/) && Number.isSafeInteger(r.block) && r.block! >= 0;
  if (!none && !one) throw new Error('the record has a field that does not belong there');
  if (recordLine(r) !== line) throw new Error('the record is not written the one way it is written');
  return r;
}
