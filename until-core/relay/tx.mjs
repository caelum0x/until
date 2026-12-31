// Legacy EIP-155 transaction signing for the relayer account.
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, concatBytes } from '../lib/src/bytes.mjs';
import { rlpEncode, toBytes } from './rlp.mjs';

export function addressOf(privateKey) {
  const pub = secp256k1.getPublicKey(privateKey, false);
  return bytesToHex(keccak_256(pub.slice(1)).slice(12));
}

export function parsePrivateKey(hex) {
  const clean = String(hex).trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) throw new Error('UNTIL_RELAY_KEY must be a 32-byte hex private key');
  return hexToBytes('0x' + clean);
}

export function signLegacyTx(tx, privateKey) {
  const base = [
    toBytes(tx.nonce),
    toBytes(tx.gasPrice),
    toBytes(tx.gasLimit),
    hexToBytes(tx.to, 20),
    toBytes(tx.value ?? 0),
    toBytes(tx.data ?? new Uint8Array()),
  ];
  const payload = [...base, toBytes(tx.chainId), new Uint8Array(0), new Uint8Array(0)];
  const digest = keccak_256(rlpEncode(payload));
  const sig = secp256k1.sign(digest, privateKey, { prehash: false, format: 'recovered' });
  // recovered layout: recovery(1) || r(32) || s(32)
  const recovery = sig[0];
  // as numbers, so without zeros in front: one signature in 128 begins with one, and a chain does not read it then
  const r = toBytes(BigInt(bytesToHex(sig.slice(1, 33))));
  const s = toBytes(BigInt(bytesToHex(sig.slice(33, 65))));
  const v = BigInt(tx.chainId) * 2n + 35n + BigInt(recovery);
  const raw = rlpEncode([...base, toBytes(v), r, s]);
  return { raw: bytesToHex(raw), hash: bytesToHex(keccak_256(raw)) };
}
