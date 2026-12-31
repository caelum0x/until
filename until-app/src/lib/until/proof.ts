// The .until proof file and offline verification (INTERFACE.md).
import { sha256, documentLeaf, merkleLevels, pathIn, maxDepth, verifyPath } from './hash.ts';
import {
  verifyDaily, verifyPaper,
  DAILY_PK_BYTES, PAPER_PK_BYTES, DAILY_SIG_BYTES, PAPER_SIG_BYTES,
} from './signer.ts';
import type { Signer } from './signer.ts';
import { digestOf } from './abi.ts';
import { inBackground, sha256Of } from './worker-client.ts';
import { judge, type Because, type Named } from './authority.ts';
import { plainName, plainText } from './names.ts';
import { STANDIN_CHAIN, MAX_BATCH } from './config.ts';
import { toHex, fromHex0x, bytesEqual } from './bytes.ts';

export interface Proof {
  v: 1;
  document: { sha256: string; name: string; bytes: number };
  path: string[];
  seal: { id: string; root: string; count: number; kind: number; forLife: boolean; validUntil: number; nonce: string };
  signer: Named & { name: string };
  signature: { daily: string; paper: string | null };
  chain: { id: number; contract: string; tx: string; block: number; time: number; standin?: boolean };
}

export type ReasonCode =
  | 'version' | 'structure' | 'document-hash' | 'document-bytes' | 'signer-id'
  | 'key-not-allowed' | 'root' | 'count' | 'daily-signature' | 'paper-signature' | 'expired' | 'clerk-limit';

export interface VerifyResult {
  ok: boolean;
  reasons: ReasonCode[];
  checked: {
    documentHash: boolean;
    merklePath: boolean;
    signerId: boolean;
    dailySignature: boolean;
    paperSignature: boolean | null;
  };
  expired: boolean;
}

export interface SealOpts {
  name?: string;
  kind?: number;
  validUntil?: number;
  forLife?: boolean;
  signerName?: string;
  chain?: { chainId: number; contract: string; standin?: boolean; tx?: string; block?: number; time?: number };
  /** The signer's next number on the chain: 0, 1, 2 ... Another one is refused. */
  nonce?: string;
  /** The number the chain gave the seal; empty until it did. */
  id?: string;
}

export interface SealContext {
  chainId: number;
  contract: string;
  standin: boolean;
  tx: string;
  block: number;
  time: number;
}

function chainRef(opts: SealOpts): SealContext {
  const c: NonNullable<SealOpts['chain']> = opts.chain ?? STANDIN_CHAIN;
  return {
    chainId: c.chainId,
    contract: c.contract,
    standin: c.standin ?? STANDIN_CHAIN.standin,
    tx: c.tx ?? '',
    block: c.block ?? 0,
    time: c.time ?? 0,
  };
}

export function sealDigestFor(proof: Proof): Uint8Array {
  const name = proof.seal.forLife ? 'sealForLife' : 'seal';
  return digestOf(name, { chainId: proof.chain.id, contract: proof.chain.contract }, {
    signerId: proof.signer.id,
    root: proof.seal.root,
    count: proof.seal.count,
    kind: proof.seal.kind,
    validUntil: proof.seal.validUntil,
    nonce: proof.seal.nonce,
  });
}

interface Signed { daily: string; paper: string | null }

/** The signature of the daily key, and for life also the one of the paper key; both made off the main thread. */
export async function signDigest(signer: Signer, digest: Uint8Array, forLife: boolean): Promise<Signed> {
  return {
    daily: toHex(await inBackground('signDaily', signer.daily, digest)),
    paper: forLife ? toHex(await inBackground('signPaper', signer.paper, digest)) : null,
  };
}

/** One signature covers the root, however many documents hang below it. */
async function signRoot(
  signer: Signer,
  seal: { root: Uint8Array; count: number; kind: number; validUntil: number; forLife: boolean; nonce: string },
  opts: SealOpts,
): Promise<Signed> {
  const digest = digestOf(seal.forLife ? 'sealForLife' : 'seal', chainRef(opts), { ...seal, signerId: signer.signerId, root: toHex(seal.root) });
  return signDigest(signer, digest, seal.forLife);
}

