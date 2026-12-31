// The keys of this device: read, or made once and kept. Letters and office use the same ones, in every tab.
import { changeStoredSigner, loadStoredSigner, replaceStoredSigner, saveFirstSigner } from './store/repo.ts';
import type { Signer, StoredSigner } from './until/signer.ts';
import type { Proof } from './until/proof.ts';
import { plainName } from './until/names.ts';

export interface Keys { signer: Signer; stored: StoredSigner }

let last: Keys | null = null; // so that a key is not unpacked again at every letter that is typed
let asking: Promise<Keys> | null = null;

async function unpack(stored: StoredSigner): Promise<Keys> {
  const { importSigner } = await import('./until/signer.ts');
  const known = last && last.stored.dailyPk === stored.dailyPk && last.stored.paperSk === stored.paperSk;
  return (last = { signer: known ? last!.signer : importSigner(stored), stored });
}

async function readOrMake(): Promise<Keys> {
  const kept = await loadStoredSigner(); // each time: another tab may have changed the key
  if (kept) return unpack(kept);
  const [{ exportSigner }, { inBackground }] = await Promise.all([import('./until/signer.ts'), import('./until/worker-client.ts')]);
  const mine = { ...exportSigner(await inBackground('newSigner'), '', Math.floor(Date.now() / 1000)), paperBackedUp: false };
  return unpack(await saveFirstSigner(mine));
}

/** Ask early, for example at the first letter that is typed: then the seal does not wait. */
export function myKeys(): Promise<Keys> {
  asking ??= readOrMake().finally(() => { asking = null; });
  return asking;
}

/** Once the 24 words are on paper, the paper key leaves this device: whoever takes the phone has one key and not two. */
const onPaperOnly = (s: StoredSigner): StoredSigner => ({ ...s, words: '', paperSk: '', paperBackedUp: true });

export async function wordsAreOnPaper(yes: boolean): Promise<void> {
  await changeStoredSigner((s) => (yes ? onPaperOnly(s) : { ...s, paperBackedUp: false }));
}

/** The 24 words as long as they stand nowhere on paper, otherwise nothing. */
export const wordsToWrite = (k: Keys): string => (k.stored.paperBackedUp === false ? k.signer.words : '');

/** True when the paper key is only on paper, so that a seal for life has to ask for the words. */
export const wordsAreNeeded = (k: Keys): boolean => !k.stored.paperSk;

async function paperKey(words: string, paperPk: string) {
  const [{ inBackground }, { toHex }] = await Promise.all([import('./until/worker-client.ts'), import('./until/bytes.ts')]);
  const paper = await inBackground('paperFromWords', words).catch(() => null);
  return paper && toHex(paper.publicKey) === paperPk.toLowerCase() ? paper : null;
}

/** This device's signer with its paper key in hand, for one seal; null when these are other words. */
export async function withWords(k: Keys, words: string): Promise<Signer | null> {
  if (!wordsAreNeeded(k)) return k.signer;
  const paper = await paperKey(words, k.stored.paperPk);
  return paper && { ...k.signer, paper };
}

async function takeNewKey(signer: Signer, stored: Pick<StoredSigner, 'name' | 'createdAt'>): Promise<void> {
  const [{ inBackground }, { replaceDailyKey }, { exportSigner }, { getChain }] = await Promise.all([
    import('./until/worker-client.ts'), import('./until/chain-ops.ts'), import('./until/signer.ts'), import('./client.ts'),
  ]);
  const renewed = await replaceDailyKey(await getChain(), signer, await inBackground('newDailyKey'));
  await replaceStoredSigner(onPaperOnly(exportSigner(renewed, stored.name, stored.createdAt)));
}

/** A new daily key, put in place by the paper key that is typed in: the words are the proof that the office itself asks. */
export async function changeKey(words: string): Promise<'changed' | 'other-words'> {
  const [{ enrollSigner }, { getChain }] = await Promise.all([import('./until/chain-ops.ts'), import('./client.ts')]);
  const { signer, stored } = await myKeys(), paper = await paperKey(words, stored.paperPk);
  if (!paper) return 'other-words';
  await enrollSigner(await getChain(), signer, stored.name); // a key that never sealed is not known there yet
  await takeNewKey({ ...signer, paper }, stored);
  return 'changed';
}

/** A new device, the same signer: a kept proof says who one was, the 24 words prove it. The key of the lost device stops. */
export async function comeBack(proof: Proof, words: string): Promise<'back' | 'other-words'> {
  const [{ keyHash, whyNot }, { fromHex0x }] = await Promise.all([import('./until/authority.ts'), import('./until/bytes.ts')]);
  const { signer: was, chain } = proof, paper = await paperKey(words, was.paperPk);
  if (!paper || whyNot(was, { chainId: chain.id, contract: chain.contract })) return 'other-words';
  const daily = { publicKey: fromHex0x(was.dailyPk), secretKey: new Uint8Array(0) }; // lost with the old device
  await takeNewKey({ daily, paper, words: '', signerId: was.id.toLowerCase(), first: was.first ?? keyHash(was.dailyPk) }, { name: was.name, createdAt: Math.floor(Date.now() / 1000) });
  return 'back';
}

/** The name an office seals under. It is a label: what makes the office is its key. */
export async function nameOffice(name: string): Promise<void> {
  await myKeys();
  await changeStoredSigner((s) => ({ ...s, name: plainName(name) }));
}
