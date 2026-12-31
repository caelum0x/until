// Everything one does with the chain: enroll once, sign with the number the chain expects, send, check the result here again.
import { digestOf, type CallName } from './abi.ts';
import type { ChainClient, TxResult } from './adapter.ts';
import { ChainError } from './sealbook.ts';
import type { KeyPair, Signer } from './signer.ts';
import { inBackground, sha256Of } from './worker-client.ts';
import { keyHash, type Appointed, type Because } from './authority.ts';
import { sealOne, sealMany, signDigest, verifyHashed, type Proof, type SealOpts, type SealManyItem, type SealManyOutput } from './proof.ts';
import { documentLeaf, leafOfBytes } from './hash.ts';
import { STANDIN_CHAIN } from './config.ts';
import { fromHex0x, toHex } from './bytes.ts';

/** Known to the chain, or made known now. Two tabs that do it at once are fine: the second is told so and goes on. */
export async function enrollSigner(chain: ChainClient, signer: Signer, name = ''): Promise<string> {
  if (await chain.signer(signer.signerId)) return signer.signerId;
  // a clerk never enrolls: an office the chain does not know cannot have appointed anybody
  if (signer.because?.some((b) => b.is === 'appointed')) throw new ChainError('not-enrolled', 'the chain does not know this office');
  const paperPk = toHex(signer.paper.publicKey);
  const args = {
    dailyPk: toHex(signer.daily.publicKey), paperPk,
    dailySig: toHex(await inBackground('signDaily', signer.daily, digestOf('enroll', await chain.config(), { paperPk }))),
    ...(name ? { name } : {}),
  };
  await chain.send('enroll', args).catch((e) => {
    if (!(e instanceof ChainError && e.code === 'already-enrolled')) throw e;
  });
  return signer.signerId;
}

async function nextNonce(chain: ChainClient, signerId: string): Promise<string> {
  const s = await chain.signer(signerId);
  if (!s) throw new ChainError('not-enrolled', 'this signer is not enrolled', 'enroll the signer first');
  return s.nonce;
}

/** Signs with the number the chain expects. If another message of the same signer was faster, it is signed once more. */
async function inTurn<T>(chain: ChainClient, signerId: string, go: (nonce: string) => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    try {
      return await go(await nextNonce(chain, signerId));
    } catch (e) {
      if (left === 0 || !(e instanceof ChainError && e.code === 'nonce')) throw e;
    }
  }
}

export async function submitProof(chain: ChainClient, proof: Proof): Promise<Proof> {
  const ref = await chain.config();
  if (proof.chain.id !== ref.chainId || proof.chain.contract.toLowerCase() !== ref.contract.toLowerCase()) {
    throw new ChainError('bad-args', 'the proof was made for another chain', 'seal the document again on this chain');
  }
  const { seal, signer, signature } = proof;
  if (seal.forLife && !signature.paper) throw new ChainError('needs-paper', 'a seal for life needs the paper signature');
  const res = await chain.send(seal.forLife ? 'sealForLife' : 'seal', {
    signerId: signer.id, root: seal.root, count: seal.count, kind: seal.kind, validUntil: seal.validUntil, nonce: seal.nonce,
    dailyPk: signer.dailyPk, dailySig: signature.daily, ...(seal.forLife ? { paperSig: signature.paper } : {}),
  });
  if (!res.sealId) throw new ChainError('bad-args', 'the chain gave the seal no number', 'look the transaction up before sealing again');
  return {
    ...proof,
    seal: { ...seal, id: String(res.sealId) },
    chain: { id: ref.chainId, contract: ref.contract, tx: res.tx, block: res.block ?? 0, time: res.at ?? 0, ...(ref.standin ? { standin: true } : {}) },
  };
}

/** What the chain says of a proof. "other": it has a seal with this number, but not this one. "not-in-it": it is this one, the paper is not. "elsewhere": the file names another contract. */
export interface Said { is: 'stands' | 'taken-back' | 'run-out' | 'unknown' | 'other' | 'not-in-it' | 'elsewhere' | 'practice'; sealedAt?: number; /** the name given when this signer was first seen here */ name?: string; /** who asked: this browser at the chain itself, or our server */ by?: 'browser' | 'server' }

