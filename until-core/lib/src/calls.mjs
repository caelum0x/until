// Calldata for every SealBook function and the signed helpers that build relay-ready calls.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { encodeAbi } from './abi.mjs';
import { bytesToHex, hexToBytes, concatBytes, utf8Encode } from './bytes.mjs';
import { DOMAINS, toBig, digestEnroll, digestSeal, digestRotate, digestAppoint, digestDismiss, digestRevoke, digestBind } from './digest.mjs';
import { signDaily, signPaper, newDailyKey, signerIdOf } from './pq.mjs';

const SHAPES = {
  enroll: [
    ['bytes', 'dailyPk'], ['bytes32', 'paperPk'], ['bytes', 'dailySig'],
  ],
  seal: [
    ['bytes32', 'signerId'], ['bytes32', 'root'], ['uint32', 'count'], ['uint8', 'kind'],
    ['uint64', 'validUntil'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig'],
  ],
  sealForLife: [
    ['bytes32', 'signerId'], ['bytes32', 'root'], ['uint32', 'count'], ['uint8', 'kind'],
    ['uint64', 'validUntil'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig'],
    ['bytes', 'paperSig'],
  ],
  rotate: [['bytes32', 'signerId'], ['bytes', 'newDailyPk'], ['uint32', 'epoch'], ['bytes', 'paperSig']],
  appoint: [
    ['bytes32', 'signerId'], ['bytes', 'clerkPk'], ['uint64', 'until'], ['uint32', 'maxDocuments'],
    ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig'],
  ],
  dismiss: [['bytes32', 'signerId'], ['bytes', 'clerkPk'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig']],
  revoke: [['uint256', 'sealId'], ['bytes32', 'reasonHash'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig']],
  revokeForLife: [
    ['uint256', 'sealId'], ['bytes32', 'reasonHash'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig'],
    ['bytes', 'paperSig'],
  ],
  bind: [['bytes32', 'signerId'], ['address', 'to'], ['uint256', 'nonce'], ['bytes', 'dailyPk'], ['bytes', 'dailySig']],
  check: [['uint256', 'sealId'], ['bytes32', 'leaf'], ['bytes32[]', 'path']],
  sealInfo: [['uint256', 'sealId']],
  signerInfo: [['bytes32', 'signerId']],
  clerkInfo: [['bytes32', 'signerId'], ['bytes32', 'clerkId']],
  revocation: [['uint256', 'sealId']],
  sealCount: [],
  signerIdOf: [['bytes', 'dailyPk'], ['bytes32', 'paperPk']],
  locked: [['uint256', 'tokenId']],
  ownerOf: [['uint256', 'tokenId']],
  tokenURI: [['uint256', 'tokenId']],
};

const SELECTORS = {};
for (const [name, shape] of Object.entries(SHAPES)) {
  SELECTORS[name] = keccak_256(utf8Encode(`${name}(${shape.map(([t]) => t).join(',')})`)).slice(0, 4);
}

function valueFor(type, value) {
  if (type === 'bytes32' || type === 'address') return value;
  if (type === 'bytes') return typeof value === 'string' ? hexToBytes(value) : value;
  if (type === 'bytes32[]') return value.map((v) => (typeof v === 'string' ? hexToBytes(v, 32) : v));
  return toBig(value);
}

export function encodeCall(name, args = {}) {
  const shape = SHAPES[name];
  if (!shape) throw new Error('unknown function: ' + name);
  const types = shape.map(([t]) => t);
  const values = shape.map(([t, key]) => {
    if (!(key in args)) throw new Error(`${name}: missing argument ${key}`);
    return valueFor(t, args[key]);
  });
  return bytesToHex(concatBytes(SELECTORS[name], encodeAbi(types, values)));
}

export function selectorOf(name) {
  if (!SELECTORS[name]) throw new Error('unknown function: ' + name);
  return bytesToHex(SELECTORS[name]);
}

function need(signer) {
  if (!signer || !signer.daily || !signer.daily.secretKey) throw new Error('signer with a daily key required');
  if (!signer.signerId) throw new Error('signer has no signerId');
}

function pkHex(signer) {
  return bytesToHex(signer.daily.publicKey);
}

function chainArgs(opts) {
  if (!opts || !opts.contract) throw new Error('opts.contract is required');
  const chainId = opts.chainId ?? 196;
  return { chainId, contract: opts.contract };
}

export function prepareEnroll(signer, opts) {
  need(signer);
  const { chainId, contract } = chainArgs(opts);
  const paperPk = bytesToHex(signer.paper.publicKey);
  const digest = digestEnroll({ chainId, contract, paperPk });
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = { dailyPk: pkHex(signer), paperPk, dailySig };
  return { call: { call: 'enroll', args }, args, digest: bytesToHex(digest) };
}

export function prepareSeal(signer, opts) {
  need(signer);
  if (!opts.root) throw new Error('opts.root is required');
  const { chainId, contract } = chainArgs(opts);
  const count = Number(opts.count ?? 1);
  const kind = Number(opts.kind ?? (count === 1 ? 1 : 2));
  const validUntil = Number(opts.validUntil ?? 0);
  const nonce = toBig(opts.nonce ?? 0);
  const forLife = !!opts.forLife;
  if (forLife && validUntil !== 0) throw new Error('a for-life seal cannot expire');
  const root = bytesToHex(typeof opts.root === 'string' ? hexToBytes(opts.root, 32) : opts.root);
  const digest = digestSeal({
    chainId, contract, signerId: signer.signerId, root, count, kind, validUntil, nonce, forLife,
  });
  const dailyPk = pkHex(signer);
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = {
    signerId: signer.signerId, root, count, kind, validUntil, nonce: nonce.toString(), dailyPk, dailySig,
  };
  let paperSig;
  if (forLife) {
    if (!signer.paper || !signer.paper.secretKey) throw new Error('signer paper key required for a for-life seal');
    paperSig = bytesToHex(signPaper(signer.paper.secretKey, digest));
    args.paperSig = paperSig;
  }
  const result = { call: { call: forLife ? 'sealForLife' : 'seal', args }, args, digest: bytesToHex(digest), dailyPk, dailySig };
  if (forLife) result.paperSig = paperSig;
  return result;
}

export function prepareRotate(paperHolder, opts) {
  if (!paperHolder || !paperHolder.paper || !paperHolder.paper.secretKey) throw new Error('paper key required');
  const { chainId, contract } = chainArgs(opts);
  const signerId = opts.signerId || paperHolder.signerId;
  if (!signerId) throw new Error('opts.signerId is required when only the paper key is known');
  if (opts.epoch === undefined) throw new Error('opts.epoch is required: read it from signerInfo');
  const epoch = Number(opts.epoch);
  const newDaily = opts.newDailyPk ? null : newDailyKey();
  const newDailyPk = opts.newDailyPk ? bytesToHex(typeof opts.newDailyPk === 'string' ? hexToBytes(opts.newDailyPk) : opts.newDailyPk) : bytesToHex(newDaily.publicKey);
  const digest = digestRotate({ chainId, contract, signerId, newDailyPk, epoch });
  const paperSig = bytesToHex(signPaper(paperHolder.paper.secretKey, digest));
  const args = { signerId, newDailyPk, epoch, paperSig };
  return { call: { call: 'rotate', args }, args, digest: bytesToHex(digest), paperSig, newDaily, newDailyPk };
}

export function prepareAppoint(signer, opts) {
  need(signer);
  const { chainId, contract } = chainArgs(opts);
  if (!opts.clerkPk) throw new Error('opts.clerkPk is required');
  const clerkPk = bytesToHex(typeof opts.clerkPk === 'string' ? hexToBytes(opts.clerkPk) : opts.clerkPk);
  const until = Number(opts.until);
  const maxDocuments = Number(opts.maxDocuments);
  const nonce = toBig(opts.nonce ?? 0);
  if (!Number.isFinite(until) || until <= 0) throw new Error('opts.until must be a unix time');
  if (!Number.isFinite(maxDocuments) || maxDocuments <= 0) throw new Error('opts.maxDocuments must be positive');
  const digest = digestAppoint({ chainId, contract, signerId: signer.signerId, clerkPk, until, maxDocuments, nonce });
  const dailyPk = pkHex(signer);
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = { signerId: signer.signerId, clerkPk, until, maxDocuments, nonce: nonce.toString(), dailyPk, dailySig };
  return { call: { call: 'appoint', args }, args, digest: bytesToHex(digest) };
}

export function prepareDismiss(signer, opts) {
  need(signer);
  const { chainId, contract } = chainArgs(opts);
  const clerkPk = bytesToHex(typeof opts.clerkPk === 'string' ? hexToBytes(opts.clerkPk) : opts.clerkPk);
  const nonce = toBig(opts.nonce ?? 0);
  const digest = digestDismiss({ chainId, contract, signerId: signer.signerId, clerkPk, nonce });
  const dailyPk = pkHex(signer);
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = { signerId: signer.signerId, clerkPk, nonce: nonce.toString(), dailyPk, dailySig };
  return { call: { call: 'dismiss', args }, args, digest: bytesToHex(digest) };
}

// opts.forLife: the seal was made for life, so the paper key signs too.
export function prepareRevoke(signer, opts) {
  need(signer);
  const forLife = Boolean(opts.forLife);
  if (forLife && !(signer.paper && signer.paper.secretKey)) throw new Error('a seal for life is taken back with the paper key: enter the 24 words');
  const { chainId, contract } = chainArgs(opts);
  const sealId = toBig(opts.sealId);
  const reasonHash = bytesToHex(typeof opts.reasonHash === 'string' ? hexToBytes(opts.reasonHash, 32) : opts.reasonHash);
  const nonce = toBig(opts.nonce ?? 0);
  const digest = digestRevoke({ chainId, contract, sealId, reasonHash, nonce, forLife });
  const dailyPk = pkHex(signer);
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = { sealId: sealId.toString(), reasonHash, nonce: nonce.toString(), dailyPk, dailySig };
  if (forLife) args.paperSig = bytesToHex(signPaper(signer.paper.secretKey, digest));
  return { call: { call: forLife ? 'revokeForLife' : 'revoke', args }, args, digest: bytesToHex(digest) };
}

export function prepareBind(signer, opts) {
  need(signer);
  const { chainId, contract } = chainArgs(opts);
  const to = opts.to;
  if (typeof to !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('opts.to must be an address');
  const nonce = toBig(opts.nonce ?? 0);
  const digest = digestBind({ chainId, contract, signerId: signer.signerId, to, nonce });
  const dailyPk = pkHex(signer);
  const dailySig = bytesToHex(signDaily(signer.daily.secretKey, digest));
  const args = { signerId: signer.signerId, to, nonce: nonce.toString(), dailyPk, dailySig };
  return { call: { call: 'bind', args }, args, digest: bytesToHex(digest) };
}

export { DOMAINS, signerIdOf };
