// X.509 certificates: subject, issuer, validity, public key (RSA size, curve), extensions.
import {
  parseAsn1, oidToString, nodeInt, nodeBigInt, nodeString, nodeTime, bitStringBytes,
  isContext, type Asn1Node,
} from './asn1.ts';
import { describeAlgOid, curveName, curveOidName, verifySignatureWithKey, type AlgInfo } from './crypto-verify.ts';
import { sha256Hex } from '../until/hash.ts';
import { bytesToHex } from '../until/bytes.ts';

export interface NameFields {
  [short: string]: string;
}

export interface CertInfo {
  der: Uint8Array;
  tbsRaw: Uint8Array;
  sigValue: Uint8Array;
  sigAlg: AlgInfo;
  version: number;
  serialHex: string;
  issuer: NameFields;
  issuerDisplay: string;
  issuerRaw: Uint8Array;
  subject: NameFields;
  subjectDisplay: string;
  subjectRaw: Uint8Array;
  notBefore: number;
  notAfter: number;
  spkiDer: Uint8Array;
  pubKeyOid: string;
  pubKeyAlg: string;
  pubKeyFamily: AlgInfo['family'];
  keyBits: number | null;
  curve: string | null;
  keyUsage: string[];
  extKeyUsage: string[];
  isCA: boolean;
  ski: string | null;
  aki: string | null;
  crlUrls: string[];
  ocspUrls: string[];
  sha256: string;
  selfIssued: boolean;
}

const NAME_OIDS: Record<string, string> = {
  '2.5.4.3': 'CN', '2.5.4.4': 'SN', '2.5.4.5': 'serialNumber', '2.5.4.6': 'C',
  '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.9': 'street', '2.5.4.10': 'O',
  '2.5.4.11': 'OU', '2.5.4.12': 'title', '2.5.4.42': 'givenName', '2.5.4.97': 'organizationIdentifier',
  '1.2.840.113549.1.9.1': 'email',
};

const EKU_NAMES: Record<string, string> = {
  '1.3.6.1.5.5.7.3.1': 'serverAuth',
  '1.3.6.1.5.5.7.3.2': 'clientAuth',
  '1.3.6.1.5.5.7.3.3': 'codeSigning',
  '1.3.6.1.5.5.7.3.4': 'emailProtection',
  '1.3.6.1.5.5.7.3.8': 'timeStamping',
  '1.3.6.1.5.5.7.3.9': 'OCSPSigning',
  '1.3.6.1.5.5.7.3.36': 'documentSigning',
  '1.2.840.113583.1.1.5': 'adobeDocumentSigning',
  '1.3.6.1.4.1.311.10.3.12': 'msDocumentSigning',
  '1.3.6.1.5.5.8.2.2': 'emailProtection(CA/B)',
};

const KU_NAMES = ['digitalSignature', 'contentCommitment', 'keyEncipherment', 'dataEncipherment', 'keyAgreement', 'keyCertSign', 'cRLSign', 'encipherOnly', 'decipherOnly'];

export function parseName(node: Asn1Node): NameFields {
  const out: NameFields = {};
  for (const rdn of node.children()) {
    for (const atv of rdn.children()) {
      const oidNode = atv.child(0);
      const valNode = atv.child(1);
      if (!oidNode || !valNode) continue;
      const oid = oidToString(oidNode);
      const key = NAME_OIDS[oid] ?? oid;
      const value = nodeString(valNode).trim();
      out[key] = out[key] ? `${out[key]} + ${value}` : value;
    }
  }
  return out;
}

export function nameDisplay(n: NameFields): string {
  const parts: string[] = [];
  if (n.CN) parts.push(n.CN);
  if (n.O && n.O !== n.CN) parts.push(n.O);
  if (n.OU && !parts.includes(n.OU)) parts.push(n.OU);
  if (n.C && parts.length === 0) parts.push(n.C);
  if (n.email && !parts.includes(n.email)) parts.push(n.email);
  return parts.join(', ') || n.serialNumber || '(no name)';
}

function bitLength(bytes: Uint8Array): number {
  let i = 0;
  while (i < bytes.length && bytes[i] === 0) i++;
  if (i >= bytes.length) return 0;
  return (bytes.length - i - 1) * 8 + (32 - Math.clz32(bytes[i]));
}

