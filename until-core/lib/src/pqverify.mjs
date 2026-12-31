// Verify-only post-quantum checks. Kept apart so the offline verifier page stays small.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { encodeAbi } from './abi.mjs';
import { bytesToHex, hexToBytes } from './bytes.mjs';

export const ML_PK_LEN = 1952;
export const ML_SIG_LEN = 3309;
export const SLH_PK_LEN = 32;
export const SLH_SIG_LEN = 7856;

export function signerIdOf(dailyPk, paperPk) {
  const dk = dailyPk instanceof Uint8Array ? keccak_256(dailyPk) : hexToBytes(dailyPk, 32);
  const pp = paperPk instanceof Uint8Array ? paperPk : hexToBytes(paperPk, 32);
  return bytesToHex(keccak_256(encodeAbi(['bytes32', 'bytes32'], [dk, pp])));
}

export function verifyDaily(publicKey, signature, digest) {
  if (!(publicKey instanceof Uint8Array) || !(signature instanceof Uint8Array)) return false;
  if (publicKey.length !== ML_PK_LEN || signature.length !== ML_SIG_LEN) return false;
  try {
    return ml_dsa65.verify(signature, digest, publicKey);
  } catch {
    return false;
  }
}

export function verifyPaper(publicKey, signature, digest) {
  if (!(publicKey instanceof Uint8Array) || !(signature instanceof Uint8Array)) return false;
  if (publicKey.length !== SLH_PK_LEN || signature.length !== SLH_SIG_LEN) return false;
  try {
    return slh_dsa_sha2_128s.verify(signature, digest, publicKey);
  } catch {
    return false;
  }
}
