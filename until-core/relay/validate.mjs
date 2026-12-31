// Checks every incoming call before the relay pays gas: signatures, sizes, state and nonce.
// The contract is still the authority; the relay refuses what would only burn its own gas.
import { encodeCall } from '../lib/src/calls.mjs';
import { bytesToHex, hexToBytes } from '../lib/src/bytes.mjs';
import {
  digestEnroll, digestSeal, digestRotate, digestAppoint, digestDismiss, digestRevoke, digestBind, DEFAULT_CHAIN_ID,
} from '../lib/src/digest.mjs';
import { signerIdOf, verifyDaily, verifyPaper, ML_PK_LEN, ML_SIG_LEN, SLH_SIG_LEN } from '../lib/src/pqverify.mjs';
import { keccak_256 } from '@noble/hashes/sha3.js';

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const CALLS = ['enroll', 'seal', 'sealForLife', 'rotate', 'appoint', 'dismiss', 'revoke', 'revokeForLife', 'bind'];

function need(cond, message) {
  if (!cond) throw new HttpError(400, message);
}

function reqHex(args, key, bytes) {
  const v = args[key];
  need(typeof v === 'string' && /^0x[0-9a-fA-F]*$/.test(v), `${key} must be a 0x hex string`);
  const out = hexToBytes(v);
  if (bytes !== undefined) need(out.length === bytes, `${key} must be ${bytes} bytes, got ${out.length}`);
  return out;
}

function reqInt(args, key, min, max) {
  const v = args[key];
  let n;
  try {
    n = typeof v === 'number' ? v : BigInt(v);
  } catch {
    throw new HttpError(400, `${key} must be an integer`);
  }
  if (typeof n === 'number' && !Number.isSafeInteger(n)) throw new HttpError(400, `${key} is too large; send a string`);
  const b = BigInt(n);
  if (b < BigInt(min) || b > BigInt(max)) throw new HttpError(400, `${key} is out of range`);
  return b;
}

function wordsOf(hex) {
  const raw = hexToBytes(hex);
  const out = [];
  for (let i = 0; i + 32 <= raw.length; i += 32) out.push(BigInt(bytesToHex(raw.slice(i, i + 32))));
  return out;
}

function hex32(big) {
  return '0x' + big.toString(16).padStart(64, '0');
}

async function readWords(chain, contract, name, args, want) {
  const data = encodeCall(name, args);
  const hex = await chain.ethCall(contract, data);
  const w = wordsOf(hex);
  if (w.length < want) throw new HttpError(502, `could not read ${name} from the chain`);
  return w;
}

async function readSigner(chain, contract, signerId) {
  const w = await readWords(chain, contract, 'signerInfo', { signerId }, 6);
  return {
    dailyPkHash: hex32(w[0]),
    paperPk: hex32(w[1]),
    enrolledAt: Number(w[2]),
    nonce: w[3],
    sealsMade: Number(w[4]),
    epoch: Number(w[5]),
  };
}

async function readClerk(chain, contract, signerId, clerkId) {
  const w = await readWords(chain, contract, 'clerkInfo', { signerId, clerkId }, 6);
  return { active: w[0] !== 0n, until: Number(w[1]), maxDocuments: Number(w[2]), used: Number(w[3]), appointedAt: Number(w[4]), epoch: Number(w[5]) };
}

async function readSeal(chain, contract, sealId) {
  const w = await readWords(chain, contract, 'sealInfo', { sealId }, 8);
  return {
    signerId: hex32(w[0]),
    root: hex32(w[1]),
    sealedAt: Number(w[2]),
    validUntil: Number(w[3]),
    count: Number(w[4]),
    kind: Number(w[5]),
    forLife: w[6] !== 0n,
    revoked: w[7] !== 0n,
  };
}

async function checkNonce(chain, signer, nonce, nowSec) {
  if (nonce < signer.nonce) {
    throw new HttpError(409, `stale nonce: the chain expects ${signer.nonce.toString()}, got ${nonce.toString()}`);
  }
  return Number(nonce);
}

