// DER/BER ASN.1 parser for certificates and CMS (RFC 5280, RFC 5652).

export interface Asn1Node {
  bytes: Uint8Array;
  tagClass: number;
  constructed: boolean;
  tagNumber: number;
  tagByte: number;
  start: number;
  headerLen: number;
  length: number;
  contentStart: number;
  contentEnd: number;
  end: number;
  indefinite: boolean;
  raw: Uint8Array;
  data: Uint8Array;
  children(): Asn1Node[];
  child(i: number): Asn1Node | null;
}

function makeNode(bytes: Uint8Array, start: number, depth: number): Asn1Node {
  if (start + 2 > bytes.length) throw new Error('ASN.1 truncated');
  let p = start;
  const first = bytes[p++];
  const tagClass = first >> 6;
  const constructed = (first & 0x20) !== 0;
  let tagNumber = first & 0x1f;
  if (tagNumber === 0x1f) {
    tagNumber = 0;
    let b: number;
    do { b = bytes[p++]; tagNumber = (tagNumber << 7) | (b & 0x7f); } while (b & 0x80 && p < bytes.length);
  }
  const lenByte = bytes[p++];
  let length: number;
  let indefinite = false;
  if (lenByte === 0x80) {
    indefinite = true; length = -1;
  } else if (lenByte < 0x80) {
    length = lenByte;
  } else {
    const n = lenByte & 0x7f;
    if (n > 4 || p + n > bytes.length) throw new Error('ASN.1 length too large');
    length = 0;
    for (let i = 0; i < n; i++) length = length * 256 + bytes[p++];
  }
  const headerLen = p - start;
  let contentEnd: number;
  let end: number;
  if (!indefinite) {
    contentEnd = p + length;
    if (contentEnd > bytes.length) throw new Error('ASN.1 content past end');
    end = contentEnd;
  } else {
    // find EOC 00 00 after nested children
    let q = p;
    while (q + 1 < bytes.length) {
      if (bytes[q] === 0 && bytes[q + 1] === 0) break;
      const child = makeNode(bytes, q, depth + 1);
      q = child.end;
    }
    contentEnd = q;
    end = Math.min(bytes.length, q + 2);
  }
  let parsedChildren: Asn1Node[] | null = null;
  const node: Asn1Node = {
    bytes, tagClass, constructed, tagNumber, tagByte: first, start, headerLen, length,
    contentStart: p, contentEnd, end, indefinite,
    raw: bytes.subarray(start, end),
    data: bytes.subarray(p, contentEnd),
    children() {
      if (parsedChildren) return parsedChildren;
      const out: Asn1Node[] = [];
      if (constructed) {
        let q = p;
        while (q < contentEnd) {
          if (bytes[q] === 0 && bytes[q + 1] === 0 && q === contentEnd) break;
          if (indefinite && bytes[q] === 0 && bytes[q + 1] === 0) break;
          const c = makeNode(bytes, q, depth + 1);
          if (c.end <= q) break;
          out.push(c);
          q = c.end;
        }
      }
      parsedChildren = out;
      return out;
    },
    child(i: number) {
      return node.children()[i] ?? null;
    },
  };
  return node;
}

export function parseAsn1(bytes: Uint8Array, offset = 0, depth = 0): Asn1Node {
  if (depth > 60) throw new Error('ASN.1 nesting too deep');
  return makeNode(bytes, offset, depth);
}

export function parseAsn1All(bytes: Uint8Array, offset = 0): { node: Asn1Node; next: number } {
  const node = makeNode(bytes, offset, 0);
  return { node, next: node.end };
}

export function isContext(node: Asn1Node, num?: number): boolean {
  return node.tagClass === 2 && (num === undefined || node.tagNumber === num);
}

export function isUniversal(node: Asn1Node, num: number): boolean {
  return node.tagClass === 0 && node.tagNumber === num;
}

export function oidToString(node: Asn1Node): string {
  const d = node.data;
  if (d.length === 0) return '';
  const parts: number[] = [];
  parts.push(Math.floor(d[0] / 40), d[0] % 40);
  let v = 0;
  for (let i = 1; i < d.length; i++) {
    v = v * 128 + (d[i] & 0x7f);
    if (!(d[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join('.');
}

export function toBigInt(bytes: Uint8Array): bigint {
  if (bytes.length === 0) return 0n;
  let v = 0n;
  for (let i = 0; i < bytes.length; i++) v = (v << 8n) | BigInt(bytes[i]);
  return v;
}

export function nodeBigInt(node: Asn1Node): bigint {
  if (!isUniversal(node, 2)) throw new Error('expected INTEGER');
  return toBigInt(node.data);
}

export function nodeInt(node: Asn1Node): number {
  const b = nodeBigInt(node);
  if (b > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('INTEGER too large');
  return Number(b);
}

export function nodeBytes(node: Asn1Node): Uint8Array {
  if (node.constructed) {
    const parts = node.children().map(nodeBytes);
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  return node.data;
}

export function bitStringBytes(node: Asn1Node): Uint8Array {
  const d = nodeBytes(node);
  if (d.length === 0) return new Uint8Array(0);
  // first byte: number of unused bits
  return d.subarray(1);
}

export function nodeString(node: Asn1Node): string {
  const d = nodeBytes(node);
  if (node.tagNumber === 0x1e || (node.tagClass === 0 && node.tagNumber === 0x1e)) {
    let s = '';
    for (let i = 0; i + 1 < d.length; i += 2) s += String.fromCharCode((d[i] << 8) | d[i + 1]);
    return s;
  }
  let out = '';
  for (let i = 0; i < d.length; i++) out += String.fromCharCode(d[i]);
  return out;
}

export function nodeTime(node: Asn1Node): number {
  const s = nodeString(node);
  let year: number, rest: string;
  if (node.tagNumber === 0x17) { // UTCTime YYMMDDHHMM[SS]Z
    year = Number(s.slice(0, 2));
    year = year < 50 ? 2000 + year : 1900 + year;
    rest = s.slice(2);
  } else if (node.tagNumber === 0x18) { // GeneralizedTime YYYYMMDDHHMM[SS[.f]]Z
    year = Number(s.slice(0, 4));
    rest = s.slice(4);
  } else throw new Error('not a time node');
  const month = Number(rest.slice(0, 2));
  const day = Number(rest.slice(2, 4));
  const hour = Number(rest.slice(4, 6));
  const minute = Number(rest.slice(6, 8));
  let second = 0;
  let idx = 8;
  if (/^\d{2}/.test(rest.slice(idx))) { second = Number(rest.slice(idx, idx + 2)); idx += 2; }
  if (rest[idx] === '.' || rest[idx] === ',') {
    const m = /^[.,]\d+/.exec(rest.slice(idx));
    if (m) idx += m[0].length;
  }
  let offsetMin = 0;
  const tz = rest.slice(idx);
  if (tz.startsWith('+') || tz.startsWith('-')) {
    const sign = tz[0] === '+' ? 1 : -1;
    const hh = Number(tz.slice(1, 3) || '0');
    const mm = Number(tz.slice(3, 5) || '0');
    offsetMin = sign * (hh * 60 + mm);
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMin * 60000;
  return Math.floor(ms / 1000);
}

// Offset inside node.data of a child; handy for building signed attribute sets.
export function rawChildren(node: Asn1Node): Uint8Array[] {
  return node.children().map((c) => c.raw);
}
