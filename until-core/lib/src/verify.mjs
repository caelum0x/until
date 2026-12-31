// Offline verification of a proof file against its document, and optional on-chain check.
// This module does not sign and does not know the 24 words, so the verifier page can inline it.
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8Encode, concatBytes } from './bytes.mjs';
import { encodeAbi } from './abi.mjs';
import { digestSeal, toBig, DEFAULT_RPC } from './digest.mjs';
import { verifyDaily, verifyPaper, ML_PK_LEN, ML_SIG_LEN, SLH_PK_LEN, SLH_SIG_LEN } from './pqverify.mjs';
import { judge, getAuthorityStatus } from './authority.mjs';
import { leafHash, maxDepth, foldPath, MAX_DOCUMENTS } from './merkle.mjs';

export { getAuthorityStatus };

function hex32(value, what) {
  if (typeof value !== 'string') throw new Error(`${what} must be a 0x hex string`);
  return bytesToHex(hexToBytes(value, 32));
}

function sha256Hex(bytes) {
  return bytesToHex(sha256(bytes));
}

export function proofLeaf(proof) {
  return leafHash(proof.document.sha256);
}

export function verify(proof, bytes, opts = {}) {
  const reasons = [];
  const bad = (r) => reasons.push(r);
  try {
    if (!proof || typeof proof !== 'object') return { ok: false, reasons: ['proof is not an object'] };
    if (proof.v !== 1) bad(`unknown proof version ${proof.v}`);
    if (!(bytes instanceof Uint8Array)) bad('document bytes missing');
    const doc = proof.document || {};
    const seal = proof.seal || {};
    const signer = proof.signer || {};
    const signature = proof.signature || {};
    const chain = proof.chain || {};

    const shaReal = bytes instanceof Uint8Array ? sha256Hex(bytes) : null;
    const wantSha = hex32(doc.sha256, 'document.sha256');
    if (shaReal && shaReal !== wantSha) bad('document bytes do not match document.sha256');
    if (bytes instanceof Uint8Array && doc.bytes !== bytes.length) bad('document.bytes does not match the file size');

    const count = Number(seal.count);
    const kind = Number(seal.kind);
    const validUntil = Number(seal.validUntil);
    const forLife = !!seal.forLife;
    if (!Number.isInteger(count) || count < 1 || count > MAX_DOCUMENTS) bad('seal.count out of range');
    if (!Number.isInteger(kind) || kind < 0 || kind > 2) bad('seal.kind out of range');
    if (kind !== 2 && count !== 1) bad('only a batch may hold more than one document');
    if (forLife && validUntil !== 0) bad('a for-life seal must have validUntil 0');

    const root = hex32(seal.root, 'seal.root');
    const leaf = hex32(bytesToHex(leafHash(wantSha)), 'leaf');
    const path = Array.isArray(proof.path) ? proof.path.map((p, i) => hex32(p, `path[${i}]`)) : null;
    if (!path) bad('path is not an array');
    if (path && Number.isInteger(count) && count >= 1) {
      const wantLen = count === 1 ? 0 : maxDepth(count);
      if (path.length !== wantLen) bad(`path has ${path.length} steps, this seal needs ${wantLen}`);
      if (path.length === wantLen) {
        const folded = bytesToHex(foldPath(leaf, path));
        if (folded !== root) bad('the document is not in this seal: path does not reach the root');
      }
    }

    const dailyPk = hexToBytes(signer.dailyPk);
    const paperPk = hexToBytes(signer.paperPk, SLH_PK_LEN);
    if (dailyPk.length !== ML_PK_LEN) bad('signer.dailyPk has the wrong length');
    if (!Number.isInteger(chain.id) || chain.id <= 0) bad('chain.id missing');
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(chain.contract || ''))) bad('chain.contract missing');
    const judged = judge(signer, { chainId: chain.id, contract: chain.contract });
    if (judged.missing) bad(judged.missing);
    // How many papers a clerk sealed in all only the chain can count. One seal beyond the permit, or after its end, shows here.
    else if (judged.permits && !judged.permits.some((p) => count <= Number(p.maxDocuments) && Number(chain.time) <= Number(p.until))) {
      bad('the clerk went beyond what the office allowed');
    }

    const digest = digestSeal({
      chainId: chain.id,
      contract: chain.contract,
      signerId: signer.id,
      root,
      count,
      kind,
      validUntil,
      nonce: toBig(seal.nonce),
      forLife,
    });
    const dailySig = hexToBytes(signature.daily);
    if (dailySig.length !== ML_SIG_LEN) bad('signature.daily has the wrong length');
    else if (!verifyDaily(dailyPk, dailySig, digest)) bad('the daily (ML-DSA-65) signature does not match');

    if (signature.paper !== null && signature.paper !== undefined) {
      const paperSig = hexToBytes(signature.paper);
      if (paperSig.length !== SLH_SIG_LEN) bad('signature.paper has the wrong length');
      else if (!verifyPaper(paperPk, paperSig, digest)) bad('the paper (SLH-DSA) signature does not match');
    }
    if (forLife && !signature.paper) bad('a for-life seal needs the paper signature');

    const now = opts.now;
    if (!forLife && validUntil !== 0 && now !== undefined && now > validUntil) {
      bad('the seal has expired');
    }
  } catch (err) {
    bad('unreadable proof: ' + (err && err.message ? err.message : String(err)));
  }
  return { ok: reasons.length === 0, reasons };
}

