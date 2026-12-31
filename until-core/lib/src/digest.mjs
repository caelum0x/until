// Signed messages. Every one is keccak256(abi.encode(domain, chainid, contract, args)).
// The arguments are all declared arguments except the public keys that only verify a
// supplied signature, and except the signatures themselves.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { encodeAbi } from './abi.mjs';
import { utf8Encode, bytesToHex, hexToBytes } from './bytes.mjs';

export const DOMAINS = {
  enroll: keccak_256(utf8Encode('until.v1.enroll')),
  seal: keccak_256(utf8Encode('until.v1.seal')),
  sealForLife: keccak_256(utf8Encode('until.v1.sealForLife')),
  rotate: keccak_256(utf8Encode('until.v1.rotate')),
  appoint: keccak_256(utf8Encode('until.v1.appoint')),
  dismiss: keccak_256(utf8Encode('until.v1.dismiss')),
  revoke: keccak_256(utf8Encode('until.v1.revoke')),
  revokeForLife: keccak_256(utf8Encode('until.v1.revokeForLife')),
  bind: keccak_256(utf8Encode('until.v1.bind')),
};

export const DEFAULT_CHAIN_ID = 196;
export const DEFAULT_RPC = 'https://rpc.xlayer.tech';
export const TESTNET_CHAIN_ID = 1952;
export const TESTNET_RPC = 'https://testrpc.xlayer.tech/terigon';

export function toBig(v) {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new Error('number too large; pass a string or bigint');
    return BigInt(v);
  }
  if (typeof v === 'string') {
    if (v.startsWith('0x') || v.startsWith('0X')) return BigInt(v);
    return BigInt(v);
  }
  throw new Error('not an integer: ' + v);
}

function b32(v) {
  if (v instanceof Uint8Array && v.length === 32) return v;
  return hexToBytes(v, 32);
}

function blob(v) {
  if (v instanceof Uint8Array) return v;
  return hexToBytes(v);
}

function addr(v) {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error('not an address: ' + v);
  return v;
}

export function digestEnroll({ chainId, contract, paperPk }) {
  return keccak_256(
    encodeAbi(['bytes32', 'uint256', 'address', 'bytes32'], [DOMAINS.enroll, toBig(chainId), addr(contract), b32(paperPk)]),
  );
}

export function digestSeal({ chainId, contract, signerId, root, count, kind, validUntil, nonce, forLife = false }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'bytes32', 'bytes32', 'uint32', 'uint8', 'uint64', 'uint256'],
      [
        forLife ? DOMAINS.sealForLife : DOMAINS.seal,
        toBig(chainId),
        addr(contract),
        b32(signerId),
        b32(root),
        toBig(count),
        toBig(kind),
        toBig(validUntil),
        toBig(nonce),
      ],
    ),
  );
}

// Counted by the signer's epoch, not by the common nonce: a stolen daily key cannot run ahead of it.
export function digestRotate({ chainId, contract, signerId, newDailyPk, epoch }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'bytes32', 'bytes', 'uint32'],
      [DOMAINS.rotate, toBig(chainId), addr(contract), b32(signerId), blob(newDailyPk), toBig(epoch)],
    ),
  );
}

export function digestAppoint({ chainId, contract, signerId, clerkPk, until, maxDocuments, nonce }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'bytes32', 'bytes', 'uint64', 'uint32', 'uint256'],
      [
        DOMAINS.appoint,
        toBig(chainId),
        addr(contract),
        b32(signerId),
        blob(clerkPk),
        toBig(until),
        toBig(maxDocuments),
        toBig(nonce),
      ],
    ),
  );
}

export function digestDismiss({ chainId, contract, signerId, clerkPk, nonce }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'bytes32', 'bytes', 'uint256'],
      [DOMAINS.dismiss, toBig(chainId), addr(contract), b32(signerId), blob(clerkPk), toBig(nonce)],
    ),
  );
}

export function digestRevoke({ chainId, contract, sealId, reasonHash, nonce, forLife = false }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
      [forLife ? DOMAINS.revokeForLife : DOMAINS.revoke, toBig(chainId), addr(contract), toBig(sealId), b32(reasonHash), toBig(nonce)],
    ),
  );
}

export function digestBind({ chainId, contract, signerId, to, nonce }) {
  return keccak_256(
    encodeAbi(
      ['bytes32', 'uint256', 'address', 'bytes32', 'address', 'uint256'],
      [DOMAINS.bind, toBig(chainId), addr(contract), b32(signerId), addr(to), toBig(nonce)],
    ),
  );
}

export function digestFor(name, args) {
  switch (name) {
    case 'enroll':
      return digestEnroll(args);
    case 'seal':
      return digestSeal(args);
    case 'sealForLife':
      return digestSeal({ ...args, forLife: true });
    case 'rotate':
      return digestRotate(args);
    case 'appoint':
      return digestAppoint(args);
    case 'dismiss':
      return digestDismiss(args);
    case 'revoke':
      return digestRevoke(args);
    case 'revokeForLife':
      return digestRevoke({ ...args, forLife: true });
    case 'bind':
      return digestBind(args);
    default:
      throw new Error('unknown call: ' + name);
  }
}

export function hexDigest(d) {
  return bytesToHex(d);
}
