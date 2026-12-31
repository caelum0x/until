// Systematic Reed-Solomon over GF(256) with a Cauchy parity matrix.
// Any k of k+m shards reconstruct the exact original bytes; a wrong set fails the sha256 check.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, bytesToBase64, base64ToBytes } from './bytes.mjs';
import { gfMul, gfInv } from './gf256.mjs';

export const SHARD_VERSION = 1;
export const SHARD_TYPE = 'until-shard';

function cauchyMatrix(k, m) {
  if (k < 1 || m < 1) throw new Error('need at least one data and one parity shard');
  const n = k + m;
  if (n > 255 || n + k > 255) throw new Error('too many shards for GF(256) Cauchy matrix');
  const rows = [];
  for (let r = 0; r < m; r++) {
    const row = new Uint8Array(k);
    const x = k + r;
    for (let j = 0; j < k; j++) {
      const y = n + j;
      row[j] = gfInv(x ^ y);
    }
    rows.push(row);
  }
  return rows;
}

function invertMatrix(matrix) {
  const k = matrix.length;
  const aug = matrix.map((row, i) => {
    const out = new Uint8Array(2 * k);
    out.set(row, 0);
    out[k + i] = 1;
    return out;
  });
  for (let col = 0; col < k; col++) {
    let pivot = -1;
    for (let r = col; r < k; r++) {
      if (aug[r][col] !== 0) { pivot = r; break; }
    }
    if (pivot < 0) throw new Error('shard matrix is singular');
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const inv = gfInv(aug[col][col]);
    for (let c = 0; c < 2 * k; c++) aug[col][c] = gfMul(aug[col][c], inv);
    for (let r = 0; r < k; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let c = 0; c < 2 * k; c++) aug[r][c] ^= gfMul(factor, aug[col][c]);
    }
  }
  return aug.map((row) => row.slice(k));
}

export function encodeBytes(data, dataShards, parityShards) {
  if (!(data instanceof Uint8Array)) throw new Error('data must be a Uint8Array');
  const k = dataShards;
  const m = parityShards;
  if (!Number.isInteger(k) || !Number.isInteger(m) || k < 1 || m < 1) {
    throw new Error('dataShards and parityShards must be integers at least 1');
  }
  const n = k + m;
  if (n > 255 || n + k > 255) throw new Error('too many shards for GF(256) Cauchy matrix');
  const shardSize = data.length === 0 ? 0 : Math.ceil(data.length / k);
  const padded = new Uint8Array(k * shardSize);
  padded.set(data, 0);
  const shards = [];
  for (let i = 0; i < k; i++) {
    shards.push(padded.slice(i * shardSize, (i + 1) * shardSize));
  }
  const C = cauchyMatrix(k, m);
  for (let r = 0; r < m; r++) {
    const out = new Uint8Array(shardSize);
    for (let p = 0; p < shardSize; p++) {
      let v = 0;
      for (let j = 0; j < k; j++) v ^= gfMul(C[r][j], shards[j][p]);
      out[p] = v;
    }
    shards.push(out);
  }
  return { k, m, shardSize, shards };
}