/** The browser asks the chain itself. Our server is asked only when the chain does not answer, and for the name, which no chain knows. */
async function heard(chain: ChainClient, proof: Proof, leaf: string) {
  const own = await chain.direct?.() ?? null, id = proof.seal.id;
  if (own) {
    const answer = await Promise.all([own.seal(id), own.check(id, leaf, proof.path)]).catch((e) => { console.warn('the chain did not answer this browser', e); return null; });
    if (answer) {
      const known = answer[0] && await chain.getSeal(id).catch(() => null);
      // a name is taken from us only for the very signer the chain has named
      const name = known && known.seal.signerId.toLowerCase() === answer[0]!.signerId.toLowerCase() ? known.signer?.name ?? '' : '';
      return { by: 'browser' as const, seal: answer[0], state: answer[1], name };
    }
  }
  const [view, state] = await Promise.all([chain.getSeal(id), chain.check(id, leaf, proof.path)]);
  return { by: 'server' as const, seal: view?.seal ?? null, state, name: view?.signer?.name ?? '' };
}

/** `leaf` is made from the paper in hand. The number alone proves nothing: the seal behind it must be this signer's, over these papers. */
export async function askChain(chain: ChainClient, proof: Proof, leaf: string): Promise<Said> {
  const ref = await chain.config(), low = (hex: string) => hex.toLowerCase();
  if (proof.chain.id !== ref.chainId || low(proof.chain.contract) !== low(ref.contract)) return { is: low(proof.chain.contract) === STANDIN_CHAIN.contract ? 'practice' : 'elsewhere' };
  if (!proof.seal.id) return { is: 'unknown' };
  const { by, seal, state, name } = await heard(chain, proof, leaf);
  if (!seal || state === 0) return { is: 'unknown', by };
  const said = proof.seal;
  const same = low(seal.signerId) === low(proof.signer.id) && low(seal.root) === low(said.root) && seal.count === said.count && seal.kind === said.kind && seal.forLife === said.forLife && seal.validUntil === said.validUntil;
  if (!same) return { is: 'other', by };
  return { is: state === 1 ? 'stands' : state === 2 ? 'taken-back' : state === 3 ? 'run-out' : 'not-in-it', sealedAt: seal.sealedAt, name, by };
}

const rest = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A receipt is only a message. The seal is looked up under the number it names, and the time is the chain's. */
async function confirmed(chain: ChainClient, proof: Proof, leaf: string): Promise<Proof> {
  for (let left = 8; ; left--) {
    const said = await askChain(chain, proof, leaf).catch((e) => { if (e instanceof ChainError && e.code === 'unreachable') return null; throw e; });
    if (said?.sealedAt && (said.is === 'stands' || said.is === 'run-out')) return { ...proof, chain: { ...proof.chain, time: said.sealedAt } };
    if (said && said.is !== 'unknown') throw new ChainError('other-answer', 'the number we were given belongs to another seal');
    if (left === 0) {
      if (!said) return proof; // the connection is gone since the receipt; "still the same?" asks again later
      throw new ChainError('other-answer', 'the chain does not know the seal we were told of');
    }
    await rest(500);
  }
}

export async function sealWithChain(chain: ChainClient, signer: Signer, bytes: Uint8Array, opts: SealOpts = {}): Promise<Proof> {
  const ref = await chain.config();
  await enrollSigner(chain, signer, opts.signerName);
  const sealed = await inTurn(chain, signer.signerId, async (nonce) => submitProof(chain, await sealOne(signer, bytes, { ...opts, nonce, chain: ref })));
  const digest = await sha256Of(bytes), check = verifyHashed(sealed, digest, bytes.length);
  if (!check.ok) throw new Error(`the new proof did not verify: ${check.reasons.join(', ')}`);
  return confirmed(chain, sealed, toHex(documentLeaf(digest)));
}

/** A whole folder under one signature. The files are read once; when the number has moved on, only the root is signed again. */
export async function sealManyWithChain(
  chain: ChainClient,
  signer: Signer,
  items: AsyncIterable<SealManyItem>,
  opts: SealOpts = {},
  onProgress?: (done: number) => void,
): Promise<SealManyOutput[]> {
  const ref = await chain.config();
  await enrollSigner(chain, signer, opts.signerName);
  const nonce = await nextNonce(chain, signer.signerId);
  const out: SealManyOutput[] = [];
  for await (const item of sealMany(signer, items, { ...opts, nonce, chain: ref })) {
    out.push(item);
    onProgress?.(out.length);
  }
  const first = out[0].proof;
  const sent = await inTurn(chain, signer.signerId, async (now) => submitProof(chain, now === first.seal.nonce ? first : await signAgain(signer, first, now)));
  const { chain: where, seal, signature } = await confirmed(chain, sent, toHex(documentLeaf(fromHex0x(first.document.sha256, 32))));
  return out.map((o) => ({ ...o, proof: { ...o.proof, seal: { ...o.proof.seal, id: seal.id, nonce: seal.nonce }, signature, chain: where } }));
}