function buildProof(
  signer: Signer,
  document: { sha256: string; name: string; bytes: number },
  path: Uint8Array[],
  seal: { root: Uint8Array; count: number; kind: number; validUntil: number; forLife: boolean; nonce: string; id: string },
  opts: SealOpts,
  signed: Signed,
): Proof {
  const chain = chainRef(opts);
  const proof: Proof = {
    v: 1,
    document,
    path: path.map(toHex),
    seal: {
      id: seal.id,
      root: toHex(seal.root),
      count: seal.count,
      kind: seal.kind,
      forLife: seal.forLife,
      validUntil: seal.validUntil,
      nonce: seal.nonce,
    },
    signer: {
      id: signer.signerId,
      dailyPk: toHex(signer.daily.publicKey),
      paperPk: toHex(signer.paper.publicKey),
      name: opts.signerName ?? '',
      ...(signer.first ? { first: signer.first, because: signer.because ?? [] } : {}),
    },
    signature: { ...signed },
    chain: {
      id: chain.chainId,
      contract: chain.contract,
      tx: chain.tx,
      block: chain.block,
      time: chain.time,
      ...(chain.standin ? { standin: true } : {}),
    },
  };
  return proof;
}

function cleanName(name: string | undefined): string {
  return plainText((name ?? '').replace(/[\\/]/g, '_')) || 'document';
}

export async function sealOne(signer: Signer, bytes: Uint8Array, opts: SealOpts = {}): Promise<Proof> {
  const digest = await sha256Of(bytes);
  const seal = { root: documentLeaf(digest), count: 1, kind: opts.kind ?? 0, validUntil: opts.validUntil ?? 0, forLife: !!opts.forLife, nonce: opts.nonce ?? '0', id: opts.id ?? '' };
  return buildProof(signer, { sha256: toHex(digest), name: cleanName(opts.name), bytes: bytes.length }, [], seal, opts, await signRoot(signer, seal, opts));
}

export interface SealManyItem {
  name: string;
  bytes: Uint8Array;
}

export interface SealManyOutput {
  index: number;
  name: string;
  proof: Proof;
}

/** Reads every file once, keeps only its hash, signs one root, then gives one proof per file. */
export async function* sealMany(signer: Signer, items: AsyncIterable<SealManyItem>, opts: SealOpts = {}): AsyncGenerator<SealManyOutput> {
  const files: { sha256: string; name: string; bytes: number }[] = [];
  const leaves: Uint8Array[] = [];
  for await (const item of items) {
    if (files.length >= MAX_BATCH) throw new Error('a batch holds at most 1,000,000 documents');
    const digest = await sha256Of(item.bytes);
    files.push({ sha256: toHex(digest), name: cleanName(item.name), bytes: item.bytes.length });
    leaves.push(documentLeaf(digest));
  }
  if (files.length === 0) throw new Error('nothing to seal: the folder is empty');
  const levels = merkleLevels(leaves);
  const seal = {
    root: levels[levels.length - 1][0], count: files.length, kind: opts.kind ?? 2, validUntil: opts.validUntil ?? 0,
    forLife: !!opts.forLife, nonce: opts.nonce ?? '0', id: opts.id ?? '',
  };
  const signed = await signRoot(signer, seal, opts);
  for (let index = 0; index < files.length; index++) {
    yield { index, name: files[index].name, proof: buildProof(signer, files[index], pathIn(levels, index, files.length), seal, opts, signed) };
  }
}

/** Is this the paper, and did a key sign it that may? Needs nothing but the file and the paper. */
export const verify = (proof: Proof, bytes: Uint8Array, opts: { now?: number } = {}) => verifyHashed(proof, sha256(bytes), bytes.length, opts);

