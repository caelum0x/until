// One seal, looked at again on this device: the signature on the record, and which key made it.
// It never says more than it can see: a key that is not the signer's first or present one was allowed by the chain, not proven here.
import type { ChainClient, SealView } from '../../lib/until/adapter.ts';
import { digestOf } from '../../lib/until/abi.ts';
import { keyHash } from '../../lib/until/authority.ts';
import { askXLayer } from '../../lib/until/precompile.ts';
import { fromHex0x } from '../../lib/until/bytes.ts';
import { signerIdOf, verifyDaily, verifyPaper, DAILY_PK_BYTES, DAILY_SIG_BYTES, PAPER_PK_BYTES, PAPER_SIG_BYTES } from '../../lib/until/signer.ts';

export interface Looked {
  view: SealView;
  state: 'good' | 'revoked' | 'expired';
  signature: 'holds' | 'broken' | 'unseen';
  key: 'first' | 'present' | 'other' | null;
  replaced: boolean;
  /** Asks X Layer's own built-in checks about the signature, straight from this browser. Missing when the signature did not pass here. */
  ask: (() => Promise<boolean>) | null;
}

export async function lookAt(chain: ChainClient, id: string): Promise<Looked | null> {
  const view = await chain.getSeal(id);
  if (!view) return null;
  const { seal, signer } = view, ref = await chain.config(), now = Math.floor(Date.now() / 1000);
  const state = seal.revoked ? 'revoked' : seal.validUntil !== 0 && now > seal.validUntil ? 'expired' : 'good';
  let signature: Looked['signature'] = 'unseen', key: Looked['key'] = null, replaced = false, ask: Looked['ask'] = null;
  if (seal.sealedBy && seal.dailySig && seal.nonce != null) {
    const digest = digestOf(seal.forLife ? 'sealForLife' : 'seal', ref, { ...seal, signerId: seal.signerId });
    const pk = fromHex0x(seal.sealedBy, DAILY_PK_BYTES);
    const daily = verifyDaily(pk, digest, fromHex0x(seal.dailySig, DAILY_SIG_BYTES));
    const paperPk = signer?.paperPk ? fromHex0x(signer.paperPk, PAPER_PK_BYTES) : null;
    const paper = !seal.forLife ? true : seal.paperSig && paperPk ? verifyPaper(paperPk, digest, fromHex0x(seal.paperSig, PAPER_SIG_BYTES)) : null;
    signature = !daily || paper === false ? 'broken' : paper ? 'holds' : 'unseen';
    const dailySig = fromHex0x(seal.dailySig, DAILY_SIG_BYTES), paperSig = seal.forLife && seal.paperSig && paperPk ? fromHex0x(seal.paperSig, PAPER_SIG_BYTES) : null;
    ask = async () => (await askXLayer('daily', pk, digest, dailySig)) && (!paperSig || !paperPk || await askXLayer('paper', paperPk, digest, paperSig));
    const present = (await chain.signer(seal.signerId))?.dailyPkHash.toLowerCase() === keyHash(seal.sealedBy).toLowerCase();
    const first = !!paperPk && signerIdOf(pk, paperPk).toLowerCase() === seal.signerId.toLowerCase();
    key = first ? 'first' : present ? 'present' : 'other';
    replaced = first && !present;
  }
  return { view, state, signature, key, replaced, ask };
}