export function parseSpki(spki: Asn1Node): {
  spkiDer: Uint8Array; pubKeyOid: string; alg: AlgInfo; keyBits: number | null; curve: string | null; family: AlgInfo['family'];
} {
  const algNode = spki.child(0)!;
  const keyNode = spki.child(1)!;
  const oid = oidToString(algNode.child(0)!);
  const params = algNode.child(1);
  let alg: AlgInfo;
  if (oid === '1.2.840.113549.1.1.10') alg = describeAlgOid('1.2.840.113549.1.1.1');
  else if (oid === '1.2.840.113549.1.1.1') alg = describeAlgOid(oid);
  else alg = describeAlgOid(oid, params);
  const keyBytes = bitStringBytes(keyNode);
  let keyBits: number | null = null;
  let curve: string | null = null;
  let family = alg.family;
  if (oid === '1.2.840.113549.1.1.1' || oid === '1.2.840.113549.1.1.10') {
    try {
      const rsa = parseAsn1(keyBytes);
      const modulus = rsa.child(0);
      if (modulus) keyBits = bitLength(modulus.data);
    } catch { keyBits = null; }
    family = 'rsa';
  } else if (oid === '1.2.840.10045.2.1') {
    const curveOid = params ? oidToString(params) : '';
    curve = curveName(curveOid);
    keyBits = curve === 'P-256' ? 256 : curve === 'P-384' ? 384 : curve === 'P-521' ? 521 : keyBytes.length * 8;
    family = 'ecdsa';
    if (!curve) curve = curveOidName(curveOid);
  } else if (oid === '1.3.101.112') {
    keyBits = 256; family = 'ed25519';
  } else if (oid === '1.3.101.113') {
    keyBits = 448; family = 'ed448';
  } else if (oid === '1.2.840.10040.4.1') {
    keyBits = keyBytes.length * 8; family = 'dsa';
  }
  return { spkiDer: spki.raw, pubKeyOid: oid, alg, keyBits, curve, family };
}

