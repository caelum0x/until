// The attacks of the page for judges. Each one signs for real and goes to the same relay and contract as every letter.
// The keys are made for the page and used for nothing else; the device's own keys are never touched.
// "refused" is said only for a refusal about the key, the signature or the number: a network fault or a limit is no proof.
import type { ChainClient } from '../../lib/until/adapter.ts';
import { digestOf } from '../../lib/until/abi.ts';
import { keyHash } from '../../lib/until/authority.ts';
import { ChainError } from '../../lib/until/sealbook.ts';
import { replaceDailyKey, sealWithChain } from '../../lib/until/chain-ops.ts';
import { sealOne, signDigest, verify, type Proof } from '../../lib/until/proof.ts';
import type { KeyPair, Signer } from '../../lib/until/signer.ts';
import { inBackground } from '../../lib/until/worker-client.ts';
import { leafOfBytes } from '../../lib/until/hash.ts';
import { toHex, utf8 } from '../../lib/until/bytes.ts';

export const ATTACKS = ['twice', 'letter', 'clerk', 'name', 'oldKey'] as const;
export type Attack = (typeof ATTACKS)[number];

export type Step =
  | 'sentAgain' | 'changedOffline' | 'changedChain' | 'appointForged' | 'clerkUnappointed' | 'clerkFile'
  | 'nameChain' | 'nameFile' | 'oldChain' | 'oldFile';
/** passed: the attack got through. limit: not a fault of the attack's making, stated as it is. */
export interface Result { step: Step; got: 'refused' | 'passed' | 'limit'; said: string }

export const SIGNER_NAME = 'Judges page test';
const LETTER = 'A letter signed on the page for judges, so that it can be attacked.';

interface Victim { signer: Signer; bytes: Uint8Array; proof: Proof }

async function makeVictim(chain: ChainClient): Promise<Victim> {
  const signer = await inBackground('newSigner');
  const bytes = utf8(`${LETTER}\n${new Date().toISOString()}`);
  return { signer, bytes, proof: await sealWithChain(chain, signer, bytes, { name: 'test-letter.txt', kind: 0, signerName: SIGNER_NAME }) };
}

let kept: { chain: ChainClient; made: Promise<Victim> } | null = null;
function victim(chain: ChainClient): Promise<Victim> {
  if (kept?.chain !== chain) {
    const made = makeVictim(chain).catch((e) => { kept = null; throw e; });
    kept = { chain, made };
  }
  return kept.made;
}

const REFUSALS = ['nonce', 'replay', 'nonce-used', 'unauthorized-key', 'invalid-signature', 'epoch'];
const told = (e: unknown) => (e instanceof ChainError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e));

/** Sends what must be refused. Anything else than a refusal or an acceptance stops the attack with its own words. */
async function mustFail(step: Step, send: () => Promise<{ tx: string }>): Promise<Result> {
  try {
    const { tx } = await send();
    return { step, got: 'passed', said: `transaction ${tx}` };
  } catch (e) {
    if (e instanceof ChainError && REFUSALS.includes(e.code)) return { step, got: 'refused', said: told(e) };
    throw e;
  }
}

const sealArgs = (p: Proof) => ({
  signerId: p.signer.id, root: p.seal.root, count: p.seal.count, kind: p.seal.kind, validUntil: p.seal.validUntil, nonce: p.seal.nonce,
  dailyPk: p.signer.dailyPk, dailySig: p.signature.daily,
});
const nonceOf = async (chain: ChainClient, id: string) => (await chain.signer(id))!.nonce;
/** A stranger who puts another signer's name and paper key on a seal signed with its own key. */
const posing = (as: Signer, key: KeyPair): Signer => ({ ...as, daily: key, paper: { publicKey: as.paper.publicKey, secretKey: new Uint8Array(0) } });
const fileCheck = (step: Step, proof: Proof, bytes: Uint8Array): Result => {
  const v = verify(proof, bytes);
  return { step, got: v.ok ? 'passed' : 'refused', said: v.ok ? 'verify: ok' : `verify: ${v.reasons.join(', ')}` };
};

