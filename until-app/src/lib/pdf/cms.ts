// CMS SignedData (RFC 5652): signer infos, signed attributes, digest and signature checks,
// certificate chain building. This is the heart of what a PDF signature really contains.
import {
  parseAsn1, oidToString, nodeBytes, nodeInt, nodeString, nodeTime, isContext,
  type Asn1Node,
} from './asn1.ts';
import {
  describeAlgOid, describeDigestOid, verifySignatureWithKey, type AlgInfo, type HashName,
} from './crypto-verify.ts';
import { parseCertificate, verifyCertSignedBy, certIsValidAt, type CertInfo } from './x509.ts';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2.js';
import { md5 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '../until/bytes.ts';

export const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
export const OID_ATTR_CONTENT_TYPE = '1.2.840.113549.1.9.3';
export const OID_ATTR_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
export const OID_ATTR_SIGNING_TIME = '1.2.840.113549.1.9.5';
export const OID_ATTR_CMS_ALG_PROTECT = '1.2.840.113549.1.9.52';

export interface CmsAttribute {
  oid: string;
  values: Asn1Node[];
}

export interface CmsSignerInfo {
  version: number;
  sidType: 'issuer-serial' | 'ski' | 'unknown';
  issuerRaw: Uint8Array | null;
  issuerText: string;
  serialHex: string | null;
  ski: string | null;
  digestAlg: AlgInfo;
  signedAttrs: CmsAttribute[] | null;
  signedAttrsDer: Uint8Array | null;
  sigAlg: AlgInfo;
  signature: Uint8Array;
  unsignedAttrs: CmsAttribute[] | null;
  cert: CertInfo | null;
  contentType: string | null;
  signingTime: number | null;
  messageDigest: Uint8Array | null;
}

export interface CmsSignedData {
  der: Uint8Array;
  version: number;
  encapContentType: string;
  eContent: Uint8Array | null;
  certificates: CertInfo[];
  signerInfos: CmsSignerInfo[];
}

export interface ChainLink {
  subject: string;
  issuer: string;
  ca: boolean;
  from: number;
  to: number;
  signatureOk: boolean | null;
  selfIssued: boolean;
}

export interface CmsSignerVerify {
  cmsDigestOk: boolean | null;
  signatureOk: boolean | null;
  digestAlg: string;
  sigAlg: string;
  keyAlg: string;
  keyBits: number | null;
  curve: string | null;
  cert: CertInfo | null;
  chain: ChainLink[];
  validAtSigning: boolean | null;
  expiredNow: boolean;
  signingTime: number | null;
  notes: string[];
  error: string | null;
  ok: boolean;
}

function hashWith(name: HashName, data: Uint8Array): Uint8Array {
  switch (name) {
    case 'SHA-1': return sha1(data);
    case 'SHA-224': return sha224(data);
    case 'SHA-256': return sha256(data);
    case 'SHA-384': return sha384(data);
    case 'SHA-512': return sha512(data);
    case 'MD5': return md5(data);
    default: throw new Error(`unsupported hash ${name}`);
  }
}

export function digestBytes(name: HashName, data: Uint8Array): Uint8Array {
  return hashWith(name, data);
}

function parseAttributes(node: Asn1Node): CmsAttribute[] {
  const out: CmsAttribute[] = [];
  for (const attr of node.children()) {
    const typeNode = attr.child(0);
    const valuesNode = attr.child(1);
    if (!typeNode || !valuesNode) continue;
    out.push({ oid: oidToString(typeNode), values: valuesNode.children() });
  }
  return out;
}

function attrValue(attrs: CmsAttribute[] | null, oid: string): Asn1Node | null {
  if (!attrs) return null;
  const a = attrs.find((x) => x.oid === oid);
  return a?.values[0] ?? null;
}

export function parseCms(der: Uint8Array): CmsSignedData {
  const ci = parseAsn1(der);
  const ctNode = ci.child(0);
  if (!ctNode) throw new Error('empty ContentInfo');
  const ctOid = oidToString(ctNode);
  if (ctOid !== OID_SIGNED_DATA) throw new Error(`CMS content is not SignedData (${ctOid})`);
  const explicit = ci.child(1);
  if (!explicit) throw new Error('SignedData missing');
  const sd = parseAsn1(explicit.data);
  const kids = sd.children();
  let i = 0;
  const version = nodeInt(kids[i++]);
  i++; // digestAlgorithms
  const eci = kids[i++];
  const encapContentType = eci?.child(0) ? oidToString(eci.child(0)!) : '';
  let eContent: Uint8Array | null = null;
  const eciChild = eci?.child(1);
  if (eciChild && isContext(eciChild, 0)) {
    try {
      const oct = parseAsn1(eciChild.data);
      eContent = nodeBytes(oct);
    } catch { eContent = null; }
  }
  const certs: CertInfo[] = [];
  let signerInfosNode: Asn1Node | null = null;
  for (; i < kids.length; i++) {
    const k = kids[i];
    if (isContext(k, 0)) {
      for (const c of k.children()) {
        if (c.tagClass === 0 && c.tagNumber === 16) {
          try { certs.push(parseCertificate(c.raw)); } catch { /* skip non-X.509 choice */ }
        }
      }
    } else if (isContext(k, 1)) {
      // CRLs: not used for the signature check
    } else if (k.tagClass === 0 && k.tagNumber === 17) {
      signerInfosNode = k;
    }
  }
  if (!signerInfosNode) throw new Error('CMS has no signerInfos');
  const signerInfos: CmsSignerInfo[] = [];
  for (const siNode of signerInfosNode.children()) {
    const c = siNode.children();
    let j = 0;
    const siVersion = c[j] ? nodeInt(c[j]) : 1; j++;
    const sidNode = c[j++];
    let sidType: CmsSignerInfo['sidType'] = 'unknown';
    let issuerRaw: Uint8Array | null = null;
    let issuerText = '';
    let serialHex: string | null = null;
    let ski: string | null = null;
    if (sidNode && sidNode.tagClass === 0 && sidNode.tagNumber === 16) {
      sidType = 'issuer-serial';
      const iss = sidNode.child(0);
      const ser = sidNode.child(1);
      if (iss) { issuerRaw = iss.raw; issuerText = describeNameRaw(iss); }
      if (ser) serialHex = bytesToHex(ser.data).replace(/^00+/, '').toUpperCase();
    } else if (sidNode && isContext(sidNode, 0)) {
      sidType = 'ski';
      ski = bytesToHex(sidNode.data).replace(/^00+/, '').toUpperCase();
    }
    const digestAlgNode = c[j++];
    const digestAlg = digestAlgNode?.child(0)
      ? describeDigestOid(oidToString(digestAlgNode.child(0)!))
      : { oid: '', name: 'unknown', family: 'unknown' as const };
    let signedAttrsNode: Asn1Node | null = null;
    if (c[j] && isContext(c[j], 0)) { signedAttrsNode = c[j]; j++; }
    const sigAlgNode = c[j++];
    const sigAlgOid = sigAlgNode?.child(0) ? oidToString(sigAlgNode.child(0)!) : '';
    const sigAlgParams = sigAlgNode?.child(1) ?? null;
    const sigAlg = describeAlgOid(sigAlgOid, sigAlgParams);
    const sigNode = c[j++];
    const signature = sigNode ? nodeBytes(sigNode) : new Uint8Array(0);
    let unsignedAttrs: CmsAttribute[] | null = null;
    if (c[j] && isContext(c[j], 1)) unsignedAttrs = parseAttributes(c[j]);

    const signedAttrs = signedAttrsNode ? parseAttributes(signedAttrsNode) : null;
    let signedAttrsDer: Uint8Array | null = null;
    if (signedAttrsNode) {
      signedAttrsDer = signedAttrsNode.raw.slice();
      signedAttrsDer[0] = 0x31; // re-tag IMPLICIT [0] as SET OF for the signature
    }
    const ctAttr = attrValue(signedAttrs, OID_ATTR_CONTENT_TYPE);
    const mdAttr = attrValue(signedAttrs, OID_ATTR_MESSAGE_DIGEST);
    const stAttr = attrValue(signedAttrs, OID_ATTR_SIGNING_TIME);
    let contentType: string | null = null;
    let messageDigest: Uint8Array | null = null;
    let signingTime: number | null = null;
    try { if (ctAttr) contentType = oidToString(ctAttr); } catch { /* ignore */ }
    try { if (mdAttr) messageDigest = nodeBytes(mdAttr); } catch { /* ignore */ }
    try { if (stAttr) signingTime = nodeTime(stAttr); } catch { /* ignore */ }

    signerInfos.push({
      version: siVersion,
      sidType, issuerRaw, issuerText, serialHex, ski,
      digestAlg, signedAttrs, signedAttrsDer, sigAlg, signature, unsignedAttrs,
      cert: null, contentType, signingTime, messageDigest,
    });
  }
  // match certificates
  for (const si of signerInfos) {
    si.cert = findSignerCert(si, certs);
  }
  return { der, version, encapContentType, eContent, certificates: certs, signerInfos };
}

function describeNameRaw(node: Asn1Node): string {
  const parts: string[] = [];
  for (const rdn of node.children()) {
    for (const atv of rdn.children()) {
      const oidN = atv.child(0);
      const valN = atv.child(1);
      if (!oidN || !valN) continue;
      const oid = oidToString(oidN);
      const label = oid === '2.5.4.3' ? 'CN' : oid === '2.5.4.10' ? 'O' : oid === '2.5.4.6' ? 'C' : oid === '2.5.4.11' ? 'OU' : oid;
      parts.push(`${label}=${nodeString(valN)}`);
    }
  }
  return parts.join(', ');
}

function normSerial(hex: string): string {
  return hex.replace(/^0+/, '').toUpperCase();
}

function findSignerCert(si: CmsSignerInfo, certs: CertInfo[]): CertInfo | null {
  if (si.sidType === 'issuer-serial') {
    for (const c of certs) {
      if (normSerial(c.serialHex) !== normSerial(si.serialHex ?? '')) continue;
      if (si.issuerRaw && bytesEqual(c.issuerRaw, si.issuerRaw)) return c;
    }
    // some generators write the issuer name slightly differently: fall back to serial + display
    if (si.issuerText) {
      for (const c of certs) {
        if (normSerial(c.serialHex) === normSerial(si.serialHex ?? '') && c.issuerDisplay === si.issuerText) return c;
      }
    }
  } else if (si.sidType === 'ski') {
    for (const c of certs) if (c.ski && normSerial(c.ski) === normSerial(si.ski ?? '')) return c;
  }
  return null;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function effectiveSigAlg(si: CmsSignerInfo): AlgInfo {
  // CMS often writes plain rsaEncryption as signatureAlgorithm and puts the hash in digestAlgorithm.
  if (si.sigAlg.oid === '1.2.840.113549.1.1.1' && si.digestAlg.hash) {
    return { ...si.sigAlg, hash: si.digestAlg.hash, name: `RSA with ${si.digestAlg.hash}` };
  }
  if (si.sigAlg.family === 'rsa-pss') {
    const p = si.sigAlg.pss ?? { hash: si.digestAlg.hash ?? 'SHA-1', mgfHash: si.digestAlg.hash ?? 'SHA-1', saltLength: 20 };
    return { ...si.sigAlg, pss: p, hash: p.hash, name: `RSASSA-PSS with ${p.hash}` };
  }
  return si.sigAlg;
}

export const OID_TST_INFO = '1.2.840.113549.1.9.16.1.4';

export interface TstInfo {
  policyOid: string;
  imprintHashOid: string;
  imprintHash: Uint8Array;
  serialHex: string;
  genTime: number | null;
  tsa: string | null;
}

export function parseTstInfo(der: Uint8Array): TstInfo | null {
  try {
    const seq = parseAsn1(der);
    const c = seq.children();
    if (c.length < 5) return null;
    const policyOid = oidToString(c[1]);
    const imprint = c[2];
    const ha = imprint.child(0);
    const hm = imprint.child(1);
    if (!ha || !hm) return null;
    const imprintHashOid = oidToString(ha.child(0)!);
    const imprintHash = nodeBytes(hm);
    const serialHex = bytesToHex(c[3].data).replace(/^00+/, '').toUpperCase();
    let genTime: number | null = null;
    try { genTime = nodeTime(c[4]); } catch { genTime = null; }
    let tsa: string | null = null;
    for (let i = 5; i < c.length; i++) {
      if (isContext(c[i], 1)) {
        try {
          const gni = parseAsn1(c[i].data);
          if (gni.child(0)) tsa = nodeString(gni.child(0)!.child(0) ?? gni.child(0)!);
        } catch { /* ignore */ }
      }
    }
    return { policyOid, imprintHashOid, imprintHash, serialHex, genTime, tsa };
  } catch {
    return null;
  }
}

export async function verifyCmsSigner(
  sd: CmsSignedData,
  si: CmsSignerInfo,
  signedContent: Uint8Array,
  opts: { now?: number; claimedTime?: number | null } = {},
): Promise<CmsSignerVerify> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const sigAlg = effectiveSigAlg(si);
  const notes: string[] = [];
  const out: CmsSignerVerify = {
    cmsDigestOk: null,
    signatureOk: null,
    digestAlg: si.digestAlg.name,
    sigAlg: sigAlg.name,
    keyAlg: si.cert?.pubKeyAlg ?? 'unknown',
    keyBits: si.cert?.keyBits ?? null,
    curve: si.cert?.curve ?? null,
    cert: si.cert,
    chain: [],
    validAtSigning: null,
    expiredNow: false,
    signingTime: si.signingTime,
    notes,
    error: null,
    ok: false,
  };
  try {
    if (si.digestAlg.weak) notes.push(`${si.digestAlg.name}: ${si.digestAlg.weak}`);
    if (sigAlg.weak) notes.push(`${sigAlg.name}: ${sigAlg.weak}`);
    if (!si.cert) {
      out.error = 'signer certificate not found inside the signature';
      return out;
    }
    if (si.cert.extKeyUsage.length > 0 && !si.cert.extKeyUsage.includes('documentSigning') &&
        !si.cert.extKeyUsage.includes('emailProtection') && !si.cert.extKeyUsage.includes('adobeDocumentSigning') &&
        !si.cert.extKeyUsage.includes('codeSigning')) {
      notes.push(`certificate key usage is ${si.cert.extKeyUsage.join(', ')}`);
    }
    if (si.cert.keyUsage.length > 0 && !si.cert.keyUsage.includes('digitalSignature') && !si.cert.keyUsage.includes('contentCommitment')) {
      notes.push(`certificate keyUsage is ${si.cert.keyUsage.join(', ')} (no digitalSignature)`);
    }
    // messageDigest attribute must equal the hash of the signed content
    if (si.signedAttrs) {
      if (!si.messageDigest) {
        out.error = 'signed attributes have no messageDigest';
      } else if (!si.digestAlg.hash) {
        out.error = `unknown digest algorithm ${si.digestAlg.oid}`;
      } else {
        const actual = hashWith(si.digestAlg.hash, signedContent);
        out.cmsDigestOk = bytesEqual(actual, si.messageDigest);
        if (!out.cmsDigestOk) notes.push('messageDigest does not match the signed bytes');
      }
    }
    // the signature itself
    const dataToVerify = si.signedAttrsDer ?? signedContent;
    out.signatureOk = await verifySignatureWithKey(
      si.cert.spkiDer, sigAlg, si.digestAlg, dataToVerify, si.signature, si.cert.curve,
    );
    if (out.signatureOk === null) {
      notes.push(`this runtime cannot verify ${sigAlg.name} signatures`);
    } else if (out.signatureOk === false) {
      notes.push('the signature does not match the signer certificate key');
    }
    // chain
    const at = si.signingTime ?? opts.claimedTime ?? now;
    out.validAtSigning = certIsValidAt(si.cert, at);
    if (!out.validAtSigning) notes.push(`certificate was not valid at the signing time (${new Date(at * 1000).toISOString()})`);
    out.expiredNow = !certIsValidAt(si.cert, now);
    if (out.expiredNow) notes.push(`certificate expired on ${new Date(si.cert.notAfter * 1000).toISOString().slice(0, 10)}`);

    let current = si.cert;
    const seen = new Set<string>();
    let linkIndex = 0;
    while (linkIndex < 10 && !seen.has(current.sha256)) {
      seen.add(current.sha256);
      const issuerExact = sd.certificates.find((c) => c.sha256 !== current.sha256 && isIssuerOf(c, current));
      const issuerByName = sd.certificates.find((c) => c.sha256 !== current.sha256 && c.subjectDisplay === current.issuerDisplay);
      const chosen = issuerExact ?? issuerByName;
      if (!chosen) {
        if (current.selfIssued) {
          out.chain.push({
            subject: current.subjectDisplay, issuer: current.issuerDisplay, ca: current.isCA,
            from: current.notBefore, to: current.notAfter, signatureOk: null, selfIssued: true,
          });
        }
        break;
      }
      const sigOk = await verifyCertSignedBy(current, chosen);
      out.chain.push({
        subject: current.subjectDisplay, issuer: chosen.subjectDisplay, ca: chosen.isCA,
        from: chosen.notBefore, to: chosen.notAfter, signatureOk: sigOk, selfIssued: chosen.selfIssued,
      });
      current = chosen;
      linkIndex++;
      if (chosen.selfIssued) {
        const selfOk = await verifyCertSignedBy(chosen, chosen);
        if (selfOk !== null && !out.chain.some((l) => l.selfIssued)) {
          out.chain.push({
            subject: chosen.subjectDisplay, issuer: chosen.subjectDisplay, ca: chosen.isCA,
            from: chosen.notBefore, to: chosen.notAfter, signatureOk: selfOk, selfIssued: true,
          });
        }
        break;
      }
    }
    out.ok = out.signatureOk === true && (out.cmsDigestOk === true || out.cmsDigestOk === null) && !!si.cert;
  } catch (e) {
    out.error = e instanceof Error ? e.message : String(e);
    out.ok = false;
  }
  return out;
}

function isIssuerOf(candidate: CertInfo, cert: CertInfo): boolean {
  return bytesEqual(candidate.subjectRaw, cert.issuerRaw);
}
