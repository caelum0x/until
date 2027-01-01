// Reads a public repository from the visitor's own browser. Our server never hears which one until it is sealed.
import { keccak } from '../until/hash.ts';
import { fromHex0x, toHex } from '../until/bytes.ts';
import { XLAYER_MAINNET } from '../until/config.ts';
import type { WorkRecord } from './record.ts';

export type Trouble = 'address' | 'missing' | 'empty' | 'limit' | 'offline' | 'contract' | 'no-code' | 'chain';
export class WorkTrouble extends Error {
  readonly why: Trouble; readonly until?: number;
  constructor(why: Trouble, until?: number) { super(why); this.why = why; this.until = until; }
}

const WAIT = 15_000, API = 'https://api.github.com/repos/';
export interface Target { owner: string; name: string; ref: string }

/** Takes what people really paste: an address with or without https, .git at the end, a branch or one commit. */
export function parseTarget(said: string): Target {
  const m = /^(?:git@github\.com:|(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/(?:tree|commit|commits)\/([^?#\s]{1,200}?))?(?:\/)?(?:[?#].*)?$/.exec(said.trim());
  if (!m || m[2] === '.' || m[2] === '..') throw new WorkTrouble('address');
  return { owner: m[1], name: m[2], ref: m[3] ? decodeURIComponent(m[3]) : '' };
}

async function ask(path: string): Promise<unknown> {
  let res: Response;
  try { res = await fetch(API + path, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(WAIT) }); } catch { throw new WorkTrouble('offline'); }
  if (res.ok) return res.json();
  if (res.status === 409) throw new WorkTrouble('empty');
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) throw new WorkTrouble('limit', Number(res.headers.get('x-ratelimit-reset')) || undefined);
  if (res.status === 404 || res.status === 422 || res.status === 451) throw new WorkTrouble('missing');
  throw new WorkTrouble('offline');
}

interface GitCommit { sha: string; commit: { message: string; tree: { sha: string }; committer: { date: string } | null; author: { date: string } | null } }
const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

async function codeAt(contract: string): Promise<{ codehash: string; block: number }> {
  const rpc = async (method: string, params: unknown[]) => {
    const res = await fetch(XLAYER_MAINNET.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(WAIT), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const said = await res.json() as { result?: string };
    if (typeof said.result !== 'string') throw new Error(method);
    return said.result;
  };
  let code: string, block: string;
  try { block = await rpc('eth_blockNumber', []); code = await rpc('eth_getCode', [contract, block]); } catch { throw new WorkTrouble('chain'); }
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(code)) throw new WorkTrouble('no-code');
  return { codehash: toHex(keccak(fromHex0x(code))), block: Number(block) };
}

export interface Work { record: WorkRecord; message: string }

export async function readWork(said: string, contractSaid: string): Promise<Work> {
  const { owner, name, ref } = parseTarget(said), contract = contractSaid.trim().toLowerCase();
  if (contract && !/^0x[0-9a-f]{40}$/.test(contract)) throw new WorkTrouble('contract');
  const [list, code] = await Promise.all([
    ask(`${owner}/${name}/commits?per_page=1${ref ? `&sha=${encodeURIComponent(ref)}` : ''}`) as Promise<GitCommit[]>,
    contract ? codeAt(contract) : null,
  ]);
  const c = list[0], date = c?.commit.committer?.date ?? c?.commit.author?.date;
  if (!c || !date) throw new WorkTrouble('empty');
  return {
    message: c.commit.message.split('\n')[0].slice(0, 160),
    record: { v: 1, kind: 'work', repo: `github.com/${owner}/${name}`, commit: c.sha, tree: c.commit.tree.sha, committed: new Date(date).toISOString().replace(/\.\d+Z$/, 'Z'), contract: contract || null, codehash: code?.codehash ?? null, block: code?.block ?? null, readAt: now() },
  };
}

/** Does GitHub show this commit today, with the same content? An answer that did not come is not a no. */
export async function stillThere(r: WorkRecord): Promise<'same' | 'gone' | 'silent'> {
  try {
    const c = await ask(`${r.repo.slice('github.com/'.length)}/commits/${r.commit}`) as GitCommit;
    return c.sha === r.commit && c.commit.tree.sha === r.tree ? 'same' : 'gone';
  } catch (e) { return e instanceof WorkTrouble && e.why === 'missing' ? 'gone' : 'silent'; }
}

/** True when a file .until-key in exactly this commit holds the signer's key code: then the repository itself names the key. */
export async function namesKey(r: WorkRecord, code: string): Promise<boolean> {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${r.repo.slice('github.com/'.length)}/${r.commit}/.until-key`, { signal: AbortSignal.timeout(WAIT) });
    return res.ok && (await res.text()).slice(0, 500).split(/\s+/).includes(code);
  } catch { return false; }
}