async function signAgain(signer: Signer, proof: Proof, nonce: string): Promise<Proof> {
  const seal = { ...proof.seal, nonce };
  const digest = digestOf(seal.forLife ? 'sealForLife' : 'seal', { chainId: proof.chain.id, contract: proof.chain.contract }, { ...seal, signerId: signer.signerId });
  return { ...proof, seal, signature: await signDigest(signer, digest, seal.forLife) };
}

type Signing = { call: CallName; args: Record<string, unknown>; paper?: boolean };

/** Any other message of the signer that carries a number: appoint, dismiss, revoke, revokeForLife, bind. */
async function sendSigned(chain: ChainClient, signer: Signer, { call, args, paper }: Signing): Promise<TxResult & { args: Record<string, unknown> }> {
  const ref = await chain.config();
  return inTurn(chain, signer.signerId, async (nonce) => {
    const digest = digestOf(call, ref, { ...args, nonce });
    const signed = await signDigest(signer, digest, !!paper);
    const whole = {
      ...args, nonce, dailyPk: toHex(signer.daily.publicKey), dailySig: signed.daily,
      ...(signed.paper ? { paperSig: signed.paper } : {}),
    };
    return { ...(await chain.send(call, whole)), args: whole };
  });
}

/** What an office hands to its clerk: who the office is, and the sentence that lets this key seal for it. No secret is in it. */
export interface Appointment { v: 1; id: string; paperPk: string; first: string; name: string; because: Because[] }

export async function appointClerk(chain: ChainClient, office: Signer, clerkPk: string, until: number, maxDocuments: number, name = ''): Promise<Appointment> {
  const { args } = await sendSigned(chain, office, { call: 'appoint', args: { signerId: office.signerId, clerkPk, until, maxDocuments } });
  const said: Appointed = { is: 'appointed', clerkPk, until, maxDocuments, nonce: String(args.nonce), dailyPk: String(args.dailyPk), dailySig: String(args.dailySig) };
  return { v: 1, id: office.signerId, paperPk: toHex(office.paper.publicKey), first: office.first ?? keyHash(said.dailyPk), name, because: [...(office.because ?? []), said] };
}

/** The clerk's own key, sealing in the name of the office. It has no paper key, so nothing for life and nothing taken back. */
export function clerkOf(a: Appointment, daily: KeyPair): Signer {
  if (!a.because.some((b) => b.is === 'appointed' && b.clerkPk.toLowerCase() === toHex(daily.publicKey))) throw new ChainError('unauthorized-key', 'this appointment was made for another key');
  return { daily, paper: { publicKey: fromHex0x(a.paperPk, 32), secretKey: new Uint8Array(0) }, words: '', signerId: a.id, first: a.first, because: a.because };
}

export const dismissClerk = (chain: ChainClient, office: Signer, clerkPk: string) =>
  sendSigned(chain, office, { call: 'dismiss', args: { signerId: office.signerId, clerkPk } });

/** A seal for life is taken back by both keys, every other one by the daily key. */
export const revokeSeal = (chain: ChainClient, signer: Signer, proof: Pick<Proof, 'seal'>, reasonHash: string) =>
  sendSigned(chain, signer, { call: proof.seal.forLife ? 'revokeForLife' : 'revoke', args: { sealId: proof.seal.id, reasonHash }, paper: proof.seal.forLife });

export const bindToken = (chain: ChainClient, signer: Signer, to: string) =>
  sendSigned(chain, signer, { call: 'bind', args: { signerId: signer.signerId, to } });

/** A new daily key, put in place by the paper key alone. It has its own count, so a thief with the old key cannot hold it up. */
export async function replaceDailyKey(chain: ChainClient, signer: Signer, next: KeyPair): Promise<Signer> {
  const s = await chain.signer(signer.signerId);
  if (!s) throw new ChainError('not-enrolled', 'this signer is not enrolled');
  const args = { signerId: signer.signerId, newDailyPk: toHex(next.publicKey), epoch: s.epoch };
  const paperSig = toHex(await inBackground('signPaper', signer.paper, digestOf('rotate', await chain.config(), args)));
  await chain.send('rotate', { ...args, paperSig });
  // the paper key alone vouches for the new one, so the sentences about older keys can go
  return { ...signer, daily: next, first: signer.first ?? keyHash(toHex(signer.daily.publicKey)), because: [{ is: 'changed', newDailyPk: args.newDailyPk, epoch: s.epoch, paperSig }] };
}

/** Asks the chain itself: the leaf is built from the bytes in hand, never taken from the proof. */
export async function checkProofOnChain(chain: ChainClient, proof: Proof, bytes: Uint8Array): Promise<{ state: number; leaf: string }> {
  const leaf = toHex(leafOfBytes(bytes));
  return { state: await chain.check(proof.seal.id, leaf, proof.path), leaf };
}
