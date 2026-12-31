// LocalChain: the stand-in. Real post-quantum signatures and contract rules, state kept
// on this device (or by the stand-in relay), clearly marked as not X Layer.
import type { CallName } from './abi.ts';
import type { ChainClient, ClerkState, Health, SealView, ShownSeal, SignerState, StateStore, TxResult, TxStatus } from './adapter.ts';
import { keccakHex } from './hash.ts';
import { fromHex0x } from './bytes.ts';
import { ChainError, SealBook, emptyState, type BookState } from './sealbook.ts';
import { STANDIN_CHAIN, type ChainConfig } from './config.ts';

export class LocalChain implements ChainClient {
  readonly mode = 'standin' as const;
  private queue: Promise<unknown> = Promise.resolve();
  private cfg: ChainConfig;
  private now: () => number;
  private store: StateStore;

  constructor(
    store: StateStore,
    config: ChainConfig = STANDIN_CHAIN,
    now: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    this.store = store;
    this.cfg = config;
    this.now = now;
  }

  /** The book as it stands now: another tab may have written in it since. */
  private async open(): Promise<SealBook> {
    const stored = await this.store.load() as BookState | null;
    return new SealBook(stored && stored.v === 2 ? stored : emptyState(this.cfg), this.now);
  }

  private run<T>(fn: (book: SealBook) => T | Promise<T>): Promise<T> {
    const write = async () => {
      const book = await this.open(), out = await fn(book);
      await this.store.save(book.state);
      return out;
    };
    const next = this.queue.then(() => (this.store.alone ? this.store.alone(write) : write()));
    this.queue = next.catch(() => undefined);
    return next;
  }

  async config(): Promise<ChainConfig> {
    return this.cfg;
  }

  send(call: CallName, args: Record<string, unknown>): Promise<TxResult> {
    return this.run((book) => {
      const tx = book.execute(call, args);
      return { tx: tx.hash, sealId: tx.sealId, signerId: tx.signerId, block: tx.block, at: tx.at };
    });
  }

  async tx(hash: string): Promise<TxStatus> {
    const rec = (await this.open()).state.txs[hash];
    if (!rec) return { state: 'pending' };
    return { state: rec.status, sealId: rec.sealId, block: rec.block };
  }

  async check(sealId: string, leaf: string, path: string[]): Promise<number> {
    return (await this.open()).check(sealId, leaf, path);
  }

  async getSeal(sealId: string): Promise<SealView | null> {
    const book = await this.open(), seal = book.getSeal(sealId);
    if (!seal) return null;
    const s = book.getSigner(seal.signerId);
    return { seal, signer: s ? { signerId: s.signerId, name: s.name, classYear: s.classYear, tokenId: s.tokenId, paperPk: s.paperPk } : null };
  }

  async list(before: number, limit: number): Promise<{ items: ShownSeal[]; total: number }> {
    const book = await this.open(), all = Object.values(book.state.seals).sort((a, b) => Number(b.id) - Number(a.id));
    const items = all.filter((s) => !before || Number(s.id) < before).slice(0, limit)
      .map(({ id, signerId, root, sealedAt, validUntil, count, kind, forLife, revoked }) =>
        ({ id, signerId, root, sealedAt, validUntil, count, kind, forLife, revoked, name: book.getSigner(signerId)?.name ?? '' }));
    return { items, total: all.length };
  }

  async signer(signerId: string): Promise<SignerState | null> {
    const s = (await this.open()).getSigner(signerId);
    return s && { nonce: s.nonce, epoch: s.epoch, dailyPkHash: keccakHex(fromHex0x(s.dailyPk)) };
  }

  async clerk(signerId: string, clerkPkHash: string): Promise<ClerkState | null> {
    const c = (await this.open()).getClerk(signerId, clerkPkHash);
    return c && { until: c.until, maxDocuments: c.maxDocuments, usedDocuments: c.usedDocuments, active: c.dismissedAt === null, epoch: c.epoch };
  }

  async health(): Promise<Health> {
    return {
      left_today: 1000,
      balance_ok: true,
      standin: true,
      chainId: this.cfg.chainId,
      contract: this.cfg.contract,
    };
  }

  async snapshot(): Promise<BookState> {
    return structuredClone((await this.open()).state);
  }
}

export { ChainError };
