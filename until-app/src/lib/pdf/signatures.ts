// Finds every signature in a PDF (all revisions), checks ByteRange, CMS, certificates,
// and says plainly whether the file changed after signing.
import {
  PdfLexer, PdfName, PdfRef, PdfStream, PdfString, dictName, dictNumber, findBytes, asciiBytes,
  type PdfDict, type PdfValue,
} from './lexer.ts';
import { PdfDocument, type XrefSection } from './document.ts';
import { parseAsn1, nodeBytes } from './asn1.ts';
import { parseCms, verifyCmsSigner, digestBytes, parseTstInfo, OID_TST_INFO, type CmsSignedData, type CmsSignerVerify, type TstInfo } from './cms.ts';
import { describeDigestOid } from './crypto-verify.ts';
import { advise, type PolicyAdvice } from './nist.ts';
import { bytesEqual, concatBytes, bytesToHex } from '../until/bytes.ts';

export type SignatureStatus = 'valid' | 'changed' | 'suspect' | 'invalid' | 'unreadable';

export interface PdfSignatureInfo {
  index: number;
  fieldName: string | null;
  subFilter: string;
  filter: string | null;
  byteRange: number[] | null;
  byteRangeValid: boolean;
  gapOk: boolean;
  coversWholeFile: boolean;
  appendedBytes: number;
  changedAfterSigning: boolean;
  appendedLooksLikeUpdate: boolean;
  coveredByLaterSignature: number | null;
  contentsLength: number;
  signedAt: number | null;
  name: string | null;
  reason: string | null;
  location: string | null;
  cms: CmsSignedData | null;
  signers: CmsSignerVerify[];
  signer: CmsSignerVerify | null;
  status: SignatureStatus;
  policy: PolicyAdvice | null;
  timestamp: { genTime: number | null; imprintHashOid: string; imprintMatches: boolean; tsa: string | null } | null;
  errors: string[];
  notes: string[];
}

export interface PdfScanReport {
  fileName: string;
  bytes: number;
  parsed: boolean;
  encrypted: boolean;
  pageCount: number;
  revisionCount: number;
  signatures: PdfSignatureInfo[];
  errors: string[];
}

interface FoundDict {
  dict: PdfDict;
  fieldName: string | null;
}

function dictOf(v: PdfValue | undefined): PdfDict | null {
  if (v instanceof PdfStream) return v.dict;
  return v instanceof Map ? (v as PdfDict) : null;
}

function collectAcroFormFields(doc: PdfDocument): { found: FoundDict[]; names: Map<PdfValue, string> } {
  const found: FoundDict[] = [];
  const names = new Map<PdfValue, string>();
  const root = doc.catalog();
  if (!root) return { found, names };
  const acro = doc.dict(root.get('AcroForm'));
  if (!acro) return { found, names };
  const seen = new Set<number>();
  const walk = (node: PdfValue | undefined, prefix: string, depth: number) => {
    if (depth > 40) return;
    if (node instanceof PdfRef) {
      if (seen.has(node.num)) return;
      seen.add(node.num);
    }
    const d = doc.dict(node);
    if (!d) return;
    const t = d.get('T');
    const tn = t instanceof PdfString ? t.text() : '';
    const name = tn ? (prefix ? `${prefix}.${tn}` : tn) : prefix;
    const kids = doc.resolve(d.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) walk(k, name, depth + 1);
    const v = d.get('V');
    const vd = doc.dict(v);
    if (vd && vd.has('ByteRange') && vd.has('Contents')) {
      found.push({ dict: vd, fieldName: name || null });
      names.set(v as PdfValue, name);
    }
    // a merged field can itself be a signature dict
    if (d.has('ByteRange') && d.has('Contents')) {
      found.push({ dict: d, fieldName: name || null });
      if (node !== undefined) names.set(node, name);
    }
  };
  const fields = doc.resolve(acro.get('Fields'));
  if (Array.isArray(fields)) for (const f of fields) walk(f, '', 0);
  return { found, names };
}

function isSigDict(d: PdfDict): boolean {
  return d.has('ByteRange') && d.has('Contents');
}

function collectFromSections(doc: PdfDocument): FoundDict[] {
  const out: FoundDict[] = [];
  for (const section of doc.sections) {
    for (const [num, entry] of section.entries) {
      if (entry.type !== 1) continue;
      try {
        const v = doc.objectInSection(section as XrefSection, num);
        const d = dictOf(v ?? undefined);
        if (d && isSigDict(d)) out.push({ dict: d, fieldName: null });
      } catch { /* skip unreadable objects */ }
    }
  }
  return out;
}

