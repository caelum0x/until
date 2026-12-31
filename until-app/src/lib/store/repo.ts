// Device repository: the signer on this device and the letters kept here.
import { kvChange, kvGet, kvPut, kvDel, kvGetAll } from './idb.ts';
import type { StoredSigner } from '../until/signer.ts';
import type { Proof } from '../until/proof.ts';
import type { StateStore } from '../until/adapter.ts';

export type Recipient = 'myself' | 'child' | 'everyone';
export const TARGET_YEAR = 2050;

export interface LetterRecord {
  v: 1;
  id: string;
  createdAt: number;
  to: Recipient;
  text: string;
  /** signed below the text, see letter.ts */
  salt?: string;
  proof: Proof;
  paperBackedUp: boolean;
  onWall: boolean;
  country?: string;
}

const SIGNER_KEY = 'signer:device';
const LETTER_PREFIX = 'letter:';
const CHAIN_KEY = 'chain:state';

export async function loadStoredSigner(): Promise<StoredSigner | null> {
  return kvGet<StoredSigner>(SIGNER_KEY);
}

/** The first key stays: a second tab that was making one too is given the first. */
export const saveFirstSigner = (mine: StoredSigner) => kvChange<StoredSigner>(SIGNER_KEY, (there) => there ?? mine);

/** Changes what is there now, not what this tab read a while ago. */
export const changeStoredSigner = (change: (there: StoredSigner) => StoredSigner) => kvChange<StoredSigner>(SIGNER_KEY, (there) => {
  if (!there) throw new Error('there is no key on this device');
  return change(there);
});

/** Another signer takes this device over. The one before is laid aside, never thrown away. */
export async function replaceStoredSigner(next: StoredSigner): Promise<void> {
  let before: StoredSigner | undefined;
  await kvChange<StoredSigner>(SIGNER_KEY, (there) => { before = there; return next; });
  if (before && before.signerId !== next.signerId) await kvPut(`signer:before:${before.signerId}`, before);
}

export async function listLetters(): Promise<LetterRecord[]> {
  const all = await kvGetAll<LetterRecord>(LETTER_PREFIX);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveLetter(rec: LetterRecord): Promise<void> {
  await kvPut(LETTER_PREFIX + rec.id, rec);
}

export async function deleteLetter(id: string): Promise<void> {
  await kvDel(LETTER_PREFIX + id);
}

export async function loadLetter(id: string): Promise<LetterRecord | null> {
  return kvGet<LetterRecord>(LETTER_PREFIX + id);
}

export class ChainStateStore implements StateStore {
  async load(): Promise<unknown | null> {
    return kvGet<unknown>(CHAIN_KEY);
  }
  async save(state: unknown): Promise<void> {
    await kvPut(CHAIN_KEY, state);
  }
  alone<T>(go: () => Promise<T>): Promise<T> {
    return navigator.locks ? navigator.locks.request('until:chain', go) as Promise<T> : go();
  }
}

export function newId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
