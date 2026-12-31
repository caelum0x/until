// Post-quantum keys and signatures through @noble/post-quantum (MIT).
// daily = ML-DSA-65 (lattice, FIPS 204), paper = SLH-DSA-SHA2-128s (hash, FIPS 205).
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, concatBytes } from './bytes.mjs';
import { encodeAbi } from './abi.mjs';
import { newPaperWords, paperSeed48, wordsToEntropy } from './words.mjs';

export const ML_PK_LEN = 1952;
export const ML_SIG_LEN = 3309;
export const SLH_PK_LEN = 32;
export const SLH_SIG_LEN = 7856;

export function keccak(...parts) {
  return keccak_256(concatBytes(...parts));
}

export function sha256Bytes(bytes) {
  return sha256(bytes);
}

export function newDailyKey() {
  const pair = ml_dsa65.keygen(randomBytes(32));
  return { publicKey: pair.publicKey, secretKey: pair.secretKey };
}

export function paperKeyFromWords(words) {
  wordsToEntropy(words); // rejects a mistyped or swapped word before any key is derived
  const pair = slh_dsa_sha2_128s.keygen(paperSeed48(words));
  return { publicKey: pair.publicKey, secretKey: pair.secretKey, words };
}

export function signerIdOf(dailyPk, paperPk) {
  const dk = dailyPk instanceof Uint8Array ? keccak_256(dailyPk) : hexToBytes(dailyPk, 32);
  const pp = paperPk instanceof Uint8Array ? paperPk : hexToBytes(paperPk, 32);
  return bytesToHex(keccak_256(encodeAbi(['bytes32', 'bytes32'], [dk, pp])));
}

export function newSigner(name) {
  const words = newPaperWords();
  const daily = newDailyKey();
  const paper = paperKeyFromWords(words);
  const signer = {
    daily,
    paper,
    words,
    signerId: signerIdOf(daily.publicKey, paper.publicKey),
  };
  if (name) signer.name = name;
  return signer;
}

export function exportSigner(signer) {
  return JSON.stringify(
    {
      v: 1,
      name: signer.name || '',
      words: signer.words,
      dailySecretKey: bytesToHex(signer.daily.secretKey),
      signerId: signer.signerId,
    },
    null,
    2,
  );
}

export function importSigner(text) {
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (data.v !== 1) throw new Error('unknown signer file version ' + data.v);
  const paper = paperKeyFromWords(data.words);
  const dailySecretKey = hexToBytes(data.dailySecretKey);
  const dailyPublicKey = ml_dsa65.getPublicKey(dailySecretKey);
  const signerId = signerIdOf(dailyPublicKey, paper.publicKey);
  if (data.signerId && data.signerId !== signerId) {
    throw new Error('signer file does not match its keys');
  }
  return {
    daily: { publicKey: dailyPublicKey, secretKey: dailySecretKey },
    paper,
    words: data.words,
    signerId,
    name: data.name || undefined,
  };
}

// Restore what the 24 words alone give: the paper key (the key that can rotate a daily key).
export function restoreFromWords(words, dailySecretKey) {
  const paper = paperKeyFromWords(words);
  if (!dailySecretKey) return { paper, words };
  return importSigner({ v: 1, words, dailySecretKey: typeof dailySecretKey === 'string' ? dailySecretKey : bytesToHex(dailySecretKey) });
}

export function signDaily(dailySecretKey, digest) {
  const sig = ml_dsa65.sign(digest, dailySecretKey);
  assertLength(sig, ML_SIG_LEN, 'ML-DSA-65 signature');
  return sig;
}

export function signPaper(paperSecretKey, digest) {
  const sig = slh_dsa_sha2_128s.sign(digest, paperSecretKey);
  assertLength(sig, SLH_SIG_LEN, 'SLH-DSA signature');
  return sig;
}

export function verifyDaily(publicKey, signature, digest) {
  if (publicKey.length !== ML_PK_LEN || signature.length !== ML_SIG_LEN) return false;
  try {
    return ml_dsa65.verify(signature, digest, publicKey);
  } catch {
    return false;
  }
}

export function verifyPaper(publicKey, signature, digest) {
  if (publicKey.length !== SLH_PK_LEN || signature.length !== SLH_SIG_LEN) return false;
  try {
    return slh_dsa_sha2_128s.verify(signature, digest, publicKey);
  } catch {
    return false;
  }
}

function assertLength(bytes, expected, what) {
  if (bytes.length !== expected) throw new Error(`${what}: expected ${expected} bytes, got ${bytes.length}`);
}