// ------------------------------------------------------------- on-chain check

const SEL_CHECK = keccak_256(utf8Encode('check(uint256,bytes32,bytes32[])')).slice(0, 4);
const SEL_SEAL_INFO = keccak_256(utf8Encode('sealInfo(uint256)')).slice(0, 4);
const STATE_NAMES = ['unknown', 'good', 'revoked', 'expired', 'not in it'];

async function rpcCall(rpcUrl, method, params) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message || JSON.stringify(json.error)}`);
  return json.result;
}

function wordsOf(hex) {
  const raw = hexToBytes(hex);
  const out = [];
  for (let i = 0; i + 32 <= raw.length; i += 32) out.push(BigInt('0x' + Buffer.from(raw.slice(i, i + 32)).toString('hex')));
  return out;
}

export function encodeCheckCall(sealId, leafHex, pathHex) {
  return bytesToHex(
    concatBytes(
      SEL_CHECK,
      encodeAbi(['uint256', 'bytes32', 'bytes32[]'], [toBig(sealId), hexToBytes(leafHex, 32), pathHex.map((p) => hexToBytes(p, 32))]),
    ),
  );
}

function encodeSealInfoCall(sealId) {
  return bytesToHex(concatBytes(SEL_SEAL_INFO, encodeAbi(['uint256'], [toBig(sealId)])));
}

export async function verifyOnChain(proof, rpcUrl = DEFAULT_RPC, opts = {}) {
  const reasons = [];
  try {
    if (!proof || !proof.seal || proof.seal.id === null || proof.seal.id === undefined) {
      return { ok: false, state: null, stateName: 'not on chain yet', reasons: ['seal.id is empty: not submitted yet'] };
    }
    const contract = opts.contract || proof.chain.contract;
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(contract || ''))) throw new Error('no contract address');
    const chainIdHex = await rpcCall(rpcUrl, 'eth_chainId', []);
    if (Number(BigInt(chainIdHex)) !== Number(proof.chain.id)) {
      return { ok: false, state: null, stateName: 'wrong chain', reasons: ['RPC is on another chain than the proof'] };
    }
    const leaf = bytesToHex(proofLeaf(proof));
    const checkData = encodeCheckCall(proof.seal.id, leaf, proof.path);
    const result = await rpcCall(rpcUrl, 'eth_call', [{ to: contract, data: checkData }, 'latest']);
    const w = wordsOf(result);
    const state = w.length ? Number(w[0]) : -1;
    const stateName = STATE_NAMES[state] || 'unknown answer';
    if (state !== 1) reasons.push(`the chain answers: ${stateName} (state ${state})`);
    if (state === 1) {
      const infoData = encodeSealInfoCall(proof.seal.id);
      const infoHex = await rpcCall(rpcUrl, 'eth_call', [{ to: contract, data: infoData }, 'latest']);
      const iw = wordsOf(infoHex);
      if (iw.length >= 8) {
        const onChainSigner = '0x' + iw[0].toString(16).padStart(64, '0');
        const onChainRoot = '0x' + iw[1].toString(16).padStart(64, '0');
        const onChainCount = Number(iw[4]);
        const onChainKind = Number(iw[5]);
        const onChainForLife = iw[6] !== 0n;
        const onChainRevoked = iw[7] !== 0n;
        if (onChainSigner !== String(proof.signer.id).toLowerCase()) reasons.push('the seal on chain belongs to another signer');
        if (onChainRoot !== String(proof.seal.root).toLowerCase()) reasons.push('the root on chain differs from the proof');
        if (onChainCount !== Number(proof.seal.count)) reasons.push('the count on chain differs from the proof');
        if (onChainKind !== Number(proof.seal.kind)) reasons.push('the kind on chain differs from the proof');
        if (onChainForLife !== !!proof.seal.forLife) reasons.push('forLife on chain differs from the proof');
        if (onChainRevoked) reasons.push('the seal is revoked');
      } else {
        reasons.push('could not read the seal from the chain');
      }
    }
    return { ok: reasons.length === 0, state, stateName, reasons };
  } catch (err) {
    return { ok: false, state: null, stateName: 'error', reasons: [err && err.message ? err.message : String(err)] };
  }
}
