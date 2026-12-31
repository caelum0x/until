// Minimal, exact ABI encoder for the types UNTIL uses. No dependency, runs in browser and Node.
// Types: bytes32, bytes, address, bool, uint8, uint32, uint64, uint256, bytes32[].
import { hexToBytes, numberToBytes } from './bytes.mjs';

export function word(value) {
  if (typeof value === 'bigint' || typeof value === 'number') {
    let v = BigInt(value);
    if (v < 0n) throw new Error('negative uint');
    const out = new Uint8Array(32);
    for (let i = 31; i >= 0; i--) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    if (v !== 0n) throw new Error('uint overflows 256 bits');
    return out;
  }
  if (typeof value === 'boolean') return word(value ? 1n : 0n);
  if (typeof value === 'string') {
    if (value.startsWith('0x') || value.startsWith('0X')) {
      const b = hexToBytes(value);
      if (b.length > 32) throw new Error('word longer than 32 bytes');
      const out = new Uint8Array(32);
      out.set(b, 32 - b.length);
      return out;
    }
    throw new Error('a word must be a number, bigint, boolean or 0x hex string');
  }
  if (value instanceof Uint8Array) {
    if (value.length > 32) throw new Error('word longer than 32 bytes');
    const out = new Uint8Array(32);
    out.set(value, 32 - value.length);
    return out;
  }
  throw new Error('unsupported word value');
}

function padTo32(bytes) {
  const rem = bytes.length % 32;
  if (rem === 0) return bytes;
  const out = new Uint8Array(bytes.length + 32 - rem);
  out.set(bytes);
  return out;
}

function isDynamic(type) {
  return type === 'bytes' || type.endsWith('[]');
}

// encodeAbi(['bytes32','uint256','bytes'], [x, y, z]) -> Uint8Array (same bytes as Solidity abi.encode)
export function encodeAbi(types, values) {
  if (types.length !== values.length) throw new Error('types and values differ in length');
  const heads = [];
  const tails = [];
  let headSize = 0;
  for (const t of types) headSize += 32;
  let tailSize = 0;
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const v = values[i];
    if (!isDynamic(t)) {
      heads.push(staticWord(t, v));
    } else {
      const offset = headSize + tailSize;
      heads.push(word(BigInt(offset)));
      const enc = dynamicBytes(t, v);
      tails.push(enc);
      tailSize += enc.length;
    }
  }
  const out = new Uint8Array(headSize + tailSize);
  let at = 0;
  for (const h of heads) {
    out.set(h, at);
    at += 32;
  }
  for (const tl of tails) {
    out.set(tl, at);
    at += tl.length;
  }
  return out;
}

function staticWord(type, value) {
  if (type === 'bytes32') {
    const b = typeof value === 'string' ? hexToBytes(value, 32) : value;
    if (!(b instanceof Uint8Array) || b.length !== 32) throw new Error('bytes32 must be 32 bytes');
    return b;
  }
  if (type === 'address') {
    const b = typeof value === 'string' ? hexToBytes(value, 20) : value;
    if (!(b instanceof Uint8Array) || b.length !== 20) throw new Error('address must be 20 bytes');
    const out = new Uint8Array(32);
    out.set(b, 12);
    return out;
  }
  return word(value);
}

function dynamicBytes(type, value) {
  if (type === 'bytes') {
    const b = typeof value === 'string' ? hexToBytes(value) : value;
    if (!(b instanceof Uint8Array)) throw new Error('bytes value expected');
    const padded = padTo32(b);
    const out = new Uint8Array(32 + padded.length);
    out.set(word(BigInt(b.length)), 0);
    out.set(padded, 32);
    return out;
  }
  if (type === 'bytes32[]') {
    const arr = value.map((v) => staticWord('bytes32', v));
    const out = new Uint8Array(32 + 32 * arr.length);
    out.set(word(BigInt(arr.length)), 0);
    for (let i = 0; i < arr.length; i++) out.set(arr[i], 32 + 32 * i);
    return out;
  }
  throw new Error('unsupported dynamic type ' + type);
}

export function uint8(n) {
  return numberToBytes(n, 1);
}
