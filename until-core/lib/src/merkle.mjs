// Sorted-pair Merkle tree with duplicate-last padding.
// Leaf = keccak256(0x00 || sha256(document)). Node = keccak256(0x01 || smaller || larger).
// Leaves are padded to the next power of two by repeating the last leaf, so every leaf
// has exactly ceil(log2(count)) steps and an internal node can never pass as a leaf.
// Documents are never kept here; only their 32-byte leaves and names.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { concatBytes, bytesToHex, hexToBytes } from './bytes.mjs';

export const MAX_DOCUMENTS = 1_000_000;
const ZERO = new Uint8Array([0]);
const ONE = new Uint8Array([1]);

export function toBytes32(v) {
  if (v instanceof Uint8Array) {
    if (v.length !== 32) throw new Error('expected 32 bytes');
    return v;
  }
  return hexToBytes(v, 32);
}

export function leafHash(docSha256) {
  return keccak_256(concatBytes(ZERO, toBytes32(docSha256)));
}

export function nodeHash(a, b) {
  const x = toBytes32(a);
  const y = toBytes32(b);
  const aFirst = compareBytes(x, y) <= 0;
  return aFirst ? keccak_256(concatBytes(ONE, x, y)) : keccak_256(concatBytes(ONE, y, x));
}

function compareBytes(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function maxDepth(count) {
  let d = 0;
  let n = count - 1;
  while (n > 0) {
    d++;
    n >>= 1;
  }
  return d;
}

export function foldPath(leaf, path) {
  let cur = toBytes32(leaf);
  for (const p of path) cur = nodeHash(cur, p);
  return cur;
}

export function verifyPath(leaf, path, root, count) {
  const want = maxDepth(count);
  if (path.length !== want) return false;
  return bytesToHex(foldPath(leaf, path)) === bytesToHex(toBytes32(root));
}

export class MerkleBuilder {
  constructor() {
    this.leaves = [];
    this.levels = null;
    this._root = null;
  }

  get count() {
    return this.leaves.length;
  }

  add(leaf) {
    if (this.leaves.length >= MAX_DOCUMENTS) {
      throw new Error(`one seal holds at most ${MAX_DOCUMENTS} documents`);
    }
    this.leaves.push(toBytes32(leaf));
    this.levels = null;
    this._root = null;
  }

  finish() {
    if (this.leaves.length === 0) throw new Error('cannot build a tree with no leaves');
    if (this.levels) return this._root;
    const count = this.leaves.length;
    if (count === 1) {
      this.levels = [this.leaves];
      this._root = this.leaves[0];
      return this._root;
    }
    let padded = 1;
    while (padded < count) padded <<= 1;
    let level = new Array(padded);
    for (let i = 0; i < count; i++) level[i] = this.leaves[i];
    for (let i = count; i < padded; i++) level[i] = this.leaves[count - 1];
    this.levels = [level];
    while (level.length > 1) {
      const next = new Array(level.length / 2);
      for (let i = 0; i < level.length; i += 2) next[i >> 1] = nodeHash(level[i], level[i + 1]);
      this.levels.push(next);
      level = next;
    }
    this._root = level[0];
    return this._root;
  }

  root() {
    return this.finish();
  }

  pathFor(index) {
    this.finish();
    if (index < 0 || index >= this.leaves.length) throw new Error('document index out of range');
    const path = [];
    let idx = index;
    for (let l = 0; l < this.levels.length - 1; l++) {
      path.push(bytesToHex(this.levels[l][idx ^ 1]));
      idx >>= 1;
    }
    return path;
  }
}
