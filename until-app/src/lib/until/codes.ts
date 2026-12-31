// The short codes two phones show each other. A code is 128 bits of a hash, so whoever carried the long key
// or the appointment between them cannot swap it for another one.
import { keccak } from './hash.ts';
import { fromHex0x, toHex } from './bytes.ts';

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U
const SHORT = 16; // bytes

export type CodeKind = 'office' | 'clerk';
const HEAD: Record<CodeKind, string> = { office: 'O', clerk: 'C' };

function base32(bytes: Uint8Array): string {
  let bits = 0, held = 0, out = '';
  for (const b of bytes) {
    held = ((held << 8) | b) & 0xffff;
    for (bits += 8; bits >= 5; bits -= 5) out += LETTERS[(held >> (bits - 5)) & 31];
  }
  return bits ? out + LETTERS[(held << (5 - bits)) & 31] : out;
}

const code = (kind: CodeKind, bytes: Uint8Array) => `${HEAD[kind]}-${base32(bytes.subarray(0, SHORT)).match(/.{1,4}/g)!.join('-')}`;

export const officeCode = (signerId: string) => code('office', fromHex0x(signerId, 32));
export const clerkCode = (clerkPk: string) => code('clerk', keccak(fromHex0x(clerkPk, 1952)));

/** What a person typed or pasted, as the code it means; null when it is not a code of this kind. */
export function readCode(kind: CodeKind, text: string): string | null {
  const bare = text.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (bare.length !== 27 || bare[0] !== HEAD[kind]) return null;
  const body = bare.slice(1).replace(/O/g, '0').replace(/[IL]/g, '1');
  return [...body].every((c) => LETTERS.includes(c)) ? `${HEAD[kind]}-${body.match(/.{1,4}/g)!.join('-')}` : null;
}

export const keyFile = (clerkPk: string) => JSON.stringify({ v: 1, clerkPk }) + '\n';

/** A whole key, from a file or pasted: the file above or the bare hex. */
export function readKey(text: string): string | null {
  let said = text.trim();
  try { said = String((JSON.parse(said) as { clerkPk?: unknown }).clerkPk ?? ''); } catch { /* bare hex */ }
  try { return toHex(fromHex0x(said, 1952)); } catch { return null; }
}
