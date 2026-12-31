// Algorithm names and real signature verification through WebCrypto (browser and Node 24).
import { parseAsn1, oidToString, nodeInt, type Asn1Node } from './asn1.ts';

export type HashName = 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512' | 'SHA-224' | 'MD5';

export interface AlgInfo {
  oid: string;
  name: string;
  family: 'rsa' | 'rsa-pss' | 'ecdsa' | 'ed25519' | 'ed448' | 'dsa' | 'digest' | 'key' | 'unknown';
  hash?: HashName;
  weak?: string;
  pss?: { hash: HashName; mgfHash: HashName; saltLength: number };
  note?: string;
}

const ALGS: Record<string, Omit<AlgInfo, 'oid'>> = {
  '1.2.840.113549.1.1.1': { name: 'RSA', family: 'rsa' },
  '1.2.840.113549.1.1.4': { name: 'RSA with MD5', family: 'rsa', hash: 'MD5', weak: 'MD5 is broken' },
  '1.2.840.113549.1.1.5': { name: 'RSA with SHA-1', family: 'rsa', hash: 'SHA-1', weak: 'SHA-1 is not collision resistant' },
  '1.2.840.113549.1.1.11': { name: 'RSA with SHA-256', family: 'rsa', hash: 'SHA-256' },
  '1.2.840.113549.1.1.12': { name: 'RSA with SHA-384', family: 'rsa', hash: 'SHA-384' },
  '1.2.840.113549.1.1.13': { name: 'RSA with SHA-512', family: 'rsa', hash: 'SHA-512' },
  '1.2.840.113549.1.1.14': { name: 'RSA with SHA-224', family: 'rsa', hash: 'SHA-224' },
  '1.2.840.113549.1.1.10': { name: 'RSASSA-PSS', family: 'rsa-pss', pss: { hash: 'SHA-1', mgfHash: 'SHA-1', saltLength: 20 } },
  '1.2.840.10045.2.1': { name: 'ECDSA', family: 'ecdsa', note: 'elliptic curve key' },
  '1.2.840.10045.4.1': { name: 'ECDSA with SHA-1', family: 'ecdsa', hash: 'SHA-1', weak: 'SHA-1 is not collision resistant' },
  '1.2.840.10045.4.3.2': { name: 'ECDSA with SHA-256', family: 'ecdsa', hash: 'SHA-256' },
  '1.2.840.10045.4.3.3': { name: 'ECDSA with SHA-384', family: 'ecdsa', hash: 'SHA-384' },
  '1.2.840.10045.4.3.4': { name: 'ECDSA with SHA-512', family: 'ecdsa', hash: 'SHA-512' },
  '1.3.101.112': { name: 'Ed25519', family: 'ed25519' },
  '1.3.101.113': { name: 'Ed448', family: 'ed448' },
  '1.2.840.10040.4.1': { name: 'DSA', family: 'dsa' },
  '1.2.840.10040.4.3': { name: 'DSA with SHA-1', family: 'dsa', hash: 'SHA-1', weak: 'SHA-1 is not collision resistant' },
  '2.16.840.1.101.3.4.3.2': { name: 'DSA with SHA-256', family: 'dsa', hash: 'SHA-256' },
  '1.3.101.110': { name: 'X25519', family: 'key' },
  '1.3.101.111': { name: 'X448', family: 'key' },
};

const DIGESTS: Record<string, { name: string; hash: HashName; bits: number; weak?: string }> = {
  '1.3.14.3.2.26': { name: 'SHA-1', hash: 'SHA-1', bits: 160, weak: 'SHA-1 is not collision resistant' },
  '2.16.840.1.101.3.4.2.1': { name: 'SHA-256', hash: 'SHA-256', bits: 256 },
  '2.16.840.1.101.3.4.2.2': { name: 'SHA-384', hash: 'SHA-384', bits: 384 },
  '2.16.840.1.101.3.4.2.3': { name: 'SHA-512', hash: 'SHA-512', bits: 512 },
  '2.16.840.1.101.3.4.2.4': { name: 'SHA-224', hash: 'SHA-224', bits: 224 },
  '1.2.840.113549.2.5': { name: 'MD5', hash: 'MD5', bits: 128, weak: 'MD5 is broken' },
};

export function describeDigestOid(oid: string): AlgInfo {
  const d = DIGESTS[oid];
  if (!d) return { oid, name: `unknown digest ${oid}`, family: 'unknown' };
  return { oid, name: d.name, family: 'digest', hash: d.hash, weak: d.weak };
}

export function digestBits(oid: string): number {
  return DIGESTS[oid]?.bits ?? 0;
}

export function describeAlgOid(oid: string, params?: Asn1Node | null): AlgInfo {
  const base = ALGS[oid];
  if (!base) return { oid, name: `unknown algorithm ${oid}`, family: 'unknown' };
  const info: AlgInfo = { oid, ...base };
  if (base.family === 'rsa-pss' && params) {
    try { info.pss = parsePssParams(params); } catch { /* defaults */ }
  }
  return info;
}

