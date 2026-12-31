// The practice book: SealBook.sol rule by rule, with real post-quantum checks, on this device or in our practice relay.
// It accepts and refuses exactly what the contract does; scripts/agree.mjs runs both side by side.
import { digestOf, type CallName, isCallName } from './abi.ts';
import {
  verifyDaily, verifyPaper, signerIdOf,
  DAILY_PK_BYTES, PAPER_PK_BYTES, DAILY_SIG_BYTES, PAPER_SIG_BYTES,
} from './signer.ts';
import { keccak, maxDepth, verifyPath } from './hash.ts';
import { plainName } from './names.ts';
import { toHex, fromHex0x, clampInt, normalizeHex, parseUint, concatBytes, bigintToBytes32, utf8 } from './bytes.ts';
import type { ChainConfig } from './config.ts';
import { MAX_BATCH } from './config.ts';

export type ChainErrorCode =
  | 'bad-args' | 'replay' | 'nonce-used' | 'not-enrolled' | 'already-enrolled'
  | 'unauthorized-key' | 'invalid-signature' | 'clerk-expired' | 'clerk-limit'
  | 'not-found' | 'not-owner' | 'valid-until-past' | 'limit' | 'nonce' | 'epoch' | 'needs-paper' | 'already-revoked'
  | 'unreachable' | 'other-answer';