// Last resort for files whose xref is broken: find dictionaries around /ByteRange in raw bytes.
function rawScan(data: Uint8Array): FoundDict[] {
  const out: FoundDict[] = [];
  const needle = asciiBytes('/ByteRange');
  let from = 0;
  for (let guard = 0; guard < 200; guard++) {
    const at = findBytes(data, needle, from);
    if (at < 0) break;
    from = at + needle.length;
    let start = at;
    let tries = 0;
    while (start > 0 && tries < 30) {
      const prev = findBytes(data.subarray(Math.max(0, start - 4000), start), asciiBytes('<<'));
      if (prev < 0) break;
      const abs = Math.max(0, start - 4000) + prev;
      try {
        const lex = new PdfLexer(data, abs);
        const val = lex.parseValue();
        const d = dictOf(val);
        if (d && isSigDict(d)) { out.push({ dict: d, fieldName: null }); break; }
      } catch { /* keep looking earlier */ }
      start = abs;
      tries++;
    }
  }
  return out;
}

function nameOf(v: PdfValue | undefined, doc: PdfDocument | null): string | null {
  const r = doc ? doc.resolve(v) : v;
  if (r instanceof PdfName) return r.name;
  return null;
}

function stringOf(v: PdfValue | undefined, doc: PdfDocument | null): string | null {
  const r = doc ? doc.resolve(v) : v;
  if (r instanceof PdfString) return r.text();
  return null;
}

export function parsePdfDate(s: string | null): number | null {
  if (!s) return null;
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(s.trim());
  if (!m) return null;
  const [year, month, day, hour, minute, second] = [m[1], m[2] ?? '01', m[3] ?? '01', m[4] ?? '00', m[5] ?? '00', m[6] ?? '00'].map(Number);
  let offsetMin = 0;
  const tz = /([+-])(\d{2})'?(\d{2})?'?\s*$/.exec(s);
  if (tz) offsetMin = (tz[1] === '+' ? 1 : -1) * (Number(tz[2]) * 60 + Number(tz[3] ?? '0'));
  const ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMin * 60000;
  return Math.floor(ms / 1000);
}

function trimDer(bytes: Uint8Array): Uint8Array {
  try {
    const n = parseAsn1(bytes);
    return bytes.subarray(0, n.end);
  } catch {
    // cut trailing zero padding
    let end = bytes.length;
    while (end > 0 && bytes[end - 1] === 0) end--;
    return bytes.subarray(0, end);
  }
}

interface RawSignature {
  dict: PdfDict;
  fieldName: string | null;
  byteRangeKey: string;
}