export function decodeBytes(shardList, dataShards, parityShards, originalLength, expectedSha256) {
  const k = dataShards;
  const m = parityShards;
  const n = k + m;
  if (!Array.isArray(shardList) || shardList.length < k) {
    throw new Error(`need at least ${k} shards, got ${Array.isArray(shardList) ? shardList.length : 0}`);
  }
  const shardSize = originalLength === 0 ? 0 : Math.ceil(originalLength / k);
  const seen = new Set();
  for (const s of shardList) {
    if (!Number.isInteger(s.index) || s.index < 0 || s.index >= n) throw new Error('shard index out of range');
    if (seen.has(s.index)) throw new Error('duplicate shard index');
    seen.add(s.index);
    if (!(s.bytes instanceof Uint8Array) || s.bytes.length !== shardSize) throw new Error('shard has the wrong length');
  }
  const chosen = shardList.slice(0, k);
  const C = cauchyMatrix(k, m);
  const A = chosen.map((s) => {
    if (s.index < k) {
      const row = new Uint8Array(k);
      row[s.index] = 1;
      return row;
    }
    return C[s.index - k];
  });
  const Ainv = invertMatrix(A);
  const data = new Uint8Array(k * shardSize);
  for (let j = 0; j < k; j++) {
    const dst = data.subarray(j * shardSize, (j + 1) * shardSize);
    for (let r = 0; r < k; r++) {
      const coef = Ainv[j][r];
      if (coef === 0) continue;
      const src = chosen[r].bytes;
      for (let p = 0; p < shardSize; p++) dst[p] ^= gfMul(coef, src[p]);
    }
  }
  const out = data.slice(0, originalLength);
  if (expectedSha256) {
    const got = bytesToHex(sha256(out));
    if (got !== String(expectedSha256).toLowerCase()) {
      throw new Error('the reconstructed bytes do not match the recorded sha256');
    }
  }
  return out;
}

export function createShardObjects(data, opts = {}) {
  if (!(data instanceof Uint8Array)) throw new Error('data must be a Uint8Array');
  const k = opts.dataShards ?? 4;
  const m = opts.parityShards ?? 2;
  const { shards } = encodeBytes(data, k, m);
  const sha = bytesToHex(sha256(data));
  return shards.map((bytes, index) => ({
    v: SHARD_VERSION,
    type: SHARD_TYPE,
    k,
    m,
    index,
    originalLength: data.length,
    sha256: sha,
    data: bytesToBase64(bytes),
  }));
}

export function validateShardObject(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('shard is not an object');
  if (obj.v !== SHARD_VERSION) throw new Error(`unknown shard version ${obj.v}`);
  if (obj.type !== SHARD_TYPE) throw new Error('not an UNTIL shard');
  if (!Number.isInteger(obj.k) || !Number.isInteger(obj.m) || obj.k < 1 || obj.m < 1) throw new Error('bad shard parameters');
  if (obj.k + obj.m > 255 || obj.k + obj.m + obj.k > 255) throw new Error('shard parameters too large');
  if (!Number.isInteger(obj.index) || obj.index < 0 || obj.index >= obj.k + obj.m) throw new Error('shard index out of range');
  if (!Number.isInteger(obj.originalLength) || obj.originalLength < 0) throw new Error('bad originalLength');
  if (typeof obj.sha256 !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(obj.sha256)) throw new Error('bad sha256');
  const bytes = base64ToBytes(String(obj.data));
  const wantSize = obj.originalLength === 0 ? 0 : Math.ceil(obj.originalLength / obj.k);
  if (bytes.length !== wantSize) throw new Error('shard payload has the wrong size');
  return { ...obj, bytes };
}

export function restoreFromShardObjects(shardObjects) {
  const parsed = shardObjects.map(validateShardObject);
  if (parsed.length === 0) throw new Error('no shards given');
  const { k, m, originalLength, sha256: sha } = parsed[0];
  for (const s of parsed) {
    if (s.k !== k || s.m !== m || s.originalLength !== originalLength || s.sha256 !== sha) {
      throw new Error('shards come from different files or parameters');
    }
  }
  return decodeBytes(parsed, k, m, originalLength, sha);
}

export function verifyShardSet(shardObjects) {
  const parsed = shardObjects.map(validateShardObject);
  if (parsed.length === 0) throw new Error('no shards given');
  const { k, m, originalLength, sha256: sha } = parsed[0];
  const idx = new Set();
  for (const s of parsed) {
    if (s.k !== k || s.m !== m || s.originalLength !== originalLength || s.sha256 !== sha) {
      throw new Error('shards come from different files or parameters');
    }
    if (idx.has(s.index)) throw new Error('duplicate shard index ' + s.index);
    idx.add(s.index);
  }
  return {
    k,
    m,
    originalLength,
    sha256: sha,
    count: parsed.length,
    indexes: [...idx].sort((a, b) => a - b),
    enough: parsed.length >= k,
  };
}
