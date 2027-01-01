// A signer is two post-quantum key pairs from INTERFACE.md:
// daily = ML-DSA-65 (FIPS 204), paper = SLH-DSA-SHA2-128s (FIPS 205).
// signerId = keccak256(abi.encode(keccak256(dailyPk), paperPk)) of the first pair.
// Keys, signatures and checks go through X Layer's own kit, so what we sign is what its built-in checks were made for.
import * as mlDsa from '../xlayer-pqc/ml-dsa/index.js';
import * as slhDsa from '../xlayer-pqc/slh-dsa/index.js';
import { keccak } from './hash.ts';
import { concatBytes, toHex, fromHex0x, randomBytes, bytesToHex, hexToBytes } from './bytes.ts';
import { newWords, paperSeedFromWords, wordsToEntropy, entropyToWords, normalizeWords } from './words.ts';

import type { Because } from './authority.ts';

export interface KeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export interface Signer {
  daily: KeyPair;
  paper: KeyPair;
  /** keccak256 of the first daily key, once another one signs */
  first?: string;
  /** who put this key in its place, see authority.ts */
  because?: Because[];
  words: string;
  signerId: string;
}

export const DAILY_ALG = 'ML-DSA-65';
export const PAPER_ALG = 'SLH-DSA-SHA2-128s';
export const DAILY_PK_BYTES = 1952;
export const DAILY_SIG_BYTES = 3309;
export const PAPER_PK_BYTES = 32;
export const PAPER_SIG_BYTES = 7856;

export function signerIdOf(dailyPk: Uint8Array, paperPk: Uint8Array): string {
  if (dailyPk.length !== DAILY_PK_BYTES) throw new Error('daily public key is 1952 bytes');
  if (paperPk.length !== PAPER_PK_BYTES) throw new Error('paper public key is 32 bytes');
  return toHex(keccak(concatBytes(keccak(dailyPk), paperPk)));
}

export function paperFromWords(words: string): KeyPair {
  const seed = paperSeedFromWords(words);
  const kp = slhDsa.keygenFromSeed(seed);
  return { publicKey: kp.publicKey, secretKey: kp.secretKey };
}

export function newDailyKey(): KeyPair {
  const { publicKey, secretKey } = mlDsa.generate();
  return { publicKey, secretKey };
}

export function newSigner(): Signer {
  const daily = mlDsa.generate();
  const words = newWords();
  const paper = paperFromWords(words);
  return {
    daily: { publicKey: daily.publicKey, secretKey: daily.secretKey },
    paper,
    words,
    signerId: signerIdOf(daily.publicKey, paper.publicKey),
  };
}

export function signerFromWords(words: string): Signer {
  const cleaned = normalizeWords(words);
  wordsToEntropy(cleaned); // validates checksum
  const daily = mlDsa.generate();
  const paper = paperFromWords(cleaned);
  return {
    daily: { publicKey: daily.publicKey, secretKey: daily.secretKey },
    paper,
    words: cleaned,
    signerId: signerIdOf(daily.publicKey, paper.publicKey),
  };
}

export function wordsFromEntropy(entropy: Uint8Array): string {
  return entropyToWords(entropy);
}

export function signDaily(signer: Signer, digest: Uint8Array): Uint8Array {
  return mlDsa.sign(signer.daily.secretKey, digest);
}

export function signDailyWithKey(daily: KeyPair, digest: Uint8Array): Uint8Array {
  return mlDsa.sign(daily.secretKey, digest);
}

export function signPaperWithKey(paper: KeyPair, digest: Uint8Array): Uint8Array {
  return slhDsa.sign(paper.secretKey, digest);
}

export function signPaper(signer: Signer, digest: Uint8Array): Uint8Array {
  return signPaperWithKey(signer.paper, digest);
}

export function verifyDaily(dailyPk: Uint8Array, digest: Uint8Array, sig: Uint8Array): boolean {
  try {
    if (dailyPk.length !== DAILY_PK_BYTES || sig.length !== DAILY_SIG_BYTES) return false;
    return mlDsa.verify(dailyPk, digest, sig);
  } catch {
    return false;
  }
}

export function verifyPaper(paperPk: Uint8Array, digest: Uint8Array, sig: Uint8Array): boolean {
  try {
    if (paperPk.length !== PAPER_PK_BYTES || sig.length !== PAPER_SIG_BYTES) return false;
    return slhDsa.verify(paperPk, digest, sig);
  } catch {
    return false;
  }
}

export interface StoredSigner {
  v: 1;
  dailyPk: string;
  dailySk: string;
  paperPk: string;
  paperSk: string;
  words: string;
  signerId: string;
  createdAt: number;
  name: string;
  paperBackedUp?: boolean;
  first?: string;
  because?: Because[];
}

export function exportSigner(s: Signer, name = '', createdAt = Math.floor(Date.now() / 1000)): StoredSigner {
  return {
    v: 1,
    dailyPk: toHex(s.daily.publicKey),
    dailySk: toHex(s.daily.secretKey),
    paperPk: toHex(s.paper.publicKey),
    paperSk: toHex(s.paper.secretKey),
    words: s.words,
    signerId: s.signerId,
    createdAt,
    name,
    ...(s.first ? { first: s.first, because: s.because } : {}),
  };
}

export function importSigner(stored: StoredSigner): Signer {
  return {
    daily: { publicKey: fromHex0x(stored.dailyPk, DAILY_PK_BYTES), secretKey: fromHex0x(stored.dailySk) },
    paper: { publicKey: fromHex0x(stored.paperPk, PAPER_PK_BYTES), secretKey: fromHex0x(stored.paperSk) },
    words: stored.words,
    signerId: stored.signerId,
    ...(stored.first ? { first: stored.first, because: stored.because ?? [] } : {}),
  };
}

// A fresh 256-bit nonce as a 0x-prefixed hex string, never zero.
export function newNonce(): string {
  const b = randomBytes(32);
  b[0] |= 1;
  return toHex(b);
}