async function analyzeSignature(
  data: Uint8Array,
  raw: RawSignature,
  doc: PdfDocument | null,
  encrypted: boolean,
  now: number,
): Promise<PdfSignatureInfo> {
  const dict = raw.dict;
  const errors: string[] = [];
  const notes: string[] = [];
  const info: PdfSignatureInfo = {
    index: 0,
    fieldName: raw.fieldName,
    subFilter: nameOf(dict.get('SubFilter'), doc) ?? '',
    filter: nameOf(dict.get('Filter'), doc),
    byteRange: null, byteRangeValid: false, gapOk: false,
    coversWholeFile: false, appendedBytes: 0, changedAfterSigning: false,
    appendedLooksLikeUpdate: false, coveredByLaterSignature: null,
    contentsLength: 0, signedAt: null,
    name: stringOf(dict.get('Name'), doc),
    reason: stringOf(dict.get('Reason'), doc),
    location: stringOf(dict.get('Location'), doc),
    cms: null, signers: [], signer: null, status: 'unreadable', policy: null, timestamp: null, errors, notes,
  };
  const mDate = parsePdfDate(stringOf(dict.get('M'), doc));
  info.signedAt = mDate;

  // ByteRange
  const brVal = doc ? doc.resolve(dict.get('ByteRange')) : dict.get('ByteRange');
  let ranges: number[] | null = null;
  if (Array.isArray(brVal) && brVal.every((x) => typeof x === 'number')) ranges = brVal as number[];
  if (ranges) info.byteRange = ranges;
  if (!ranges || ranges.length < 4 || ranges.length % 2 !== 0) {
    errors.push('ByteRange is missing or malformed');
  } else {
    let ok = true;
    let signedTotal = 0;
    for (let i = 0; i < ranges.length; i += 2) {
      const off = ranges[i], len = ranges[i + 1];
      if (off < 0 || len < 0 || off + len > data.length) { ok = false; break; }
      if (i > 0 && off < ranges[i - 2] + ranges[i - 1]) { ok = false; break; }
      signedTotal += len;
    }
    if (ranges[0] !== 0) ok = false;
    info.byteRangeValid = ok;
    if (!ok) errors.push('ByteRange points outside the file or overlaps');
    // gap between the ranges should hold the Contents string
    if (ok) {
      const gapStart = ranges[0] + ranges[1];
      const gapEnd = ranges[2];
      const gapLen = gapEnd - gapStart;
      const gapFirst = gapLen > 0 ? data[gapStart] : -1;
      const gapLast = gapLen > 0 ? data[gapEnd - 1] : -1;
      const starts = gapFirst === 0x3c || gapFirst === 0x28;
      const ends = gapLast === 0x3e || gapLast === 0x29;
      const gap = gapLen > 0 ? data.subarray(gapStart, gapEnd) : new Uint8Array(0);
      const contentsVal0 = doc ? doc.resolve(dict.get('Contents')) : dict.get('Contents');
      const contentsLen0 = contentsVal0 instanceof PdfString ? contentsVal0.bytes.length : 0;
      if (!starts || !ends) {
        info.gapOk = false;
        info.byteRangeValid = false;
        errors.push('the ByteRange gap does not hold the Contents string');
      } else {
        info.gapOk = gapHasOnlyString(gap, contentsLen0);
        if (!info.gapOk) {
          if (gapLen < contentsLen0 * 2) {
            info.byteRangeValid = false;
            errors.push('the ByteRange gap is too small to hold the Contents string');
          } else {
            notes.push('unsigned bytes sit inside the gap around Contents');
          }
        }
      }
    }
    // contents
    const contentsVal = doc ? doc.resolve(dict.get('Contents')) : dict.get('Contents');
    if (contentsVal instanceof PdfString) {
      info.contentsLength = contentsVal.bytes.length;
      if (encrypted) {
        errors.push('the PDF is encrypted: the signature bytes cannot be read');
      } else if (ok) {
        const signedParts: Uint8Array[] = [];
        for (let i = 0; i < ranges.length; i += 2) signedParts.push(data.subarray(ranges[i], ranges[i] + ranges[i + 1]));
        const signedBytes = concatBytes(...signedParts);
        const lastEnd = ranges[ranges.length - 2] + ranges[ranges.length - 1];
        info.coversWholeFile = lastEnd === data.length && ranges.length === 4;
        info.appendedBytes = Math.max(0, data.length - lastEnd);
        info.changedAfterSigning = info.appendedBytes > 0;
        if (info.changedAfterSigning) {
          const tail = data.subarray(lastEnd);
          info.appendedLooksLikeUpdate = findBytes(tail, asciiBytes('startxref')) >= 0 || findBytes(tail, asciiBytes('trailer')) >= 0 || findBytes(tail, asciiBytes('/XRef')) >= 0;
        }
        // CMS
        const contents = trimDer(contentsVal.bytes);
        let sd: CmsSignedData | null = null;
        try {
          sd = parseCms(contents);
        } catch (e) {
          errors.push(`CMS could not be read: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (sd) {
          info.cms = sd;
          let signedContent: Uint8Array = signedBytes;
          const sub = info.subFilter;
          if (sub === 'adbe.pkcs7.sha1') {
            if (!sd.eContent) {
              errors.push('adbe.pkcs7.sha1 needs an embedded SHA-1 digest');
            } else {
              const expected = digestBytes('SHA-1', signedBytes);
              if (!bytesEqual(expected, sd.eContent)) errors.push('SHA-1 of the signed bytes does not match the embedded digest');
              signedContent = sd.eContent;
            }
          } else if (sub === 'ETSI.RFC3161' || sd.encapContentType === OID_TST_INFO) {
            if (!sd.eContent) {
              errors.push('RFC 3161 timestamp token has no embedded TSTInfo');
            } else {
              signedContent = sd.eContent;
              const tst: TstInfo | null = parseTstInfo(sd.eContent);
              if (!tst) {
                errors.push('TSTInfo could not be read');
              } else {
                const imprAlg = describeDigestOid(tst.imprintHashOid);
                let matches = false;
                if (imprAlg.hash) {
                  const actual = digestBytes(imprAlg.hash, signedBytes);
                  matches = bytesEqual(actual, tst.imprintHash);
                }
                info.timestamp = {
                  genTime: tst.genTime,
                  imprintHashOid: tst.imprintHashOid,
                  imprintMatches: matches,
                  tsa: tst.tsa,
                };
                if (tst.genTime) info.signedAt = tst.genTime;
                if (!matches) {
                  errors.push('the timestamp message imprint does not match the signed bytes');
                } else {
                  notes.push('RFC 3161 timestamp token: the time is asserted by the timestamp authority');
                }
              }
            }
          } else if (sd.eContent && !bytesEqual(sd.eContent, signedBytes)) {
            notes.push('the CMS carries embedded content that differs from the ByteRange bytes');
          }
          if (sub && sub !== 'adbe.pkcs7.detached' && sub !== 'ETSI.CAdES.detached' && sub !== 'adbe.pkcs7.sha1' && sub !== 'ETSI.RFC3161') {
            notes.push(`SubFilter ${sub}: checked as detached CMS`);
          }
          for (const si of sd.signerInfos) {
            const res = await verifyCmsSigner(sd, si, signedContent, { now, claimedTime: mDate });
            info.signers.push(res);
          }
          info.signer = info.signers[0] ?? null;
          if (info.signer?.signingTime) info.signedAt = info.signer.signingTime;
          if (!info.signer) errors.push('the CMS has no signer');
          for (const s of info.signers) {
            if (s.error) errors.push(s.error);
            notes.push(...s.notes);
          }
          if (info.signer?.cert) {
            const fam = info.signer.cert.pubKeyFamily;
            const family = fam === 'ed25519' || fam === 'ed448' ? 'eddsa' : fam;
            info.policy = advise({
              keyFamily: family,
              keyBits: info.signer.cert.keyBits,
              curve: info.signer.cert.curve,
              digestHash: info.signer.digestAlg,
              sigAlgName: info.signer.sigAlg,
            });
          }
          const sigOk = info.signers.length > 0 && info.signers.every((s) => s.ok);
          const digestBad = info.signers.some((s) => s.cmsDigestOk === false);
          const stampBad = info.timestamp !== null && !info.timestamp.imprintMatches;
          if (sigOk && !digestBad && !stampBad && info.byteRangeValid) {
            info.status = info.changedAfterSigning ? 'changed' : info.gapOk ? 'valid' : 'suspect';
          } else {
            info.status = 'invalid';
            if (!sigOk) errors.push('at least one signer check failed');
          }
        } else {
          info.status = 'invalid';
        }
      }
    } else {
      errors.push('Contents is missing');
      info.status = 'invalid';
    }
  }
  if (info.status === 'unreadable' && errors.length === 0) info.status = 'invalid';
  return info;
}

function gapHasOnlyString(gap: Uint8Array, contentsLen: number): boolean {
  let i = 0;
  while (i < gap.length && (gap[i] === 0x20 || gap[i] === 0x0a || gap[i] === 0x0d || gap[i] === 0x09)) i++;
  if (i >= gap.length) return false;
  if (gap[i] === 0x3c) {
    i++;
    let hex = 0;
    while (i < gap.length && gap[i] !== 0x3e) {
      const c = gap[i];
      const isHex = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
      const isWs = c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
      if (!isHex && !isWs) return false;
      if (isHex) hex++;
      i++;
    }
    if (i >= gap.length) return false;
    i++; // >
    let rest = false;
    for (; i < gap.length; i++) {
      const c = gap[i];
      if (!(c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09)) { rest = true; break; }
    }
    if (rest) return false;
    return Math.ceil(hex / 2) === contentsLen;
  }
  if (gap[i] === 0x28) {
    // literal string: walk with escapes
    let depth = 1; i++;
    let bytes = 0;
    while (i < gap.length && depth > 0) {
      const c = gap[i++];
      if (c === 0x5c) { i++; bytes++; continue; }
      if (c === 0x28) depth++;
      else if (c === 0x29) { depth--; if (depth === 0) break; }
      bytes++;
    }
    if (depth !== 0) return false;
    for (; i < gap.length; i++) {
      const c = gap[i];
      if (!(c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09)) return false;
    }
    return bytes === contentsLen;
  }
  return false;
}

function gapLenTooBig(data: Uint8Array, ranges: number[], contentsLen: number): boolean {
  if (ranges.length !== 4) return false;
  const gapLen = ranges[2] - (ranges[0] + ranges[1]);
  // hex string: 2 bytes per byte + angle brackets; allow whitespace and line breaks
  const maxReasonable = contentsLen * 2 + Math.ceil(contentsLen / 32) + 64;
  if (gapLen <= maxReasonable) return false;
  // check the gap holds only the Contents string and whitespace
  const gap = data.subarray(ranges[0] + ranges[1], ranges[2]);
  let hexChars = 0;
  for (let i = 1; i < gap.length - 1; i++) {
    const c = gap[i];
    if ((c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66)) hexChars++;
    else if (c === 0x0a || c === 0x0d || c === 0x20 || c === 0x09) continue;
    else return false;
  }
  return hexChars >= contentsLen * 2;
}

export async function scanPdfBytes(data: Uint8Array, opts: { name?: string; now?: number } = {}): Promise<PdfScanReport> {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const report: PdfScanReport = {
    fileName: opts.name ?? 'document.pdf',
    bytes: data.length,
    parsed: false,
    encrypted: false,
    pageCount: 0,
    revisionCount: 0,
    signatures: [],
    errors: [],
  };
  let doc: PdfDocument | null = null;
  try {
    doc = new PdfDocument(data);
    report.parsed = true;
    report.encrypted = doc.encrypted;
    report.revisionCount = doc.sections.length;
    report.pageCount = doc.pageCount();
  } catch (e) {
    report.errors.push(`PDF structure: ${e instanceof Error ? e.message : String(e)}`);
  }

  const found: FoundDict[] = [];
  if (doc) {
    try { found.push(...collectAcroFormFields(doc).found); } catch { /* ignore */ }
    try { found.push(...collectFromSections(doc)); } catch { /* ignore */ }
  }
  if (found.length === 0 && (!doc || !report.encrypted)) {
    try { found.push(...rawScan(data)); } catch { /* ignore */ }
  }

  // dedupe by ByteRange + Contents length
  const seen = new Set<string>();
  const rawSigs: RawSignature[] = [];
  for (const f of found) {
    const br = f.dict.get('ByteRange');
    const ct = f.dict.get('Contents');
    const key = JSON.stringify(Array.isArray(br) ? br : []) + ':' + (ct instanceof PdfString ? ct.bytes.length : 0);
    if (seen.has(key)) continue;
    seen.add(key);
    rawSigs.push({ dict: f.dict, fieldName: f.fieldName, byteRangeKey: key });
  }

  const infos: PdfSignatureInfo[] = [];
  for (const rs of rawSigs) {
    infos.push(await analyzeSignature(data, rs, doc, report.encrypted, now));
  }

  // order by how much of the file each signature covers; a later signature covers an earlier one
  infos.sort((a, b) => sigEnd(a) - sigEnd(b));
  infos.forEach((s, i) => { s.index = i; });
  for (let i = 0; i < infos.length; i++) {
    const a = infos[i];
    if (!a.changedAfterSigning) continue;
    for (let j = i + 1; j < infos.length; j++) {
      const b = infos[j];
      if (b.byteRange && a.byteRange && b.byteRange[2] + b.byteRange[3] >= data.length && b.byteRangeValid) {
        a.coveredByLaterSignature = j;
        break;
      }
    }
  }
  report.signatures = infos;
  if (found.length === 0) report.errors.push('no signature found in this PDF');
  return report;
}

function sigEnd(s: PdfSignatureInfo): number {
  if (!s.byteRange || s.byteRange.length < 4) return Number.MAX_SAFE_INTEGER;
  return s.byteRange[s.byteRange.length - 2] + s.byteRange[s.byteRange.length - 1];
}

export function signatureIsGood(s: PdfSignatureInfo): boolean {
  return s.status === 'valid' || s.status === 'changed' || s.status === 'suspect';
}

export function summarizeSignature(s: PdfSignatureInfo): string {
  const who = s.signer?.cert?.subjectDisplay ?? 'unknown signer';
  const alg = s.policy?.label ?? s.signer?.sigAlg ?? 'unknown';
  return `${who} · ${alg} · ${s.status}`;
}

export { bytesToHex };
