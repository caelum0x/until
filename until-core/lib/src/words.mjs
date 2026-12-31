// The paper key as 24 words: BIP-39 encoding of 32 random bytes.
// The words give a 64-byte BIP-39 seed; its first 48 bytes are the SLH-DSA-SHA2-128s seed.
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { WORDLIST } from './wordlist.mjs';
import { utf8Encode } from './bytes.mjs';

const INDEX = new Map(WORDLIST.map((w, i) => [w, i]));

export function entropyToWords(entropy) {
  if (entropy.length !== 32) throw new Error('paper entropy must be 32 bytes');
  const checksum = sha256(entropy)[0];
  // 256 bits + 8 checksum bits = 264 bits = 24 words of 11 bits
  const bits = [];
  for (const b of entropy) {
    for (let j = 7; j >= 0; j--) bits.push((b >> j) & 1);
  }
  for (let j = 7; j >= 0; j--) bits.push((checksum >> j) & 1);
  const words = [];
  for (let i = 0; i < 24; i++) {
    let v = 0;
    for (let j = 0; j < 11; j++) v = (v << 1) | bits[i * 11 + j];
    words.push(WORDLIST[v]);
  }
  return words.join(' ');
}

export function wordsToEntropy(mnemonic) {
  const words = normalizeWords(mnemonic);
  const bits = [];
  for (const w of words) {
    const idx = INDEX.get(w);
    if (idx === undefined) throw new Error(`word not in the BIP-39 list: ${w}`);
    for (let j = 10; j >= 0; j--) bits.push((idx >> j) & 1);
  }
  const entropy = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
    entropy[i] = v;
  }
  let checksum = 0;
  for (let j = 0; j < 8; j++) checksum = (checksum << 1) | bits[256 + j];
  if (sha256(entropy)[0] !== checksum) throw new Error('wrong paper key: checksum does not match');
  return entropy;
}

export function normalizeWords(mnemonic) {
  const words = String(mnemonic).trim().toLowerCase().split(/\s+/);
  if (words.length !== 24) throw new Error(`a paper key is 24 words, got ${words.length}`);
  return words;
}

export function wordsToSeed(mnemonic) {
  const norm = normalizeWords(mnemonic).join(' ');
  return pbkdf2(sha512, utf8Encode(norm), utf8Encode('mnemonic'), { c: 2048, dkLen: 64 });
}

export function newPaperWords() {
  return entropyToWords(randomBytes(32));
}

export function paperSeed48(mnemonic) {
  return wordsToSeed(mnemonic).slice(0, 48);
}

export function checkWords(mnemonic) {
  try {
    wordsToEntropy(mnemonic);
    return true;
  } catch {
    return false;
  }
}
