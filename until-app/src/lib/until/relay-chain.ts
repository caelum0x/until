// The chain through our relay. It pays the gas and can never change what was signed; every answer is checked again on this device.
import type { CallName } from './abi.ts';
import type { ChainClient, ClerkState, Health, SealView, ShownSeal, SignerState, TxResult, TxStatus } from './adapter.ts';
import { chainErrorFrom } from './adapter.ts';
import { ChainError } from './sealbook.ts';
import { OUR_CONTRACT, XLAYER_MAINNET, type ChainConfig } from './config.ts';
import { ChainReader } from './reader.ts';

const PATIENCE = 90_000; // a block of X Layer takes about a second; after this somebody should look
const FIRST_PATIENCE = 8_000; // how long a message that never arrived is sent again
const lost = (e: unknown) => e instanceof ChainError && e.code === 'unreachable';
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const rest = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface Sent { tx: string | null; state?: string; sealId?: string | number | null; signerId?: string | null; block?: number | null; at?: number | null; error?: string; message?: string }

export class RelayChain implements ChainClient {
  readonly mode = 'relay' as const;
  private base: string;
  private known: Promise<ChainConfig> | null = null;
  private reader: ChainReader | null = null;

  constructor(base = '') {
    this.base = base.replace(/\/$/, '');
  }

  private async ask<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.base + path, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      throw chainErrorFrom(0, { error: 'unreachable', message: 'cannot reach the relay', hint: 'check the connection; the letter is still here' });
    }
    const text = await res.text();
    let said: unknown;
    try { said = text ? JSON.parse(text) : null; } catch { said = { message: text.slice(0, 200) }; }
    if (!res.ok) throw chainErrorFrom(res.status, said);
    return said as T;
  }

  health(): Promise<Health> {
    return this.ask<Health>('/v1/health');
  }

  config(): Promise<ChainConfig> {
    this.known ??= this.health().then((h) => {
      if (typeof h.chainId !== 'number' || typeof h.contract !== 'string') throw new ChainError('bad-args', 'the relay does not say which contract it serves');
      const real = h.standin === false;
      if (real && OUR_CONTRACT && h.contract.toLowerCase() !== OUR_CONTRACT) throw new ChainError('other-answer', 'our server names another contract than this page was made for');
      return { chainId: h.chainId, contract: h.contract, standin: !real, name: real ? XLAYER_MAINNET.name : 'practice relay' };
    }).catch((e) => {
      this.known = null;
      // We are gone, the chain is not: whoever has this page and a proof can still ask.
      if (OUR_CONTRACT && lost(e)) return { chainId: XLAYER_MAINNET.chainId, contract: OUR_CONTRACT, standin: false, name: XLAYER_MAINNET.name };
      throw e;
    });
    return this.known;
  }

  /** The chain itself, asked by this browser with nobody between. null on the practice relay, whose book only we have. */
  async direct(): Promise<ChainReader | null> {
    const c = await this.config();
    if (c.standin || c.chainId !== XLAYER_MAINNET.chainId) return null;
    return (this.reader ??= new ChainReader(XLAYER_MAINNET.rpc, c.contract, { tries: 2, patience: 8_000 }));
  }

  /**
   * Sends and waits until it stands in a block. The same signed message may be asked for as often as one likes: it is sent once.
   * So a train in a tunnel is no failure: the message may have arrived, and it is asked for again until the answer is there.
   */
  async send(call: CallName, args: Record<string, unknown>): Promise<TxResult> {
    const start = Date.now();
    let got = null as Sent | null;
    for (let wait = 400; ; wait = Math.min(wait * 1.4, 2500)) {
      try {
        got = got?.tx ? { ...(await this.ask<Sent>(`/v1/tx/${got.tx}`)), tx: got.tx } : await this.ask<Sent>('/v1/send', { call, args });
        if (settled(got.state)) break;
      } catch (e) {
        if (!lost(e) || (!got && (offline() || Date.now() - start > FIRST_PATIENCE))) throw e;
      }
      if (Date.now() - start > PATIENCE) throw new ChainError('limit', 'the chain is taking long', 'the message was sent; ask again in a minute');
      await rest(wait);
    }
    if (got.state === 'failed') throw chainErrorFrom(400, { error: got.error, message: got.message ?? 'the chain refused it' });
    return { tx: got.tx ?? '', sealId: got.sealId == null ? null : String(got.sealId), signerId: got.signerId ?? null, block: got.block ?? undefined, at: got.at ?? undefined };
  }

  async tx(hash: string): Promise<TxStatus> {
    const t = await this.ask<Sent>(`/v1/tx/${encodeURIComponent(hash)}`);
    return { state: t.state === 'failed' ? 'failed' : settled(t.state) ? 'done' : 'pending', sealId: t.sealId == null ? null : String(t.sealId), block: t.block ?? undefined, error: t.error };
  }

  async check(sealId: string, leaf: string, path: string[]): Promise<number> {
    return (await this.ask<{ state: number }>('/v1/check', { sealId, leaf, path })).state;
  }

  signer(signerId: string): Promise<SignerState | null> {
    return this.ask<SignerState | null>(`/v1/signer/${encodeURIComponent(signerId)}`);
  }

  clerk(signerId: string, clerkPkHash: string): Promise<ClerkState | null> {
    return this.ask<ClerkState | null>(`/v1/office/clerk/${encodeURIComponent(signerId)}/${encodeURIComponent(clerkPkHash)}`);
  }

  list(before: number, limit: number): Promise<{ items: ShownSeal[]; total: number }> {
    return this.ask(`/v1/seals?before=${before}&limit=${limit}`);
  }

  getSeal(sealId: string): Promise<SealView | null> {
    return this.ask<SealView>(`/v1/seal/${encodeURIComponent(sealId)}`).catch((e) => {
      if (e instanceof ChainError && e.code === 'not-found') return null;
      throw e;
    });
  }
}

/** The practice relay answers at once and says "done" or nothing; the real one says queued, pending, confirmed or failed. */
function settled(state?: string): boolean {
  return state === undefined || state === 'done' || state === 'confirmed' || state === 'failed';
}
