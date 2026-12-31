import { verify, verifyOnChain, proofLeaf, getAuthorityStatus } from '../lib/src/verify.mjs';
import { bytesToHex, hexToBytes } from '../lib/src/bytes.mjs';
import { sha256 } from '@noble/hashes/sha2.js';
import { digestSeal } from '../lib/src/digest.mjs';
import { signerIdOf } from '../lib/src/pqverify.mjs';

globalThis.UntilVerify = {
  verify,
  verifyOnChain,
  proofLeaf,
  signerIdOf,
  digestSeal,
  getAuthorityStatus,
  bytesToHex,
  hexToBytes,
  sha256Hex: (bytes) => bytesToHex(sha256(bytes)),
};

