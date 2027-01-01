// The shape both chain clients share: our local stand-in and the HTTP relay.
import type { CallName } from './abi.ts';
import type { ChainConfig } from './config.ts';
import type { ChainReader } from './reader.ts';
import type { SealRecord, SignerRecord, TxRecord } from './sealbook.ts';
import { ChainError, type ChainErrorCode } from './sealbook.ts';

export interface TxResult {
  tx: string;
  sealId?: string | null;
  signerId?: string | null;
  block?: number;
  at?: number;
}

export interface TxStatus {
  state: 'done' | 'failed' | 'pending';
  sealId?: string | null;
  block?: number;
  error?: string;
}

export interface SealView {
  /** ours, test and tx are said by our server only */
  seal: SealRecord & { ours?: boolean; test?: boolean; tx?: string | null };
  signer: (Pick<SignerRecord, 'signerId' | 'name' | 'classYear' | 'tokenId'> & { paperPk?: string }) | null;
}

/** What the wall shows of a seal: never a text, a key or a signature. */
export interface ShownSeal {
  id: string; signerId: string; root: string; sealedAt: number; validUntil: number;
  count: number; kind: number; forLife: boolean; revoked: boolean;
  /** given by the sealer, not signed */
  name: string;
  /** Said by our server only: made by us, made by a visitor trying an attack, and the transaction on X Layer. */
  ours?: boolean; test?: boolean; tx?: string | null;
}

/** What the chain knows of a signer: the number the next message must carry, and how often the key was replaced. */
export interface SignerState {
  nonce: string;
  epoch: number;
  dailyPkHash: string;
}

/** What the chain knows of a clerk. An older epoch than the office's means its key was changed since. */
export interface ClerkState {
  until: number;
  maxDocuments: number;
  usedDocuments: number;
  active: boolean;
  epoch: number;
}

export interface Health {
  left_today: number;
  balance_ok: boolean;
  standin?: boolean;
  chainId?: number;
  contract?: string;
  /** Only our server says these, from its own settings. */
  relay?: string;
  /** the wallet that sends, and pays nothing: X Layer takes no gas from it */
  sender?: string;
  source?: string;
  seals?: number;
}

export interface ChainClient {
  readonly mode: 'standin' | 'relay';
  config(): Promise<ChainConfig>;
  /** Reads the chain without us; null where only we have the book. */
  direct?(): Promise<ChainReader | null>;
  send(call: CallName, args: Record<string, unknown>): Promise<TxResult>;
  tx(hash: string): Promise<TxStatus>;
  check(sealId: string, leaf: string, path: string[]): Promise<number>;
  getSeal(sealId: string): Promise<SealView | null>;
  /** null: not enrolled yet */
  signer(signerId: string): Promise<SignerState | null>;
  /** null: never appointed */
  clerk(signerId: string, clerkPkHash: string): Promise<ClerkState | null>;
  health(): Promise<Health>;
  /** Newest first; `before` is a seal number, 0 for the newest. */
  list(before: number, limit: number): Promise<{ items: ShownSeal[]; total: number; ours?: number }>;
}

export interface StateStore {
  load(): Promise<unknown | null>;
  save(state: unknown): Promise<void>;
  /** Runs `go` while no other tab reads or writes the state; without it there is only one tab. */
  alone?<T>(go: () => Promise<T>): Promise<T>;
}

export class MemoryStore implements StateStore {
  private value: unknown | null;
  constructor(initial: unknown | null = null) { this.value = initial; }
  async load(): Promise<unknown | null> { return this.value; }
  async save(state: unknown): Promise<void> { this.value = structuredClone(state); }
}

const KNOWN_ERRORS: ChainErrorCode[] = [
  'bad-args', 'replay', 'nonce-used', 'not-enrolled', 'already-enrolled',
  'unauthorized-key', 'invalid-signature', 'clerk-expired', 'clerk-limit',
  'not-found', 'not-owner', 'valid-until-past', 'limit', 'nonce', 'epoch', 'needs-paper', 'already-revoked',
  'unreachable', 'other-answer',
];

export function chainErrorFrom(status: number, body: unknown): ChainError {
  const o = (body && typeof body === 'object' ? body : {}) as { error?: string; message?: string; hint?: string; code?: string };
  const code = (o.code ?? o.error ?? '') as ChainErrorCode;
  if (KNOWN_ERRORS.includes(code)) {
    return new ChainError(code, o.message ?? code, o.hint ?? '');
  }
  if (status === 429) return new ChainError('limit', o.message ?? 'rate limit reached', o.hint ?? 'try again in an hour');
  return new ChainError((code || 'bad-args') as ChainErrorCode, o.message ?? `request failed (${status})`, o.hint ?? '');
}

export function errorToJson(e: unknown): { error: string; message: string; hint: string } {
  if (e instanceof ChainError) return { error: e.code, message: e.message, hint: e.hint };
  if (e instanceof Error) return { error: 'bad-args', message: e.message, hint: '' };
  return { error: 'bad-args', message: 'unknown error', hint: '' };
}

export type TxRecordLite = Pick<TxRecord, 'hash' | 'call' | 'at' | 'block' | 'sealId' | 'signerId'>;
