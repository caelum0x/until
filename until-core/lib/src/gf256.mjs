// Arithmetic in GF(256) with the AES polynomial x^8 + x^4 + x^3 + x + 1 (0x11b).
// Addition is XOR. Multiplication and inversion use log/exp tables with generator 3.

function mulRaw(a, b) {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = mulRaw(x, 3);
  }
  if (x !== 1) throw new Error('GF(256) generator is not primitive');
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

export const gfAdd = (a, b) => (a ^ b) & 0xff;

export function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

export function gfInv(a) {
  if (a === 0) throw new Error('GF(256) inverse of zero');
  return EXP[255 - LOG[a]];
}

export function gfDiv(a, b) {
  if (b === 0) throw new Error('GF(256) division by zero');
  if (a === 0) return 0;
  return EXP[(LOG[a] + 255 - LOG[b]) % 255];
}

export function gfPow(a, e) {
  if (e === 0) return 1;
  if (a === 0) return 0;
  return EXP[(LOG[a] * e) % 255];
}

// Evaluate polynomial coeffs[0] + coeffs[1]*x + ... over GF(256).
export function evalPoly(coeffs, x) {
  let r = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) r = gfMul(r, x) ^ coeffs[i];
  return r;
}

// Lagrange interpolation at x = 0 from points (xs[i], ys[i]).
export function interpolateAtZero(xs, ys) {
  const n = xs.length;
  if (n !== ys.length || n === 0) throw new Error('points must be the same non-zero length');
  let total = 0;
  for (let i = 0; i < n; i++) {
    const xi = xs[i];
    if (xi === 0) throw new Error('share indices start at 1');
    let num = 1;
    let den = 1;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const xj = xs[j];
      if (xj === xi) throw new Error('duplicate share index');
      num = gfMul(num, xj);
      den = gfMul(den, xi ^ xj);
    }
    total ^= gfMul(ys[i], gfDiv(num, den));
  }
  return total;
}

export function areDistinct(xs) {
  const seen = new Set();
  for (const x of xs) {
    if (seen.has(x)) return false;
    seen.add(x);
  }
  return true;
}
