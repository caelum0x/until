// Why may this key sign for this signer? A signer is named after the first daily key and the paper key, for ever.
// A later key says who put it there: the paper key (a changed daily key) or the daily key (a clerk). Both sentences travel inside the proof,
// so an office that changed its key, and each of its clerks, can still be checked in 2050 without any chain.
import { digestOf, type ChainRef } from './abi.ts';
import { fromHex0x, toHex, concatBytes } from './bytes.ts';
import { keccak } from './hash.ts';
import { verifyDaily, verifyPaper, DAILY_PK_BYTES, DAILY_SIG_BYTES, PAPER_PK_BYTES, PAPER_SIG_BYTES } from './signer.ts';

/** What the paper key signed: this is the daily key from now on. */
export interface Changed { is: 'changed'; newDailyPk: string; epoch: number; paperSig: string }
/** What the daily key signed: this clerk may seal for us, so long, so many. */
export interface Appointed { is: 'appointed'; clerkPk: string; until: number; maxDocuments: number; nonce: string; dailyPk: string; dailySig: string }
export type Because = Changed | Appointed;

export interface Named {
  id: string;
  dailyPk: string; // the key that signed
  paperPk: string;
  /** keccak256 of the first daily key; left out while the first one is still the one that signs */
  first?: string;
  because?: Because[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const keyHash = (pk: string) => toHex(keccak(fromHex0x(pk, DAILY_PK_BYTES)));

type Judged = { missing: 'signer-id' | 'key-not-allowed' } | { missing: null; clerk: Appointed | null; /** every permit whose own signature holds, the widest first */ permits: Appointed[] };

/** May this key sign, and as what? Only a sentence whose own signature holds is believed, however many stand beside it. */
export function judge(signer: Named, chain: ChainRef): Judged {
  const first = signer.first ?? keyHash(signer.dailyPk), paperPk = fromHex0x(signer.paperPk, PAPER_PK_BYTES);
  if (!same(toHex(keccak(concatBytes(fromHex0x(first, 32), paperPk))), signer.id)) return { missing: 'signer-id' };
  const because = signer.because ?? [];
  if (because.length > 4) return { missing: 'key-not-allowed' }; // two are the most anybody needs

  const isDaily = (pk: string) => same(keyHash(pk), first) || because.some((b) => b.is === 'changed' && same(b.newDailyPk, pk) &&
    verifyPaper(paperPk, digestOf('rotate', chain, { signerId: signer.id, newDailyPk: b.newDailyPk, epoch: b.epoch }), fromHex0x(b.paperSig, PAPER_SIG_BYTES)));
  const appoints = (b: Because, pk: string): b is Appointed => b.is === 'appointed' && same(b.clerkPk, pk) && isDaily(b.dailyPk) &&
    verifyDaily(fromHex0x(b.dailyPk, DAILY_PK_BYTES), digestOf('appoint', chain, { signerId: signer.id, clerkPk: b.clerkPk, until: b.until, maxDocuments: b.maxDocuments, nonce: b.nonce }), fromHex0x(b.dailySig, DAILY_SIG_BYTES));
  if (isDaily(signer.dailyPk)) return { missing: null, clerk: null, permits: [] };
  const said = because.filter((b): b is Appointed => appoints(b, signer.dailyPk)).sort((a, b) => b.maxDocuments - a.maxDocuments);
  return said.length ? { missing: null, clerk: said[0]!, permits: said } : { missing: 'key-not-allowed' };
}

/** null when the key may sign, otherwise what is missing. */
export const whyNot = (signer: Named, chain: ChainRef) => judge(signer, chain).missing;