/** The same, for a paper that was hashed off the main thread. `digest` is the sha256 of the paper in hand, never one from the proof. */
export function verifyHashed(proof: Proof, digest: Uint8Array, length: number, opts: { now?: number } = {}): VerifyResult {
  const reasons: ReasonCode[] = [];
  const checked: VerifyResult['checked'] = {
    documentHash: false, merklePath: false, signerId: false, dailySignature: false, paperSignature: null,
  };
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  let expired = false;

  try {
    if (!proof || proof.v !== 1) {
      reasons.push('version');
      return { ok: false, reasons, checked, expired };
    }
    const shapeOk =
      proof.document && typeof proof.document.sha256 === 'string' && Array.isArray(proof.path) &&
      proof.seal && typeof proof.seal.root === 'string' && proof.signer && proof.signature && proof.chain;
    if (!shapeOk) {
      reasons.push('structure');
      return { ok: false, reasons, checked, expired };
    }

    checked.documentHash = bytesEqual(digest, fromHex0x(proof.document.sha256, 32));
    if (!checked.documentHash) reasons.push('document-hash');
    if (proof.document.bytes !== length) reasons.push('document-bytes');

    const leaf = documentLeaf(digest);
    const root = fromHex0x(proof.seal.root, 32);
    const path = proof.path.map((p) => fromHex0x(p, 32));
    checked.merklePath = verifyPath(leaf, path, root);
    if (!checked.merklePath) reasons.push('root');
    // exactly as many steps as a tree of this size has: a node of the tree never passes as a document
    if (!(proof.seal.count >= 1 && proof.seal.count <= MAX_BATCH) || proof.path.length !== maxDepth(proof.seal.count)) reasons.push('count');
    // what the contract would never have taken
    if (![0, 1, 2].includes(proof.seal.kind) || (proof.seal.kind !== 2 && proof.seal.count !== 1) || (proof.seal.forLife && proof.seal.validUntil !== 0)) reasons.push('structure');

    const dailyPk = fromHex0x(proof.signer.dailyPk, DAILY_PK_BYTES);
    const paperPk = fromHex0x(proof.signer.paperPk, PAPER_PK_BYTES);
    const judged = judge(proof.signer, { chainId: proof.chain.id, contract: proof.chain.contract });
    checked.signerId = judged.missing === null;
    if (judged.missing) reasons.push(judged.missing);
    // how many papers a clerk sealed in all only the chain can count; one seal beyond the limit, or after the end, shows in the file itself
    // a permit may have been renewed: one that covers this seal is enough
    else if (judged.clerk && !judged.permits.some((p) => proof.seal.count <= p.maxDocuments && proof.chain.time <= p.until)) reasons.push('clerk-limit');

    const signed = sealDigestFor(proof);
    const dailySig = fromHex0x(proof.signature.daily, DAILY_SIG_BYTES);
    checked.dailySignature = verifyDaily(dailyPk, signed, dailySig);
    if (!checked.dailySignature) reasons.push('daily-signature');

    if (proof.seal.forLife) {
      let paperOk = false;
      if (proof.signature.paper) {
        try {
          paperOk = verifyPaper(paperPk, signed, fromHex0x(proof.signature.paper, PAPER_SIG_BYTES));
        } catch { paperOk = false; }
      }
      checked.paperSignature = paperOk;
      if (!paperOk) reasons.push('paper-signature');
    } else {
      checked.paperSignature = null;
      if (proof.signature.paper) {
        // A paper signature on a non-for-life seal is not part of the signed statement.
      }
    }

    expired = proof.seal.validUntil !== 0 && now > proof.seal.validUntil;
    if (expired) reasons.push('expired');
  } catch {
    reasons.push('structure');
  }
  return { ok: reasons.length === 0, reasons, checked, expired };
}

export function proofToJson(proof: Proof): string {
  return JSON.stringify(proof, null, 2) + '\n';
}

const LAST_SECOND = 8.64e12; // the last one a Date can hold
const whole = (v: unknown, most = Number.MAX_SAFE_INTEGER): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= most;
const digits = (v: unknown) => (typeof v === 'string' || whole(v)) && /^(\d{1,78}|0x[0-9a-fA-F]{1,64})$/.test(String(v));
const need = (yes: boolean, what: string) => { if (!yes) throw new Error(`proof file: ${what}`); };