async function verifyDailyOrClerk(chain, contract, signer, signerId, args, digest, allowClerk, nowSec, documents = 0) {
  const dailyPk = reqHex(args, 'dailyPk', ML_PK_LEN);
  const dailySig = reqHex(args, 'dailySig', ML_SIG_LEN);
  const pkHash = bytesToHex(keccak_256(dailyPk));
  if (pkHash === signer.dailyPkHash) {
    need(verifyDaily(dailyPk, dailySig, digest), 'bad daily signature');
    return;
  }
  need(allowClerk, 'this call needs the daily key, not a clerk');
  const clerk = await readClerk(chain, contract, signerId, pkHash);
  need(clerk.active && clerk.epoch === signer.epoch, 'clerk not active');
  need(nowSec <= clerk.until, 'clerk expired');
  need(clerk.used + documents <= clerk.maxDocuments, 'clerk reached its document limit');
  need(verifyDaily(dailyPk, dailySig, digest), 'bad clerk signature');
}

/** What an enrolment is remembered by. Its signed digest names only the paper key, so the daily key is added: another daily key is another person's message, not a repetition. */
function enrollKey(digest, dailyPk) {
  return bytesToHex(keccak_256(new Uint8Array([...digest, ...keccak_256(dailyPk)])));
}

// The digest of a call from its arguments alone, without touching the chain. Used to find
// a message we already accepted before state checks (a replay must get the first answer).
export function digestOnly(chainId, contract, call, args) {
  try {
    if (!CALLS.includes(call) || !args || typeof args !== 'object') return null;
    if (call === 'enroll') return enrollKey(digestEnroll({ chainId, contract, paperPk: reqHex(args, 'paperPk', 32) }), reqHex(args, 'dailyPk', ML_PK_LEN));
    if (call === 'seal' || call === 'sealForLife') {
      return bytesToHex(digestSeal({
        chainId, contract,
        signerId: bytesToHex(reqHex(args, 'signerId', 32)),
        root: bytesToHex(reqHex(args, 'root', 32)),
        count: Number(reqInt(args, 'count', 1, 1_000_000)),
        kind: Number(reqInt(args, 'kind', 0, 2)),
        validUntil: Number(reqInt(args, 'validUntil', 0, 2 ** 64 - 1)),
        nonce: reqInt(args, 'nonce', 0, 2 ** 256 - 1),
        forLife: call === 'sealForLife',
      }));
    }
    if (call === 'rotate') {
      return bytesToHex(digestRotate({ chainId, contract, signerId: bytesToHex(reqHex(args, 'signerId', 32)), newDailyPk: reqHex(args, 'newDailyPk'), epoch: Number(reqInt(args, 'epoch', 0, 2 ** 32 - 1)) }));
    }
    if (call === 'appoint') {
      return bytesToHex(digestAppoint({
        chainId, contract,
        signerId: bytesToHex(reqHex(args, 'signerId', 32)),
        clerkPk: reqHex(args, 'clerkPk'),
        until: Number(reqInt(args, 'until', 0, 2 ** 64 - 1)),
        maxDocuments: Number(reqInt(args, 'maxDocuments', 1, 2 ** 32 - 1)),
        nonce: reqInt(args, 'nonce', 0, 2 ** 256 - 1),
      }));
    }
    if (call === 'dismiss') {
      return bytesToHex(digestDismiss({ chainId, contract, signerId: bytesToHex(reqHex(args, 'signerId', 32)), clerkPk: reqHex(args, 'clerkPk'), nonce: reqInt(args, 'nonce', 0, 2 ** 256 - 1) }));
    }
    if (call === 'revoke' || call === 'revokeForLife') {
      return bytesToHex(digestRevoke({ chainId, contract, sealId: reqInt(args, 'sealId', 1, 2 ** 256 - 1), reasonHash: bytesToHex(reqHex(args, 'reasonHash', 32)), nonce: reqInt(args, 'nonce', 0, 2 ** 256 - 1), forLife: call === 'revokeForLife' }));
    }
    if (call === 'bind') {
      return bytesToHex(digestBind({ chainId, contract, signerId: bytesToHex(reqHex(args, 'signerId', 32)), to: args.to, nonce: reqInt(args, 'nonce', 0, 2 ** 256 - 1) }));
    }
  } catch {
    return null;
  }
  return null;
}

