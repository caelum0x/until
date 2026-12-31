// Shamir secret sharing over GF(256) for the 32-byte paper-key entropy.
// Any threshold of shares reconstructs the 24 BIP-39 words; a wrong set fails the commitment check.
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { bytesToHex, hexToBytes, concatBytes, utf8Encode } from './bytes.mjs';
import { entropyToWords, wordsToEntropy } from './words.mjs';
import { paperKeyFromWords } from './pq.mjs';
import { gfMul, interpolateAtZero, areDistinct } from './gf256.mjs';

export const SHARE_VERSION = 1;
export const SHARE_TYPE = 'until-paper-share';

export function shareCommitment(paperPublicKey) {
  return bytesToHex(sha256(concatBytes(utf8Encode('until.shamir.v1'), paperPublicKey)));
}

function randomCoefficients(count, rng) {
  const bytes = rng ? rng(count) : randomBytes(count);
  if (!(bytes instanceof Uint8Array) || bytes.length !== count) throw new Error('random source failed');
  return bytes;
}

export function splitBytes(secret, shares, threshold, opts = {}) {
  if (!(secret instanceof Uint8Array)) throw new Error('secret must be bytes');
  if (!Number.isInteger(shares) || shares < 2) throw new Error('shares must be at least 2');
  if (!Number.isInteger(threshold) || threshold < 2) throw new Error('threshold must be at least 2');
  if (threshold > shares) throw new Error('threshold may not exceed shares');
  if (shares > 255) throw new Error('shares may not exceed 255');
  if (secret.length === 0) throw new Error('secret must not be empty');

  const rng = opts.rng || randomBytes;
  const xs = [];
  for (let i = 1; i <= shares; i++) xs.push(i);
  const out = xs.map((index) => ({ index, bytes: new Uint8Array(secret.length) }));

  for (let bytePos = 0; bytePos < secret.length; bytePos++) {
    const coeffs = new Uint8Array(threshold);
    coeffs[0] = secret[bytePos];
    const rand = randomCoefficients(threshold - 1, rng);
    for (let k = 1; k < threshold; k++) coeffs[k] = rand[k - 1];
    for (let s = 0; s < shares; s++) {
      const x = xs[s];
      let y = 0;
      for (let k = threshold - 1; k >= 0; k--) y = gfMul(y, x) ^ coeffs[k];
      out[s].bytes[bytePos] = y;
    }
  }
  return out;
}

export function combineBytes(shareList, threshold) {
  if (!Array.isArray(shareList) || shareList.length < threshold) {
    throw new Error(`need at least ${threshold} shares, got ${Array.isArray(shareList) ? shareList.length : 0}`);
  }
  const firstLen = shareList[0].bytes.length;
  for (const s of shareList) {
    if (!Number.isInteger(s.index) || s.index < 1 || s.index > 255) throw new Error('share index out of range');
    if (!(s.bytes instanceof Uint8Array) || s.bytes.length !== firstLen) throw new Error('shares differ in length');
  }
  const chosen = shareList.slice(0, threshold);
  if (!areDistinct(chosen.map((s) => s.index))) throw new Error('duplicate share index');
  const xs = chosen.map((s) => s.index);
  const out = new Uint8Array(firstLen);
  for (let i = 0; i < firstLen; i++) {
    const ys = [];
    for (let j = 0; j < threshold; j++) ys.push(chosen[j].bytes[i]);
    out[i] = interpolateAtZero(xs, ys);
  }
  return out;
}

export function splitPaper(words, opts = {}) {
  const entropy = wordsToEntropy(words);
  const shares = opts.shares ?? 5;
  const threshold = opts.threshold ?? 3;
  const names = opts.names || [];
  const paper = paperKeyFromWords(words);
  const commit = shareCommitment(paper.publicKey);
  const raw = splitBytes(entropy, shares, threshold, opts);
  return raw.map((r, i) => ({
    v: SHARE_VERSION,
    type: SHARE_TYPE,
    index: r.index,
    threshold,
    shares,
    name: String(names[i] || `custodian-${r.index}`),
    y: bytesToHex(r.bytes),
    commit,
  }));
}

export function validateShareObject(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('share is not an object');
  if (obj.v !== SHARE_VERSION) throw new Error(`unknown share version ${obj.v}`);
  if (obj.type !== SHARE_TYPE) throw new Error('not a paper-key share');
  if (!Number.isInteger(obj.index) || obj.index < 1 || obj.index > obj.shares) throw new Error('share index out of range');
  if (!Number.isInteger(obj.shares) || obj.shares < 2) throw new Error('bad share count');
  if (!Number.isInteger(obj.threshold) || obj.threshold < 2 || obj.threshold > obj.shares) throw new Error('bad threshold');
  if (typeof obj.commit !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.commit)) throw new Error('bad commitment');
  const bytes = hexToBytes(obj.y, 32);
  return { ...obj, bytes };
}

export function combinePaperShares(shareObjects, opts = {}) {
  const parsed = shareObjects.map(validateShareObject);
  if (parsed.length === 0) throw new Error('no shares given');
  const threshold = parsed[0].threshold;
  const total = parsed[0].shares;
  const commit = parsed[0].commit;
  for (const s of parsed) {
    if (s.threshold !== threshold || s.shares !== total) throw new Error('shares come from different splits');
    if (s.commit !== commit) throw new Error('shares carry different paper commitments');
  }
  if (parsed.length < threshold) throw new Error(`need ${threshold} shares, got ${parsed.length}`);
  if (!areDistinct(parsed.map((s) => s.index))) throw new Error('duplicate share index in the set');

  const entropy = combineBytes(parsed, threshold);
  const words = entropyToWords(entropy);
  const paper = paperKeyFromWords(words);
  const got = shareCommitment(paper.publicKey);
  if (got !== commit) throw new Error('these shares do not reconstruct the original paper key (wrong combination or damaged share)');
  if (opts.paperPk && bytesToHex(paper.publicKey) !== String(opts.paperPk).toLowerCase()) {
    throw new Error('reconstructed paper key does not match the expected paper public key');
  }
  return { words, paper, entropy };
}

export function verifyShareSet(shareObjects) {
  const parsed = shareObjects.map(validateShareObject);
  if (parsed.length === 0) throw new Error('no shares given');
  const { threshold, shares, commit } = parsed[0];
  for (const s of parsed) {
    if (s.threshold !== threshold || s.shares !== shares) throw new Error('shares come from different splits');
    if (s.commit !== commit) throw new Error('shares carry different paper commitments');
  }
  const idx = new Set();
  for (const s of parsed) {
    if (idx.has(s.index)) throw new Error('duplicate share index ' + s.index);
    idx.add(s.index);
  }
  return {
    threshold,
    shares,
    commit,
    count: parsed.length,
    indexes: [...idx].sort((a, b) => a - b),
    enough: parsed.length >= threshold,
  };
}