function hashNameFromAlgNode(node: Asn1Node): HashName {
  const oid = node.child(0) ? oidToString(node.child(0)!) : '';
  const d = DIGESTS[oid];
  if (!d) throw new Error('unknown PSS hash');
  return d.hash;
}

function parsePssParams(params: Asn1Node): { hash: HashName; mgfHash: HashName; saltLength: number } {
  let hash: HashName = 'SHA-1';
  let mgfHash: HashName = 'SHA-1';
  let saltLength = 20;
  for (const c of params.children()) {
    if (c.tagClass !== 2) continue;
    if (c.tagNumber === 0) {
      const h = parseAsn1(c.data);
      hash = hashNameFromAlgNode(h);
    } else if (c.tagNumber === 1) {
      const mgf = parseAsn1(c.data);
      const mgfOid = mgf.child(0) ? oidToString(mgf.child(0)!) : '';
      if (mgfOid !== '1.2.840.113549.1.1.8') throw new Error('unsupported MGF in PSS');
      const mgfParam = mgf.child(1);
      if (mgfParam) mgfHash = hashNameFromAlgNode(parseAsn1(mgfParam.data));
    } else if (c.tagNumber === 2) {
      const n = parseAsn1(c.data);
      saltLength = nodeInt(n);
    }
  }
  return { hash, mgfHash, saltLength };
}

export function curveName(oid: string): string | null {
  if (oid === '1.2.840.10045.3.1.7') return 'P-256';
  if (oid === '1.3.132.0.34') return 'P-384';
  if (oid === '1.3.132.0.35') return 'P-521';
  return null;
}

export function curveOidName(oid: string): string {
  const n = curveName(oid);
  if (n) return n;
  if (oid === '1.3.132.0.10') return 'secp256k1';
  if (oid === '1.2.840.113549.1.9.1.8') return 'brainpoolP256r1';
  return oid;
}

function derEcdsaToRaw(sig: Uint8Array, size: number): Uint8Array {
  const seq = parseAsn1(sig);
  const r = seq.child(0);
  const s = seq.child(1);
  if (!r || !s) throw new Error('bad ECDSA signature');
  const out = new Uint8Array(size * 2);
  const rb = r.data, sb = s.data;
  // strip leading zeros
  let ro = 0, so = 0;
  while (ro < rb.length - 1 && rb[ro] === 0) ro++;
  while (so < sb.length - 1 && sb[so] === 0) so++;
  const rl = rb.length - ro, sl = sb.length - so;
  if (rl > size || sl > size) throw new Error('ECDSA integer too large');
  out.set(rb.subarray(ro), size - rl);
  out.set(sb.subarray(so), size * 2 - sl);
  return out;
}

const HASH_LEN: Record<HashName, number> = { 'SHA-1': 20, 'SHA-224': 28, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64, 'MD5': 16 };

// Returns true/false, or null when this runtime cannot do that algorithm (Ed448, DSA).
export async function verifySignatureWithKey(
  spkiDer: Uint8Array,
  sigAlg: AlgInfo,
  digestAlg: AlgInfo | null,
  data: Uint8Array,
  signature: Uint8Array,
  curve?: string | null,
): Promise<boolean | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const hash = sigAlg.hash ?? digestAlg?.hash;
  try {
    if (sigAlg.family === 'rsa') {
      if (!hash) return null;
      const key = await subtle.importKey('spki', spkiDer as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
      return await subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, signature as BufferSource, data as BufferSource);
    }
    if (sigAlg.family === 'rsa-pss') {
      const pss = sigAlg.pss ?? { hash: hash ?? 'SHA-1', mgfHash: hash ?? 'SHA-1', saltLength: 20 };
      const key = await subtle.importKey('spki', spkiDer as BufferSource, { name: 'RSA-PSS', hash: pss.hash }, false, ['verify']);
      return await subtle.verify({ name: 'RSA-PSS', saltLength: pss.saltLength }, key, signature as BufferSource, data as BufferSource);
    }
    if (sigAlg.family === 'ecdsa') {
      if (!hash || !curve) return null;
      const size = curve === 'P-256' ? 32 : curve === 'P-384' ? 48 : curve === 'P-521' ? 66 : 0;
      if (!size) return null;
      const raw = derEcdsaToRaw(signature, size);
      const key = await subtle.importKey('spki', spkiDer as BufferSource, { name: 'ECDSA', namedCurve: curve }, false, ['verify']);
      return await subtle.verify({ name: 'ECDSA', hash }, key, raw as BufferSource, data as BufferSource);
    }
    if (sigAlg.family === 'ed25519') {
      const key = await subtle.importKey('spki', spkiDer as BufferSource, { name: 'Ed25519' }, false, ['verify']);
      return await subtle.verify({ name: 'Ed25519' }, key, signature as BufferSource, data as BufferSource);
    }
    return null;
  } catch {
    return false;
  }
}

export function effectivePssHash(sigAlg: AlgInfo, digestAlg: AlgInfo | null): HashName | null {
  return sigAlg.hash ?? digestAlg?.hash ?? null;
}

export { HASH_LEN };