const run: Record<Attack, (chain: ChainClient) => Promise<Result[]>> = {
  async twice(chain) {
    const { signer, proof } = await victim(chain);
    const before = await nonceOf(chain, signer.signerId);
    let out: Result;
    try {
      const again = await chain.send('seal', sealArgs(proof));
      const nothingNew = String(again.sealId) === proof.seal.id && (await nonceOf(chain, signer.signerId)) === before;
      out = { step: 'sentAgain', got: nothingNew ? 'refused' : 'passed', said: `seal ${again.sealId}, transaction ${again.tx}` };
    } catch (e) {
      if (!(e instanceof ChainError && REFUSALS.includes(e.code))) throw e;
      out = { step: 'sentAgain', got: 'refused', said: told(e) };
    }
    return [out];
  },

  async letter(chain) {
    const { bytes, proof } = await victim(chain);
    const changed = bytes.slice();
    changed[0] = 'a'.charCodeAt(0); // "A letter" -> "a letter": one letter of the text
    const state = await chain.check(proof.seal.id, toHex(leafOfBytes(changed)), proof.path);
    return [
      fileCheck('changedOffline', proof, changed),
      { step: 'changedChain', got: state === 1 ? 'passed' : 'refused', said: `check(${proof.seal.id}) = ${state}` },
    ];
  },

  async clerk(chain) {
    const { signer, proof } = await victim(chain);
    const ref = await chain.config(), stranger = await inBackground('newDailyKey'), bytes = utf8('A paper the office never saw.');
    const terms = { signerId: signer.signerId, clerkPk: toHex(stranger.publicKey), until: Math.floor(Date.now() / 1000) + 3600, maxDocuments: 100, nonce: await nonceOf(chain, signer.signerId) };
    const forged = toHex(await inBackground('signDaily', stranger, digestOf('appoint', ref, terms)));
    const appoint = await mustFail('appointForged', () => chain.send('appoint', { ...terms, dailyPk: proof.signer.dailyPk, dailySig: forged }));
    const paper = await sealOne(posing(signer, stranger), bytes, { kind: 1, nonce: terms.nonce, chain: ref, signerName: SIGNER_NAME });
    const seal = await mustFail('clerkUnappointed', () => chain.send('seal', sealArgs(paper)));
    const file: Proof = {
      ...paper,
      signer: { ...paper.signer, first: keyHash(proof.signer.dailyPk), because: [{ is: 'appointed', clerkPk: terms.clerkPk, until: terms.until, maxDocuments: terms.maxDocuments, nonce: terms.nonce, dailyPk: proof.signer.dailyPk, dailySig: forged }] },
    };
    return [appoint, seal, fileCheck('clerkFile', file, bytes)];
  },

  async name(chain) {
    const { signer, proof } = await victim(chain);
    const ref = await chain.config(), stranger = await inBackground('newDailyKey'), bytes = utf8('A deed in somebody else’s name.');
    const nonce = await nonceOf(chain, signer.signerId);
    const paper = await sealOne(posing(signer, stranger), bytes, { kind: 1, nonce, chain: ref, signerName: SIGNER_NAME });
    const direct = await mustFail('nameChain', () => chain.send('seal', sealArgs(paper)));
    // the stronger forgery: the file also claims the true signer's first key, which anybody may read
    const signed = await signDigest(posing(signer, stranger), digestOf('seal', ref, sealArgs(paper)), false);
    const file: Proof = { ...paper, signature: signed, signer: { ...paper.signer, first: keyHash(proof.signer.dailyPk), because: [] } };
    return [direct, fileCheck('nameFile', file, bytes)];
  },

  async oldKey(chain) {
    const own = await makeVictim(chain); // its key is replaced, so it serves this attack only
    const ref = await chain.config(), bytes = utf8('Signed with the key that was replaced.');
    await replaceDailyKey(chain, own.signer, await inBackground('newDailyKey'));
    const paper = await sealOne(own.signer, bytes, { kind: 1, nonce: await nonceOf(chain, own.signer.signerId), chain: ref, signerName: SIGNER_NAME });
    const direct = await mustFail('oldChain', () => chain.send('seal', sealArgs(paper)));
    // a file alone cannot know of the change: shown as the limit it is
    const offline = verify(paper, bytes);
    return [direct, { step: 'oldFile', got: offline.ok ? 'limit' : 'refused', said: offline.ok ? 'verify: ok' : `verify: ${offline.reasons.join(', ')}` }];
  },
};

export const attack = (which: Attack, chain: ChainClient) => run[which](chain);
