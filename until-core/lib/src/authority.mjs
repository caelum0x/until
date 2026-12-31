// Why may this key sign for this signer? A signer is named after the first daily key and the paper key, for ever.
// A later key says who put it there: the paper key (a changed daily key) or the daily key (a clerk). Both sentences travel in the proof.
// The same rules as until-app/src/lib/until/authority.ts. Offline: whether a clerk was dismissed later, only the chain can say.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, concatBytes } from './bytes.mjs';
import { digestRotate, digestAppoint } from './digest.mjs';
import { verifyDaily, verifyPaper, ML_PK_LEN, ML_SIG_LEN, SLH_PK_LEN, SLH_SIG_LEN } from './pqverify.mjs';

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export const keyHash = (pk) => bytesToHex(keccak_256(hexToBytes(pk, ML_PK_LEN)));

/**
 * May signer.dailyPk sign for signer.id, and as what? chain = { chainId, contract }
 * missing: null or a sentence. permits: for a clerk every permit of the office whose own signature holds; null for the signer's own key.
 */
export function judge(signer, chain) {
  const no = (missing) => ({ missing, permits: null });
  const first = signer.first ?? keyHash(signer.dailyPk);
  const paperPk = hexToBytes(signer.paperPk, SLH_PK_LEN);
  if (!same(bytesToHex(keccak_256(concatBytes(hexToBytes(first, 32), paperPk))), signer.id)) return no('signer.id does not match the two public keys');
  const because = Array.isArray(signer.because) ? signer.because : [];
  if (because.length > 4) return no('signer.because is too long');

  const isDaily = (pk) => same(keyHash(pk), first) || because.some((b) => b.is === 'changed' && same(b.newDailyPk, pk) && verifyPaper(
    paperPk, hexToBytes(b.paperSig, SLH_SIG_LEN), digestRotate({ ...chain, signerId: signer.id, newDailyPk: b.newDailyPk, epoch: b.epoch }),
  ));
  const appoints = (b, pk) => b.is === 'appointed' && same(b.clerkPk, pk) && isDaily(b.dailyPk) && verifyDaily(
    hexToBytes(b.dailyPk, ML_PK_LEN), hexToBytes(b.dailySig, ML_SIG_LEN),
    digestAppoint({ ...chain, signerId: signer.id, clerkPk: b.clerkPk, until: b.until, maxDocuments: b.maxDocuments, nonce: b.nonce }),
  );
  if (isDaily(signer.dailyPk)) return { missing: null, permits: null };
  const permits = because.filter((b) => appoints(b, signer.dailyPk));
  return permits.length ? { missing: null, permits } : no('this key was never put in place by the signer');
}

/** null when the key may sign, otherwise what is missing. */
export const whyNot = (signer, chain) => judge(signer, chain).missing;

/** Only for showing: how this key came to sign. It decides nothing. Ask whyNot() first; this one believes what is written. */
export function getAuthorityStatus(signer) {
  const because = Array.isArray(signer.because) ? signer.because : [];
  const clerk = because.find((b) => b.is === 'appointed' && same(b.clerkPk, signer.dailyPk));
  if (clerk) return { type: 'appointed', clerkPk: clerk.clerkPk, until: clerk.until, maxDocuments: clerk.maxDocuments };
  const changed = because.find((b) => b.is === 'changed' && same(b.newDailyPk, signer.dailyPk));
  if (changed) return { type: 'rotated', epoch: changed.epoch, newDailyPk: changed.newDailyPk };
  return { type: 'original' };
}
