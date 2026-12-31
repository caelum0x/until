// Picks the chain client once: the HTTP relay when the page is served by one,
// otherwise the local stand-in chain (real signatures, records in IndexedDB).
import type { ChainClient } from './until/adapter.ts';
import { LocalChain } from './until/local-chain.ts';
import { RelayChain } from './until/relay-chain.ts';
import { ChainError } from './until/sealbook.ts';
import { ChainStateStore } from './store/repo.ts';

let cached: Promise<ChainClient> | null = null;
const PATIENCE = 20_000;

/**
 * Is there a server of ours behind this page? Only an answer says no. A slow train, a server in trouble or a relay that
 * is down say nothing: then the letter waits, it is never sealed in a practice book without a word.
 */
async function servedByRelay(): Promise<boolean> {
  if (typeof location === 'undefined' || !/^https?:/.test(location.protocol)) return false;
  let res: Response;
  try {
    res = await fetch('/v1/health', { signal: AbortSignal.timeout(PATIENCE), headers: { accept: 'application/json' } });
  } catch {
    throw new ChainError('unreachable', 'our server does not answer', 'check the connection');
  }
  if ((res.headers.get('content-type') ?? '').includes('json')) return true; // ours, even when it says that something is wrong
  if (res.ok || res.status === 404) return false; // a plain web host: it knows no such address, or shows the page itself
  throw new ChainError('unreachable', `our server does not answer (${res.status})`, 'try again in a minute');
}

async function detect(): Promise<ChainClient> {
  return (await servedByRelay()) ? new RelayChain('') : new LocalChain(new ChainStateStore());
}

export function getChain(): Promise<ChainClient> {
  cached ??= detect().catch((e) => { cached = null; throw e; });
  return cached;
}
