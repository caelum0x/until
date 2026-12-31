// Sampling with a promise: how many files must be checked to catch a bad share,
// and a draw that nobody can steer because its seed is the seal root and the block hash.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { encodeAbi } from './abi.mjs';
import { bytesToHex, hexToBytes, concatBytes } from './bytes.mjs';

// Minimal n such that, when K of N files are bad, the chance that a sample of n misses
// all of them is at most 1 - sure. Below `exactBelow` files the hypergeometric sum is exact;
// above it the closed form n = ceil(ln(1-c) / ln(1-p)) is used.
export function samplePlan({ files, surePct = 99, sharePct = 0.1, exactBelow = 100_000 }) {
  const N = Number(files);
  if (!Number.isInteger(N) || N < 1) throw new Error('files must be a positive integer');
  const sure = Number(surePct);
  const share = Number(sharePct);
  if (!(sure > 0 && sure < 100)) throw new Error('sure must be between 0 and 100 (for example 99)');
  if (!(share > 0 && share <= 100)) throw new Error('share must be a percentage between 0 and 100 (for example 0.1)');
  const c = sure / 100;
  const p = share / 100;

  if (N < exactBelow) {
    const K = Math.max(1, Math.floor(N * p));
    const bad = Math.min(K, N);
    if (bad >= N) return { n: 1, method: 'exact', assumedBad: bad, files: N, surePct: sure, sharePct: share };
    // log P(no bad in n) = sum_{i=0}^{n-1} log((N-bad-i)/(N-i))
    const pref = new Float64Array(N - bad + 2);
    let acc = 0;
    for (let n = 0; n <= N - bad; n++) {
      pref[n] = acc;
      acc += Math.log((N - bad - n) / (N - n));
    }
    const limit = Math.log(1 - c);
    let lo = 0;
    let hi = N - bad + 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const logMiss = mid <= N - bad ? pref[mid] : -Infinity;
      if (logMiss <= limit) hi = mid;
      else lo = mid + 1;
    }
    return { n: Math.min(N, lo), method: 'exact', assumedBad: bad, files: N, surePct: sure, sharePct: share };
  }
  const n = Math.ceil(Math.log(1 - c) / Math.log(1 - p));
  return { n: Math.min(N, n), method: 'formula', assumedBad: null, files: N, surePct: sure, sharePct: share };
}

// Seed of the draw: keccak256(abi.encode(root, blockHash)). Neither side can pick the files alone.
export function sampleSeed(root, blockHash) {
  const r = typeof root === 'string' ? hexToBytes(root, 32) : root;
  const b = typeof blockHash === 'string' ? hexToBytes(blockHash, 32) : blockHash;
  return bytesToHex(keccak_256(encodeAbi(['bytes32', 'bytes32'], [r, b])));
}

function randomBelow(range, seedBytes, state) {
  const rangeBig = BigInt(range);
  const two256 = 1n << 256n;
  const limit = (two256 / rangeBig) * rangeBig;
  for (let guard = 0; guard < 1000; guard++) {
    const counter = new Uint8Array(32);
    let v = BigInt(state.counter++);
    for (let i = 31; i >= 0; i--) {
      counter[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    const block = keccak_256(concatBytes(seedBytes, counter));
    const x = BigInt(bytesToHex(block));
    if (x < limit) return Number(x % rangeBig);
  }
  throw new Error('random draw stuck');
}

// n distinct indices out of `total`, from the seed alone: the same on every machine.
export function sampleIndices(total, n, seedHex) {
  const N = Number(total);
  const want = Number(n);
  if (!Number.isInteger(N) || N < 1) throw new Error('total must be positive');
  if (!Number.isInteger(want) || want < 0 || want > N) throw new Error('n must be between 0 and total');
  const seedBytes = hexToBytes(seedHex, 32);
  const state = { counter: 0 };
  const swapped = new Map();
  for (let i = 0; i < want; i++) {
    const j = i + randomBelow(N - i, seedBytes, state);
    const a = swapped.has(i) ? swapped.get(i) : i;
    const b = swapped.has(j) ? swapped.get(j) : j;
    swapped.set(i, b);
    swapped.set(j, a);
  }
  const picked = [];
  for (let i = 0; i < want; i++) picked.push(swapped.has(i) ? swapped.get(i) : i);
  return picked.sort((x, y) => x - y);
}

export function drawSample({ total, surePct = 99, sharePct = 0.1, root, blockHash }) {
  if (total < 1) throw new Error('no files to sample');
  const plan = samplePlan({ files: total, surePct, sharePct });
  const seed = sampleSeed(root, blockHash);
  const indices = sampleIndices(total, plan.n, seed);
  return { ...plan, total, indices, seed, sentence: chanceSentence(sharePct, surePct) };
}

// The promise in plain words, for a person who does not read formulas.
export function chanceSentence(sharePct, surePct) {
  const share = Number(sharePct);
  const sure = Number(surePct);
  let fraction;
  if (Math.abs(share - 0.1) < 1e-9) fraction = 'one in a thousand';
  else if (Math.abs(share - 1) < 1e-9) fraction = 'one in a hundred';
  else if (Math.abs(share - 10) < 1e-9) fraction = 'one in ten';
  else if (Math.abs(share - 0.01) < 1e-9) fraction = 'one in ten thousand';
  else fraction = `${share} in a hundred`;
  return `If ${fraction} of the files were changed, this check would have caught it ${sure} times in 100.`;
}