export function parseCertificate(der: Uint8Array): CertInfo {
  const root = parseAsn1(der);
  if (!root.constructed) throw new Error('certificate is not a SEQUENCE');
  const tbs = root.child(0)!;
  const sigAlgNode = root.child(1)!;
  const sigValNode = root.child(2)!;
  const sigAlg = describeAlgOid(
    oidToString(sigAlgNode.child(0)!),
    sigAlgNode.child(1),
  );
  const kids = tbs.children();
  let i = 0;
  let version = 1;
  if (kids[i] && isContext(kids[i], 0)) {
    version = nodeInt(parseAsn1(kids[i].data)) + 1;
    i++;
  }
  const serialHex = bytesToHex(kids[i]?.data ?? new Uint8Array()).toUpperCase();
  i++;
  const tbsSigAlg = kids[i]; i++;
  void tbsSigAlg;
  const issuerNode = kids[i]; i++;
  const validity = kids[i]; i++;
  const subjectNode = kids[i]; i++;
  const spkiNode = kids[i]; i++;
  const issuer = parseName(issuerNode);
  const subject = parseName(subjectNode);
  const notBefore = nodeTime(validity.child(0)!);
  const notAfter = nodeTime(validity.child(1)!);
  const spki = parseSpki(spkiNode);

  let keyUsage: string[] = [];
  let extKeyUsage: string[] = [];
  let isCA = false;
  let ski: string | null = null;
  let aki: string | null = null;
  const crlUrls: string[] = [];
  const ocspUrls: string[] = [];

  for (; i < kids.length; i++) {
    const k = kids[i];
    if (!isContext(k, 3)) continue;
    try {
      const exts = parseAsn1(k.data);
      for (const ext of exts.children()) {
        const extOid = oidToString(ext.child(0)!);
        const valueNode = ext.children()[ext.children().length - 1]!;
        const val = parseAsn1(valueNode.data);
        if (extOid === '2.5.29.19') {
          for (const c of val.children()) {
            if (c.tagNumber === 1 && c.tagClass === 0) isCA = c.data[0] !== 0;
          }
        } else if (extOid === '2.5.29.15') {
          const bytes = bitStringBytes(val);
          keyUsage = [];
          for (let b = 0; b < 9; b++) {
            const byte = bytes[Math.floor(b / 8)] ?? 0;
            if (byte & (0x80 >> (b % 8))) keyUsage.push(KU_NAMES[b]);
          }
        } else if (extOid === '2.5.29.37') {
          extKeyUsage = val.children().map((c) => EKU_NAMES[oidToString(c)] ?? oidToString(c));
        } else if (extOid === '2.5.29.14') {
          ski = bytesToHex(val.data).toUpperCase();
        } else if (extOid === '2.5.29.35') {
          for (const c of val.children()) if (isContext(c, 0)) aki = bytesToHex(c.data).toUpperCase();
        } else if (extOid === '2.5.29.31') {
          collectUrls(val, crlUrls);
        } else if (extOid === '1.3.6.1.5.5.7.1.1') {
          for (const ad of val.children()) {
            const method = ad.child(0) ? oidToString(ad.child(0)!) : '';
            const loc = ad.child(1);
            const url = loc ? extractGeneralNameUrl(loc) : null;
            if (url && method === '1.3.6.1.5.5.7.48.1') ocspUrls.push(url);
            if (url && method === '1.3.6.1.5.5.7.48.2') crlUrls.push(url);
          }
        }
      }
    } catch { /* skip broken extension */ }
  }

  const subjectDisplay = nameDisplay(subject);
  const issuerDisplay = nameDisplay(issuer);
  return {
    der,
    tbsRaw: tbs.raw,
    sigValue: bitStringBytes(sigValNode),
    sigAlg,
    version,
    serialHex,
    issuer, issuerDisplay, issuerRaw: issuerNode.raw,
    subject, subjectDisplay, subjectRaw: subjectNode.raw,
    notBefore, notAfter,
    spkiDer: spki.spkiDer,
    pubKeyOid: spki.pubKeyOid,
    pubKeyAlg: spki.alg.name,
    pubKeyFamily: spki.family,
    keyBits: spki.keyBits,
    curve: spki.curve,
    keyUsage, extKeyUsage, isCA, ski, aki, crlUrls, ocspUrls,
    sha256: sha256Hex(der),
    selfIssued: bytesToHex(issuerNode.raw) === bytesToHex(subjectNode.raw),
  };
}

function extractGeneralNameUrl(node: Asn1Node): string | null {
  // GeneralName [6] uniformResourceIdentifier IA5String, possibly inside wrappers
  if (node.tagClass === 2 && node.tagNumber === 6) return nodeString({ ...node, tagNumber: 0x16, tagClass: 0 }).trim();
  for (const c of node.children()) {
    const u = extractGeneralNameUrl(c);
    if (u) return u;
  }
  if (node.constructed) {
    try {
      const inner = parseAsn1(node.data);
      return extractGeneralNameUrl(inner);
    } catch { /* ignore */ }
  }
  return null;
}

function collectUrls(node: Asn1Node, out: string[]): void {
  if (node.constructed) for (const c of node.children()) collectUrls(c, out);
  else if (node.data.length > 8 && /^https?:\/\//.test(nodeString(node))) out.push(nodeString(node).trim());
  // context-tagged URI nodes are primitive with data starting http
  if (node.tagClass === 2 && node.tagNumber === 6) out.push(nodeString(node).trim());
}

export async function verifyCertSignedBy(cert: CertInfo, issuer: CertInfo): Promise<boolean | null> {
  return await verifySignatureWithKey(issuer.spkiDer, cert.sigAlg, null, cert.tbsRaw, cert.sigValue, issuer.curve);
}

export function certIsValidAt(cert: CertInfo, ts: number): boolean {
  return ts >= cert.notBefore && ts <= cert.notAfter;
}

export function describeKey(cert: CertInfo): string {
  if (cert.pubKeyFamily === 'rsa') return `RSA ${cert.keyBits ?? '?'} bit`;
  if (cert.pubKeyFamily === 'ecdsa') return `ECDSA ${cert.curve ?? '?'}`;
  if (cert.pubKeyFamily === 'ed25519') return 'Ed25519';
  if (cert.pubKeyFamily === 'ed448') return 'Ed448';
  return cert.pubKeyAlg;
}
