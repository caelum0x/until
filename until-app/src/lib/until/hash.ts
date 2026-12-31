// Hashing and the Merkle tree of INTERFACE.md:
// leaf = keccak256(0x00 || sha256(file)), node = keccak256(0x01 || smaller || larger).
import { sha256 as nobleSha256, sha512 as nobleSha512 } from '@noble/hashes/sha2.js';
import { keccak_256 as nobleKeccak } from '@noble/hashes/sha3.js';
import { concatBytes, toHex, hexToBytes, utf8 } from './bytes.ts';

export function sha256(data: Uint8Array): Uint8Array {
  return nobleSha256(data);
}

export function sha256Hex(data: Uint8Array): string {
  return toHex(nobleSha256(data));
}

export function keccak(data: Uint8Array): Uint8Array {
  return nobleKeccak(data);
}

export function keccakHex(data: Uint8Array): string {
  return toHex(nobleKeccak(data));
}

export function keccakUtf8(s: string): Uint8Array {
  return nobleKeccak(utf8(s));
}

export function sha512(data: Uint8Array): Uint8Array {
  return nobleSha512(data);
}

const LEAF_TAG = new Uint8Array([0x00]);
const NODE_TAG = new Uint8Array([0x01]);

export function documentLeaf(sha256Digest: Uint8Array): Uint8Array {
  if (sha256Digest.length !== 32) throw new Error('sha256 digest must be 32 bytes');
  return nobleKeccak(concatBytes(LEAF_TAG, sha256Digest));
}

export function leafOfBytes(data: Uint8Array): Uint8Array {
  return documentLeaf(nobleSha256(data));
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length - b.length;
}

export function merkleNode(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length !== 32 || b.length !== 32) throw new Error('merkle nodes are 32 bytes');
  const [lo, hi] = compareBytes(a, b) <= 0 ? [a, b] : [b, a];
  return nobleKeccak(concatBytes(NODE_TAG, lo, hi));
}

/** ceil(log2(count)): the exact number of steps of every path. SealBook refuses any other length. */
export function maxDepth(count: number): number {
  let d = 0;
  for (let n = count - 1; n > 0; n = Math.floor(n / 2)) d++;
  return d;
}

/** All levels of the tree. The last leaf is repeated up to the next power of two, as SealBook expects it. */
export function merkleLevels(leaves: Uint8Array[]): Uint8Array[][] {
  if (leaves.length === 0) throw new Error('a tree needs at least one leaf');
  if (leaves.length > 1_000_000) throw new Error('a batch holds at most 1,000,000 documents');
  const width = 2 ** maxDepth(leaves.length);
  const last = leaves[leaves.length - 1];
  const levels = [Array.from({ length: width }, (_, n) => leaves[n] ?? last)];
  while (levels[levels.length - 1].length > 1) {
    const below = levels[levels.length - 1];
    levels.push(Array.from({ length: below.length / 2 }, (_, n) => merkleNode(below[2 * n], below[2 * n + 1])));
  }
  return levels;
}

export function merkleRoot(leaves: Uint8Array[]): Uint8Array {
  return merkleLevels(leaves).at(-1)![0];
}

export function pathIn(levels: Uint8Array[][], index: number, count: number): Uint8Array[] {
  if (index < 0 || index >= count) throw new Error('leaf index out of range');
  return levels.slice(0, -1).map((level, depth) => level[(index >> depth) ^ 1]);
}

export function merkleProof(leaves: Uint8Array[], index: number): Uint8Array[] {
  return pathIn(merkleLevels(leaves), index, leaves.length);
}

export function rootFromPath(leaf: Uint8Array, path: Uint8Array[]): Uint8Array {
  let cur = leaf;
  for (const p of path) cur = merkleNode(cur, p);
  return cur;
}

export function verifyPath(leaf: Uint8Array, path: Uint8Array[], root: Uint8Array, count?: number): boolean {
  try {
    if (leaf.length !== 32 || root.length !== 32) return false;
    for (const p of path) if (p.length !== 32) return false;
    if (count !== undefined) {
      if (count < 1 || count > 1_000_000) return false;
      if (path.length !== maxDepth(count)) return false;
    }
    const got = rootFromPath(leaf, path);
    let d = 0;
    for (let i = 0; i < 32; i++) d |= got[i] ^ root[i];
    return d === 0;
  } catch {
    return false;
  }
}

export function hashToHex(b: Uint8Array): string {
  return toHex(b);
}

export function hex32(v: string | Uint8Array): Uint8Array {
  if (typeof v === 'string') {
    const b = hexToBytes(v);
    if (b.length !== 32) throw new Error('expected 32 bytes');
    return b;
  }
  if (v.length !== 32) throw new Error('expected 32 bytes');
  return v;
}
