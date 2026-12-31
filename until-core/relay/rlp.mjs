// RLP encoding for legacy Ethereum transactions. Bytes, Uint8Array, bigint and nested arrays.
import { hexToBytes } from '../lib/src/bytes.mjs';

export function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string') return hexToBytes(value);
  if (typeof value === 'bigint' || typeof value === 'number') {
    let v = BigInt(value);
    if (v === 0n) return new Uint8Array(0);
    const out = [];
    while (v > 0n) {
      out.unshift(Number(v & 0xffn));
      v >>= 8n;
    }
    return new Uint8Array(out);
  }
  throw new Error('rlp: unsupported value');
}

function encodeLength(len, offset) {
  if (len < 56) return new Uint8Array([len + offset]);
  const hex = len.toString(16);
  const lenBytes = hexToBytes('0x' + (hex.length % 2 ? '0' : '') + hex);
  return new Uint8Array([lenBytes.length + offset + 55, ...lenBytes]);
}

export function rlpEncode(item) {
  if (Array.isArray(item)) {
    const parts = item.map(rlpEncode);
    const total = parts.reduce((n, p) => n + p.length, 0);
    const head = encodeLength(total, 0xc0);
    const out = new Uint8Array(head.length + total);
    out.set(head, 0);
    let at = head.length;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
  const bytes = toBytes(item);
  if (bytes.length === 1 && bytes[0] < 0x80) return bytes;
  const head = encodeLength(bytes.length, 0x80);
  const out = new Uint8Array(head.length + bytes.length);
  out.set(head, 0);
  out.set(bytes, head.length);
  return out;
}
