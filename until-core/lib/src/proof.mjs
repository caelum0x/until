// The proof file (*.until): written by the signer, read offline by anyone.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from './bytes.mjs';
import { DEFAULT_CHAIN_ID, toBig } from './digest.mjs';
import { prepareSeal } from './calls.mjs';
import { leafHash, MerkleBuilder, MAX_DOCUMENTS } from './merkle.mjs';
import { verify, verifyOnChain, proofLeaf } from './verify.mjs';

export { verify, verifyOnChain, proofLeaf };

function sha256Hex(bytes) {
  return bytesToHex(sha256(bytes));
}

export function proofToCall(proof) {
  const isLife = !!proof.seal.forLife;
  const args = {
    signerId: proof.signer.id,
    root: proof.seal.root,
    count: proof.seal.count,
    kind: proof.seal.kind,
    validUntil: proof.seal.validUntil,
    nonce: String(proof.seal.nonce),
    dailyPk: proof.signer.dailyPk,
    dailySig: proof.signature.daily,
  };
  if (isLife) args.paperSig = proof.signature.paper;
  return { call: isLife ? 'sealForLife' : 'seal', args };
}

function chainOpts(opts) {
  if (!opts || !opts.contract) throw new Error('opts.contract is required');
  return { chainId: opts.chainId ?? DEFAULT_CHAIN_ID, contract: opts.contract };
}

function buildProof({ signer, doc, path, sealFields, signature, chain, signerName }) {
  return {
    v: 1,
    document: { sha256: doc.sha256, name: doc.name, bytes: doc.bytes },
    path,
    seal: sealFields,
    signer: {
      id: signer.signerId || signer.id,
      dailyPk: signer.dailyPk,
      paperPk: signer.paperPk,
      name: signerName || signer.name || '',
    },
    signature,
    chain,
  };
}

export function sealOne(signer, bytes, opts = {}) {
  if (!(bytes instanceof Uint8Array)) throw new Error('bytes must be a Uint8Array');
  if (!signer || !signer.signerId) throw new Error('signer required');
  const { chainId, contract } = chainOpts(opts);
  const sha = sha256Hex(bytes);
  const leaf = bytesToHex(leafHash(sha));
  const kind = opts.kind ?? 1;
  const count = 1;
  const validUntil = Number(opts.validUntil ?? 0);
  const nonce = toBig(opts.nonce ?? 0);
  const forLife = !!opts.forLife;
  const prep = prepareSeal(signer, { root: leaf, count, kind, validUntil, nonce, chainId, contract, forLife });
  return buildProof({
    signer: { signerId: signer.signerId, dailyPk: prep.dailyPk, paperPk: bytesToHex(signer.paper.publicKey), name: signer.name },
    doc: { sha256: sha, name: opts.name || 'document', bytes: bytes.length },
    path: [],
    sealFields: { id: null, root: prep.args.root, count, kind, forLife, validUntil, nonce: nonce.toString() },
    signature: { daily: prep.dailySig, paper: forLife ? prep.paperSig : null },
    chain: { id: chainId, contract, tx: null, block: null, time: null },
    signerName: opts.signerName,
  });
}

// Streams documents: only 32-byte leaves and small metadata stay in memory, never file bytes.
export async function sealMany(signer, docs, opts = {}) {
  if (!signer || !signer.signerId) throw new Error('signer required');
  if (!docs || typeof docs[Symbol.asyncIterator] !== 'function') {
    if (docs && typeof docs[Symbol.iterator] === 'function') {
      const arr = Array.from(docs);
      docs = (async function* () {
        for (const d of arr) yield d;
      })();
    } else {
      throw new Error('docs must be an async iterable of {name, bytes}');
    }
  }
  const { chainId, contract } = chainOpts(opts);
  const builder = new MerkleBuilder();
  const meta = [];
  let totalBytes = 0;
  for await (const doc of docs) {
    if (!doc || !(doc.bytes instanceof Uint8Array)) throw new Error('each document needs name and bytes');
    const sha = sha256Hex(doc.bytes);
    builder.add(leafHash(sha));
    meta.push({ sha256: sha, name: doc.name || `document-${meta.length + 1}`, bytes: doc.bytes.length });
    totalBytes += doc.bytes.length;
    if (opts.onProgress) opts.onProgress(builder.count, totalBytes);
  }
  if (builder.count === 0) throw new Error('no documents to seal');
  if (builder.count > MAX_DOCUMENTS) throw new Error(`a seal holds at most ${MAX_DOCUMENTS} documents`);
  const root = bytesToHex(builder.finish());
  const count = builder.count;
  const kind = count === 1 ? (opts.kind ?? 1) : 2;
  const validUntil = Number(opts.validUntil ?? 0);
  const nonce = toBig(opts.nonce ?? 0);
  const forLife = !!opts.forLife;
  const prep = prepareSeal(signer, { root, count, kind, validUntil, nonce, chainId, contract, forLife });
  const dailyPk = prep.dailyPk;
  const paperPk = bytesToHex(signer.paper.publicKey);
  const signature = { daily: prep.dailySig, paper: forLife ? prep.paperSig : null };
  const sealFields = { id: null, root, count, kind, forLife, validUntil, nonce: nonce.toString() };
  const chain = { id: chainId, contract, tx: null, block: null, time: null };
  const signerBlock = { signerId: signer.signerId, dailyPk, paperPk, name: signer.name, because: opts.because };
  return {
    root,
    count,
    kind,
    totalBytes,
    documents: meta,
    call: prep.call,
    digest: prep.digest,
    signature,
    seal: sealFields,
    proofFor(index) {
      if (typeof index !== 'number') throw new Error('proofFor takes a document index');
      const doc = meta[index];
      if (!doc) throw new Error('document index out of range');
      return buildProof({
        signer: signerBlock,
        doc,
        path: builder.pathFor(index),
        sealFields: { ...sealFields },
        signature: { ...signature },
        chain: { ...chain },
        signerName: opts.signerName,
      });
    },
    proofForName(name) {
      const i = meta.findIndex((m) => m.name === name);
      if (i < 0) throw new Error('no document named ' + name);
      return this.proofFor(i);
    },
  };
}

// Writes what the chain told us back into the proof: id from the event, tx, block, time.
export function applyReceipt(proof, receipt) {
  const out = JSON.parse(JSON.stringify(proof));
  if (receipt.id !== undefined && receipt.id !== null) out.seal.id = String(receipt.id);
  if (receipt.tx !== undefined) out.chain.tx = receipt.tx;
  if (receipt.block !== undefined) out.chain.block = receipt.block;
  if (receipt.time !== undefined) out.chain.time = receipt.time;
  return out;
}
