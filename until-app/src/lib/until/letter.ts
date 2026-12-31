// The letter document: its bytes, its .until file (proof plus the text), and sealing.
import { sealWithChain } from './chain-ops.ts';
import { verify, parseProof, proofToJson, type Proof, type VerifyResult } from './proof.ts';
import type { ChainClient } from './adapter.ts';
import type { Signer } from './signer.ts';
import { bytesToHex, randomBytes, utf8 } from './bytes.ts';
import { TARGET_YEAR, type LetterRecord, type Recipient } from '../store/repo.ts';

/** A letter and the line of chance that is signed with it; letters without one were sealed before 31 December 2026. */
export interface Written { text: string; salt?: string }
const SALT = /^[0-9a-f]{32}$/;
export const isSalt = (v: unknown): v is string => typeof v === 'string' && SALT.test(v);

/**
 * What is signed, as a text file: the letter, and below it 128 bits of chance. The fingerprint of a letter is public,
 * so without that line anybody could try short letters ("I love you") until one fits, and know what was written.
 */
export const letterDocument = ({ text, salt }: Written): string => text.replace(/\r\n/g, '\n') + (salt ? `\n\n${salt}` : '');
export const letterBytes = (letter: Written): Uint8Array => utf8(letterDocument(letter));

export function firstLineOf(text: string): string {
  const line = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  return line.length > 140 ? line.slice(0, 137) + '…' : line;
}

export async function sealLetter(params: {
  chain: ChainClient;
  signer: Signer;
  text: string;
  to: Recipient;
  signerName?: string;
  paperBackedUp: boolean;
}): Promise<{ proof: Proof; salt: string }> {
  if (!params.text.trim()) throw new Error('empty letter');
  const salt = bytesToHex(randomBytes(16));
  const proof = await sealWithChain(params.chain, params.signer, letterBytes({ text: params.text, salt }), {
    name: 'letter-to-2050.txt',
    kind: 0,
    signerName: params.signerName ?? '',
  });
  return { proof, salt };
}

export function verifyLetter(rec: Pick<LetterRecord, 'text' | 'salt' | 'proof'>, now?: number): VerifyResult {
  return verify(rec.proof, letterBytes(rec), { now });
}

// The kept file is the .until proof plus a human section holding the letter text.
// Verifiers ignore unknown top-level fields; the signed document is letterDocument(letter).
export function letterFileJson(rec: LetterRecord): string {
  const file = {
    ...rec.proof,
    letter: {
      v: 1,
      to: rec.to,
      targetYear: TARGET_YEAR,
      writtenAt: rec.createdAt,
      text: rec.text,
      ...(rec.salt ? { salt: rec.salt } : {}),
      paperBackedUp: rec.paperBackedUp,
    },
  };
  return JSON.stringify(file, null, 2) + '\n';
}

export interface LetterFile {
  proof: Proof;
  letter: { to: Recipient; targetYear: number; writtenAt: number; text: string; salt?: string } | null;
}

export function parseLetterFile(input: string): LetterFile {
  const raw = JSON.parse(input) as Record<string, unknown>;
  const proof = parseProof(raw);
  const l = raw.letter as LetterFile['letter'];
  if (!l) return { proof, letter: null };
  if (l.salt !== undefined && !isSalt(l.salt)) throw new Error('the line below the letter is spoiled');
  if (typeof l.text !== 'string') throw new Error('letter section has no text');
  const to = (['myself', 'child', 'everyone'] as const).find((r) => r === l.to) ?? 'everyone';
  return { proof, letter: { to, targetYear: TARGET_YEAR, writtenAt: Number.isSafeInteger(l.writtenAt) && l.writtenAt > 0 && l.writtenAt < 8.64e12 ? l.writtenAt : proof.chain.time, text: l.text, ...(l.salt ? { salt: l.salt } : {}) } };
}

export function letterFileName(rec: LetterRecord): string {
  const day = new Date(rec.createdAt * 1000), d = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); // the writer's day
  return `letter-to-2050-${d}.until`;
}

export { proofToJson };