export async function validateCall(chain, contract, call, args, nowMs = Date.now()) {
  need(typeof call === 'string' && CALLS.includes(call), `call must be one of ${CALLS.join(', ')}`);
  need(args && typeof args === 'object' && !Array.isArray(args), 'args must be an object');
  const chainId = chain.id || DEFAULT_CHAIN_ID;
  const nowSec = Math.floor(nowMs / 1000);
  const ok = { digest: null, calldata: null, signerId: null, messageNonce: null, call };

  if (call === 'enroll') {
    const dailyPk = reqHex(args, 'dailyPk', ML_PK_LEN);
    const paperPk = reqHex(args, 'paperPk', 32);
    const dailySig = reqHex(args, 'dailySig', ML_SIG_LEN);
    const digest = digestEnroll({ chainId, contract, paperPk });
    need(verifyDaily(dailyPk, dailySig, digest), 'bad daily signature');
    const signerId = signerIdOf(dailyPk, paperPk);
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt === 0, 'this signer is already enrolled');
    return { ...ok, digest: enrollKey(digest, dailyPk), calldata: encodeCall('enroll', args), signerId, messageNonce: null };
  }

  if (call === 'seal' || call === 'sealForLife') {
    const forLife = call === 'sealForLife';
    const signerId = bytesToHex(reqHex(args, 'signerId', 32));
    const root = bytesToHex(reqHex(args, 'root', 32));
    const count = Number(reqInt(args, 'count', 1, 1_000_000));
    const kind = Number(reqInt(args, 'kind', 0, 2));
    const validUntil = Number(reqInt(args, 'validUntil', 0, 2 ** 64 - 1));
    const nonce = reqInt(args, 'nonce', 0, 2 ** 256 - 1);
    need(kind === 2 || count === 1, 'only a batch may hold more than one document');
    need(validUntil === 0 || validUntil > nowSec, 'validUntil is already in the past');
    need(!forLife || validUntil === 0, 'a for-life seal must have validUntil 0');
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt !== 0, 'unknown signer');
    const digest = digestSeal({ chainId, contract, signerId, root, count, kind, validUntil, nonce, forLife });
    await verifyDailyOrClerk(chain, contract, signer, signerId, args, digest, !forLife, nowSec, count);
    if (forLife) {
      const paperSig = reqHex(args, 'paperSig', SLH_SIG_LEN);
      need(verifyPaper(hexToBytes(signer.paperPk), paperSig, digest), 'bad paper signature');
    }
    const messageNonce = await checkNonce(chain, signer, nonce, nowSec);
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall(call, args), signerId, messageNonce };
  }

  if (call === 'rotate') {
    const signerId = bytesToHex(reqHex(args, 'signerId', 32));
    const newDailyPk = reqHex(args, 'newDailyPk', ML_PK_LEN);
    const epoch = Number(reqInt(args, 'epoch', 0, 2 ** 32 - 1));
    const paperSig = reqHex(args, 'paperSig', SLH_SIG_LEN);
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt !== 0, 'unknown signer');
    need(bytesToHex(keccak_256(newDailyPk)) !== signer.dailyPkHash, 'newDailyPk is the current daily key');
    need(epoch === signer.epoch, `wrong epoch: the chain is at epoch ${signer.epoch}`);
    const digest = digestRotate({ chainId, contract, signerId, newDailyPk, epoch });
    need(verifyPaper(hexToBytes(signer.paperPk), paperSig, digest), 'bad paper signature');
    // rotate is counted by the epoch, not the common nonce: a stolen daily key cannot block it
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall('rotate', args), signerId, messageNonce: null };
  }

  if (call === 'appoint') {
    const signerId = bytesToHex(reqHex(args, 'signerId', 32));
    const clerkPk = reqHex(args, 'clerkPk', ML_PK_LEN);
    const until = Number(reqInt(args, 'until', 0, 2 ** 64 - 1));
    const maxDocuments = Number(reqInt(args, 'maxDocuments', 1, 2 ** 32 - 1));
    const nonce = reqInt(args, 'nonce', 0, 2 ** 256 - 1);
    need(until > nowSec, 'until is already in the past');
    need(maxDocuments > 0, 'maxDocuments must be positive');
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt !== 0, 'unknown signer');
    need(bytesToHex(keccak_256(clerkPk)) !== signer.dailyPkHash, 'the clerk key is the daily key');
    const digest = digestAppoint({ chainId, contract, signerId, clerkPk, until, maxDocuments, nonce });
    await verifyDailyOrClerk(chain, contract, signer, signerId, args, digest, false, nowSec);
    const messageNonce = await checkNonce(chain, signer, nonce, nowSec);
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall('appoint', args), signerId, messageNonce };
  }

  if (call === 'dismiss') {
    const signerId = bytesToHex(reqHex(args, 'signerId', 32));
    const clerkPk = reqHex(args, 'clerkPk', ML_PK_LEN);
    const nonce = reqInt(args, 'nonce', 0, 2 ** 256 - 1);
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt !== 0, 'unknown signer');
    const clerk = await readClerk(chain, contract, signerId, bytesToHex(keccak_256(clerkPk)));
    need(clerk.active && clerk.epoch === signer.epoch, 'clerk not active');
    const digest = digestDismiss({ chainId, contract, signerId, clerkPk, nonce });
    await verifyDailyOrClerk(chain, contract, signer, signerId, args, digest, false, nowSec);
    const messageNonce = await checkNonce(chain, signer, nonce, nowSec);
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall('dismiss', args), signerId, messageNonce };
  }

  if (call === 'revoke' || call === 'revokeForLife') {
    const forLife = call === 'revokeForLife';
    const sealId = reqInt(args, 'sealId', 1, 2 ** 256 - 1);
    const reasonHash = bytesToHex(reqHex(args, 'reasonHash', 32));
    const nonce = reqInt(args, 'nonce', 0, 2 ** 256 - 1);
    const seal = await readSeal(chain, contract, sealId.toString());
    need(seal.signerId !== '0x' + '00'.repeat(32), 'unknown seal');
    need(!seal.revoked, 'this seal is already revoked');
    if (forLife) need(seal.forLife, 'this seal is not for life: use revoke');
    if (!forLife) need(!seal.forLife, 'for life needs paper: use revokeForLife with both keys');
    const signer = await readSigner(chain, contract, seal.signerId);
    const digest = digestRevoke({ chainId, contract, sealId, reasonHash, nonce, forLife });
    await verifyDailyOrClerk(chain, contract, signer, seal.signerId, args, digest, false, nowSec);
    if (forLife) {
      const paperSig = reqHex(args, 'paperSig', SLH_SIG_LEN);
      need(verifyPaper(hexToBytes(signer.paperPk), paperSig, digest), 'bad paper signature');
    }
    const messageNonce = await checkNonce(chain, signer, nonce, nowSec);
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall(call, args), signerId: seal.signerId, messageNonce };
  }

  if (call === 'bind') {
    const signerId = bytesToHex(reqHex(args, 'signerId', 32));
    const toBytes = reqHex(args, 'to', 20);
    const nonce = reqInt(args, 'nonce', 0, 2 ** 256 - 1);
    need(bytesToHex(toBytes) !== '0x' + '00'.repeat(20), 'to must not be the zero address');
    const signer = await readSigner(chain, contract, signerId);
    need(signer.enrolledAt !== 0, 'unknown signer');
    need(signer.sealsMade > 0, 'the signer has no token yet; seal first');
    const digest = digestBind({ chainId, contract, signerId, to: args.to, nonce });
    await verifyDailyOrClerk(chain, contract, signer, signerId, args, digest, false, nowSec);
    const messageNonce = await checkNonce(chain, signer, nonce, nowSec);
    return { ...ok, digest: bytesToHex(digest), calldata: encodeCall('bind', args), signerId, messageNonce };
  }

  throw new HttpError(400, 'unknown call');
}