export class ChainError extends Error {
  code: ChainErrorCode;
  hint: string;
  constructor(code: ChainErrorCode, message: string, hint = '') {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

export interface SignerRecord {
  signerId: string;
  dailyPk: string;
  paperPk: string;
  name: string;
  enrolledAt: number;
  /** The number the next message must carry. */
  nonce: string;
  /** How often the daily key was replaced. Clerks of an older epoch are out. */
  epoch: number;
  sealCount: number;
  classYear: number;
  tokenId: string;
  boundAddress: string | null;
}

export interface SealRecord {
  id: string;
  signerId: string;
  root: string;
  sealedAt: number;
  validUntil: number;
  count: number;
  kind: number;
  forLife: boolean;
  revoked: boolean;
  reasonHash: string | null;
  revokedAt: number | null;
  sealedBy: string; // the key that signed: the signer's or a clerk's
  dailySig: string;
  paperSig: string | null;
  nonce: string;
}

export interface ClerkRecord {
  key: string;
  signerId: string;
  clerkPk: string;
  clerkPkHash: string;
  until: number;
  maxDocuments: number;
  usedDocuments: number;
  appointedAt: number;
  dismissedAt: number | null;
  epoch: number;
}

export interface TxRecord {
  hash: string;
  call: CallName;
  digest: string;
  status: 'done';
  at: number;
  block: number;
  sealId: string | null;
  signerId: string | null;
  mode: 'standin' | 'relay';
}

export interface BookState {
  v: 2;
  config: ChainConfig;
  nextSealId: number;
  block: number;
  signers: Record<string, SignerRecord>;
  seals: Record<string, SealRecord>;
  clerks: Record<string, ClerkRecord>;
  txs: Record<string, TxRecord>;
}

export function emptyState(config: ChainConfig): BookState {
  return { v: 2, config, nextSealId: 1, block: 0, signers: {}, seals: {}, clerks: {}, txs: {} };
}

export function normalizeSealId(v: unknown): string {
  return parseUint(v, 'sealId').toString(10);
}

export function clerkKey(signerId: string, clerkPkHash: string): string {
  return `${signerId}:${clerkPkHash}`;
}

const low = (hex: string) => hex.toLowerCase();
const hashOf = (pkHex: string) => low(toHex(keccak(fromHex0x(pkHex))));

type Args = Record<string, unknown>;
interface Outcome { signerId: string; sealId?: string }

export class SealBook {
  state: BookState;
  private now: () => number;

  constructor(state: BookState, now: () => number = () => Math.floor(Date.now() / 1000)) {
    this.state = state;
    this.now = now;
  }

  private signer(signerId: unknown): SignerRecord {
    const s = this.state.signers[low(normalizeHex(signerId, 32))];
    if (!s) throw new ChainError('not-enrolled', 'this signer is not enrolled', 'enroll the signer first');
    return s;
  }

  private standing(sealId: unknown): SealRecord {
    const rec = this.state.seals[normalizeSealId(sealId)];
    if (!rec) throw new ChainError('not-found', 'no such seal');
    if (rec.revoked) throw new ChainError('already-revoked', 'this seal was already taken back');
    return rec;
  }

  private daily(s: SignerRecord, args: Args, digest: Uint8Array): void {
    const pk = low(normalizeHex(args.dailyPk, DAILY_PK_BYTES));
    if (pk !== s.dailyPk) throw new ChainError('unauthorized-key', 'this needs the daily key itself, not a clerk', 'sign it on the device of the office');
    if (!verifyDaily(fromHex0x(pk), digest, fromHex0x(String(args.dailySig), DAILY_SIG_BYTES))) {
      throw new ChainError('invalid-signature', 'the daily signature does not match the signer key', 'sign the call again on the device that holds the key');
    }
  }

  private paper(s: SignerRecord, args: Args, digest: Uint8Array): void {
    if (!verifyPaper(fromHex0x(s.paperPk, PAPER_PK_BYTES), digest, fromHex0x(String(args.paperSig), PAPER_SIG_BYTES))) {
      throw new ChainError('invalid-signature', 'the paper signature is not valid', 'use the 24 words');
    }
  }

  /** The daily key, or a clerk of this epoch with room for all documents of this seal. */
  private dailyOrClerk(s: SignerRecord, args: Args, digest: Uint8Array, documents: number): ClerkRecord | null {
    const pk = low(normalizeHex(args.dailyPk, DAILY_PK_BYTES));
    if (pk === s.dailyPk) { this.daily(s, args, digest); return null; }
    const clerk = this.state.clerks[clerkKey(s.signerId, hashOf(pk))];
    if (!clerk || clerk.dismissedAt !== null || clerk.epoch !== s.epoch) {
      throw new ChainError('unauthorized-key', 'this key does not belong to the signer or to a clerk who is in office', 'appoint this key or use the daily key');
    }
    if (this.now() > clerk.until) throw new ChainError('clerk-expired', 'this clerk appointment has ended', 'appoint the clerk again');
    if (documents > clerk.maxDocuments - clerk.usedDocuments) throw new ChainError('clerk-limit', 'this clerk would pass the document limit', 'send it from the office key');
    if (!verifyDaily(fromHex0x(pk), digest, fromHex0x(String(args.dailySig), DAILY_SIG_BYTES))) {
      throw new ChainError('invalid-signature', 'the clerk signature is not valid', 'sign the call again with the clerk key');
    }
    return clerk;
  }

  private turn(s: SignerRecord, nonce: unknown): string {
    const n = parseUint(nonce, 'nonce');
    if (n !== BigInt(s.nonce)) throw new ChainError('nonce', `the next number of this signer is ${s.nonce}, not ${n}`, 'read the number again and sign once more');
    s.nonce = String(n + 1n);
    return String(n);
  }

  // Everything that can refuse stands before the first change, so a refused call leaves nothing behind.
  private readonly calls: Record<CallName, (args: Args, digest: Uint8Array) => Outcome> = {
    enroll: (args, digest) => {
      const dailyPk = low(normalizeHex(args.dailyPk, DAILY_PK_BYTES)), paperPk = low(normalizeHex(args.paperPk, PAPER_PK_BYTES));
      if (/^0x0+$/.test(paperPk)) throw new ChainError('bad-args', 'the paper key is empty');
      const signerId = low(signerIdOf(fromHex0x(dailyPk), fromHex0x(paperPk)));
      if (this.state.signers[signerId]) throw new ChainError('already-enrolled', 'this signer is already enrolled', 'use the existing signer or make a new key');
      if (!verifyDaily(fromHex0x(dailyPk), digest, fromHex0x(String(args.dailySig), DAILY_SIG_BYTES))) {
        throw new ChainError('invalid-signature', 'the enroll signature is not valid', 'enroll signs with the daily key');
      }
      this.state.signers[signerId] = {
        signerId, dailyPk, paperPk, name: plainName(args.name), enrolledAt: this.now(),
        nonce: '0', epoch: 0, sealCount: 0, classYear: 0, tokenId: BigInt(signerId).toString(10), boundAddress: null,
      };
      return { signerId };
    },
    seal: (args, digest) => this.seal(args, digest, false),
    sealForLife: (args, digest) => this.seal(args, digest, true),
    rotate: (args, digest) => {
      const s = this.signer(args.signerId);
      const next = low(normalizeHex(args.newDailyPk, DAILY_PK_BYTES));
      if (next === s.dailyPk) throw new ChainError('bad-args', 'this is already the daily key');
      const epoch = clampInt(args.epoch, 0, 0xffffffff, 'epoch');
      if (epoch !== s.epoch) throw new ChainError('epoch', `this key was replaced ${s.epoch} times, the message says ${epoch}`, 'read the number again and sign once more');
      this.paper(s, args, digest);
      s.dailyPk = next;
      s.epoch += 1;
      return { signerId: s.signerId };
    },
    appoint: (args, digest) => {
      const s = this.signer(args.signerId);
      const clerkPk = low(normalizeHex(args.clerkPk, DAILY_PK_BYTES)), clerkPkHash = hashOf(clerkPk);
      const until = clampInt(args.until, 0, Number.MAX_SAFE_INTEGER, 'until');
      if (until <= this.now()) throw new ChainError('bad-args', 'the end of the appointment is in the past');
      const maxDocuments = clampInt(args.maxDocuments, 1, 0xffffffff, 'maxDocuments');
      if (clerkPk === s.dailyPk) throw new ChainError('bad-args', 'the office cannot be its own clerk');
      const key = clerkKey(s.signerId, clerkPkHash), old = this.state.clerks[key];
      this.daily(s, args, digest);
      if (old && old.dismissedAt === null && old.epoch === s.epoch) throw new ChainError('bad-args', 'this clerk is already in office', 'dismiss the clerk first');
      this.turn(s, args.nonce);
      this.state.clerks[key] = { key, signerId: s.signerId, clerkPk, clerkPkHash, until, maxDocuments, usedDocuments: 0, appointedAt: this.now(), dismissedAt: null, epoch: s.epoch };
      return { signerId: s.signerId };
    },
    dismiss: (args, digest) => {
      const s = this.signer(args.signerId);
      const clerk = this.state.clerks[clerkKey(s.signerId, hashOf(normalizeHex(args.clerkPk, DAILY_PK_BYTES)))];
      if (!clerk || clerk.dismissedAt !== null || clerk.epoch !== s.epoch) throw new ChainError('not-found', 'no such clerk in office');
      this.daily(s, args, digest);
      this.turn(s, args.nonce);
      clerk.dismissedAt = this.now();
      return { signerId: s.signerId };
    },
    revoke: (args, digest) => this.revoke(args, digest, false),
    revokeForLife: (args, digest) => this.revoke(args, digest, true),
    bind: (args, digest) => {
      const s = this.signer(args.signerId);
      if (s.sealCount === 0) throw new ChainError('bad-args', 'there is no token before the first seal');
      const to = low(normalizeHex(args.to, 20));
      if (/^0x0+$/.test(to)) throw new ChainError('bad-args', 'the address is empty');
      if (to === s.boundAddress) throw new ChainError('bad-args', 'the token is already there');
      this.daily(s, args, digest);
      this.turn(s, args.nonce);
      s.boundAddress = to;
      return { signerId: s.signerId };
    },
  };

  private seal(args: Args, digest: Uint8Array, forLife: boolean): Outcome {
    const s = this.signer(args.signerId), now = this.now();
    const root = low(normalizeHex(args.root, 32));
    if (/^0x0+$/.test(root)) throw new ChainError('bad-args', 'the root is empty');
    const count = clampInt(args.count, 1, MAX_BATCH, 'count'), kind = clampInt(args.kind, 0, 2, 'kind');
    if (kind !== 2 && count !== 1) throw new ChainError('bad-args', 'a letter or a document is one, only a batch is many');
    const validUntil = clampInt(args.validUntil, 0, Number.MAX_SAFE_INTEGER, 'validUntil');
    if (forLife && validUntil !== 0) throw new ChainError('bad-args', 'a seal for life has no end');
    if (validUntil !== 0 && validUntil <= now) throw new ChainError('valid-until-past', 'this end is already in the past', 'set a later date or 0 for no end');
    let clerk: ClerkRecord | null = null;
    if (forLife) { this.daily(s, args, digest); this.paper(s, args, digest); } else clerk = this.dailyOrClerk(s, args, digest, count);
    const nonce = this.turn(s, args.nonce);
    if (clerk) clerk.usedDocuments += count;
    const id = String(this.state.nextSealId++);
    this.state.seals[id] = {
      id, signerId: s.signerId, root, sealedAt: now, validUntil, count, kind, forLife, revoked: false, reasonHash: null, revokedAt: null,
      sealedBy: low(String(args.dailyPk)), dailySig: low(String(args.dailySig)), paperSig: forLife ? low(String(args.paperSig)) : null, nonce,
    };
    if (s.sealCount === 0) s.classYear = new Date(now * 1000).getUTCFullYear(); // the token of the first seal
    s.sealCount += 1;
    return { signerId: s.signerId, sealId: id };
  }

  private revoke(args: Args, digest: Uint8Array, forLife: boolean): Outcome {
    const rec = this.standing(args.sealId);
    if (rec.forLife && !forLife) throw new ChainError('needs-paper', 'a seal for life is taken back only with the 24 words too', 'use the paper key');
    if (!rec.forLife && forLife) throw new ChainError('bad-args', 'this seal is not for life');
    const s = this.signer(rec.signerId), reasonHash = low(normalizeHex(args.reasonHash, 32));
    this.daily(s, args, digest);
    if (forLife) this.paper(s, args, digest);
    this.turn(s, args.nonce);
    rec.revoked = true;
    rec.reasonHash = reasonHash;
    rec.revokedAt = this.now();
    return { signerId: s.signerId, sealId: rec.id };
  }

  execute(call: CallName, args: Args): TxRecord {
    if (!isCallName(call)) throw new ChainError('bad-args', `unknown call ${String(call)}`);
    let digest: Uint8Array, out: Outcome;
    try {
      digest = digestOf(call, { chainId: this.state.config.chainId, contract: this.state.config.contract }, args);
      out = this.calls[call](args, digest);
    } catch (e) {
      if (e instanceof ChainError) throw e;
      throw new ChainError('bad-args', e instanceof Error ? e.message : 'bad arguments');
    }
    this.state.block += 1;
    const tx: TxRecord = {
      hash: toHex(keccak(concatBytes(digest, bigintToBytes32(BigInt(this.state.block)), utf8(`until.${call}`)))),
      call, digest: toHex(digest), status: 'done', at: this.now(), block: this.state.block,
      sealId: out.sealId ?? null, signerId: out.signerId, mode: this.state.config.standin ? 'standin' : 'relay',
    };
    this.state.txs[tx.hash] = tx;
    return tx;
  }

  // 0 unknown, 1 good, 2 revoked, 3 expired, 4 not in it: asked in the contract's order
  check(sealId: unknown, leafHex: unknown, pathHex: unknown): number {
    let rec: SealRecord | undefined;
    try { rec = this.state.seals[normalizeSealId(sealId)]; } catch { return 0; }
    if (!rec) return 0;
    if (rec.revoked) return 2;
    if (rec.validUntil !== 0 && this.now() > rec.validUntil) return 3;
    try {
      const path = (pathHex as unknown[]).map((p) => fromHex0x(String(p), 32));
      return path.length === maxDepth(rec.count) && verifyPath(fromHex0x(String(leafHex), 32), path, fromHex0x(rec.root, 32)) ? 1 : 4;
    } catch { return 4; }
  }

  getSeal(sealId: unknown): SealRecord | null {
    try { return this.state.seals[normalizeSealId(sealId)] ?? null; } catch { return null; }
  }

  getSigner(signerId: string): SignerRecord | null {
    return this.state.signers[String(signerId).toLowerCase()] ?? null;
  }

  getClerk(signerId: string, clerkPkHash: string): ClerkRecord | null {
    return this.state.clerks[clerkKey(signerId.toLowerCase(), clerkPkHash.toLowerCase())] ?? null;
  }

  listSeals(limit = 100): SealRecord[] {
    return Object.values(this.state.seals).sort((a, b) => b.sealedAt - a.sealedAt).slice(0, limit);
  }
}
