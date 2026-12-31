// The paper key: 24 words (BIP-39 English, 256 bits) that rebuild the SLH-DSA key.
// The 48-byte FIPS 205 seed is derived from the 32 entropy bytes with a domain tag.
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic, generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { sha512 } from './hash.ts';
import { concatBytes, utf8 } from './bytes.ts';

const PAPER_DOMAIN = utf8('until.paper.slhdsa.v1');

export const PAPER_WORDS = 24;

export function newWords(): string {
  return generateMnemonic(wordlist, 256);
}

export function wordsToEntropy(words: string): Uint8Array {
  const cleaned = normalizeWords(words);
  if (!validateMnemonic(cleaned, wordlist)) {
    throw new Error('these 24 words are not a valid paper key (check spelling and order)');
  }
  return mnemonicToEntropy(cleaned, wordlist);
}

export function entropyToWords(entropy: Uint8Array): string {
  if (entropy.length !== 32) throw new Error('paper entropy is 32 bytes');
  return entropyToMnemonic(entropy, wordlist);
}

export function normalizeWords(words: string): string {
  return words.trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

export function wordsToList(words: string): string[] {
  return normalizeWords(words).split(' ').filter(Boolean);
}

export function paperSeedFromEntropy(entropy: Uint8Array): Uint8Array {
  if (entropy.length !== 32) throw new Error('paper entropy is 32 bytes');
  return sha512(concatBytes(PAPER_DOMAIN, entropy)).slice(0, 48);
}

export function paperSeedFromWords(words: string): Uint8Array {
  return paperSeedFromEntropy(wordsToEntropy(words));
}