function readBecause(said: unknown): Because {
  const b = (said ?? {}) as Record<string, never>;
  if (b.is === 'changed') {
    need(whole(b.epoch, 0xffffffff), 'epoch');
    fromHex0x(b.newDailyPk, DAILY_PK_BYTES); fromHex0x(b.paperSig, PAPER_SIG_BYTES);
  } else {
    need(b.is === 'appointed' && whole(b.until, LAST_SECOND) && whole(b.maxDocuments, 0xffffffff) && digits(b.nonce), 'appointment');
    fromHex0x(b.clerkPk, DAILY_PK_BYTES); fromHex0x(b.dailyPk, DAILY_PK_BYTES); fromHex0x(b.dailySig, DAILY_SIG_BYTES);
  }
  return b as unknown as Because;
}

/** A proof file from anybody. Whatever comes out of here has the shape the pages rely on, and names that are what they look like. */
export function parseProof(input: string | object): Proof {
  const obj = typeof input === 'string' ? JSON.parse(input) : input;
  if (!obj || typeof obj !== 'object') throw new Error('not a proof file');
  if (obj.v !== 1) throw new Error(`unsupported proof version ${String(obj.v)}`);
  const { document: doc, seal, signer, signature: sig, chain } = obj;
  if (![doc, seal, signer, sig, chain].every((part) => part && typeof part === 'object')) throw new Error('proof file is missing a section');
  fromHex0x(doc.sha256, 32); need(whole(doc.bytes), 'size');
  fromHex0x(seal.root, 32); need(whole(seal.count, MAX_BATCH) && whole(seal.kind, 2) && typeof seal.forLife === 'boolean' && whole(seal.validUntil, LAST_SECOND) && digits(seal.nonce), 'seal');
  const id = seal.id ?? ''; // empty until the chain gave it one
  need(id === '' || digits(id), 'seal number');
  fromHex0x(signer.id, 32); fromHex0x(signer.dailyPk, DAILY_PK_BYTES); fromHex0x(signer.paperPk, PAPER_PK_BYTES);
  if (signer.first !== undefined) fromHex0x(signer.first, 32);
  const because = signer.because ?? [];
  need(Array.isArray(because) && because.length <= 4, 'reasons');
  fromHex0x(sig.daily, DAILY_SIG_BYTES);
  if (sig.paper !== null && sig.paper !== undefined) fromHex0x(sig.paper, PAPER_SIG_BYTES);
  need(Array.isArray(obj.path) && obj.path.length <= maxDepth(MAX_BATCH), 'path');
  for (const p of obj.path) fromHex0x(p, 32);
  need(whole(chain.id) && /^0x[0-9a-fA-F]{40}$/.test(chain.contract) && whole(chain.time ?? 0, LAST_SECOND) && whole(chain.block ?? 0) && typeof (chain.tx ?? '') === 'string', 'chain');
  return {
    ...obj,
    document: { ...doc, name: cleanName(typeof doc.name === 'string' ? doc.name : '') },
    seal: { ...seal, id: String(id), nonce: String(seal.nonce) },
    signer: { ...signer, name: plainName(signer.name), ...(signer.because === undefined ? {} : { because: because.map(readBecause) }) },
    signature: { ...sig, paper: sig.paper ?? null },
    chain: { ...chain, time: chain.time ?? 0, block: chain.block ?? 0, tx: chain.tx ?? '' },
  } as Proof;
}

export function proofBaseName(proof: Proof): string {
  const base = (proof.document.name || 'document').replace(/\.(until|json|pdf)$/i, '');
  return `${base}.until`;
}

export function encodeProofBytes(proof: Proof): Uint8Array {
  return new TextEncoder().encode(proofToJson(proof));
}

export function proofFromBytes(bytes: Uint8Array): Proof {
  return parseProof(new TextDecoder().decode(bytes));
}

export function isStandinProof(proof: Proof): boolean {
  return proof.chain.standin === true;
}

export function shortHex(hex: string, head = 10, tail = 6): string {
  if (hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}
