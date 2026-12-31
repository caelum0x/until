// PDF tokens and objects, written from the PDF 1.7 spec (ISO 32000-1).
// No dependency: offsets and byte ranges matter here, so the parser works on bytes.

export class PdfName {
  name: string;
  constructor(name: string) { this.name = name; }
}

export class PdfString {
  bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  text(): string {
    const b = this.bytes;
    if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
      let s = '';
      for (let i = 2; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
      return s;
    }
    if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
      return new TextDecoder().decode(b.subarray(3));
    }
    let s = '';
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return s;
  }
}

export class PdfRef {
  num: number;
  gen: number;
  constructor(num: number, gen: number) { this.num = num; this.gen = gen; }
}

export class PdfStream {
  dict: PdfDict;
  raw: Uint8Array;
  start: number;
  end: number;
  constructor(dict: PdfDict, raw: Uint8Array, start: number, end: number) {
    this.dict = dict; this.raw = raw; this.start = start; this.end = end;
  }
}

export type PdfDict = Map<string, PdfValue>;
export type PdfValue =
  | number | boolean | null | PdfName | PdfString | PdfRef | PdfStream | PdfValue[] | PdfDict;

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

export function isWhitespace(b: number): boolean { return WS.has(b); }
export function isDelimiter(b: number): boolean { return DELIM.has(b); }

export class PdfLexer {
  data: Uint8Array;
  pos: number;
  constructor(data: Uint8Array, pos = 0) {
    this.data = data; this.pos = pos;
  }

  skipSpace(): void {
    const d = this.data;
    while (this.pos < d.length) {
      const b = d[this.pos];
      if (WS.has(b)) { this.pos++; continue; }
      if (b === 0x25) { // % comment
        while (this.pos < d.length && d[this.pos] !== 0x0a && d[this.pos] !== 0x0d) this.pos++;
        continue;
      }
      break;
    }
  }

  eof(): boolean { this.skipSpace(); return this.pos >= this.data.length; }

  peekByte(): number { return this.data[this.pos] ?? -1; }

  readKeyword(): string {
    this.skipSpace();
    const d = this.data;
    const start = this.pos;
    while (this.pos < d.length && !WS.has(d[this.pos]) && !DELIM.has(d[this.pos])) this.pos++;
    let s = '';
    for (let i = start; i < this.pos; i++) s += String.fromCharCode(d[i]);
    return s;
  }

  readRegularToken(): string {
    return this.readKeyword();
  }

  parseValue(depth = 0): PdfValue {
    if (depth > 80) throw new Error('PDF nesting too deep');
    this.skipSpace();
    const d = this.data;
    if (this.pos >= d.length) throw new Error('unexpected end of PDF');
    const b = d[this.pos];
    if (b === 0x2f) return this.parseName();
    if (b === 0x28) return this.parseLiteralString();
    if (b === 0x3c) {
      if (d[this.pos + 1] === 0x3c) return this.parseDict(depth);
      return this.parseHexString();
    }
    if (b === 0x5b) return this.parseArray(depth);
    if (b === 0x5d || b === 0x3e || b === 0x29) throw new Error('unexpected delimiter');
    const tok = this.readKeyword();
    if (tok === 'true') return true;
    if (tok === 'false') return false;
    if (tok === 'null') return null;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
      const num = Number(tok);
      // indirect reference: int int R
      if (/^[+-]?\d+$/.test(tok)) {
        const after = this.pos;
        this.skipSpace();
        if (this.pos < d.length && d[this.pos] >= 0x30 && d[this.pos] <= 0x39) {
          const genTok = this.readKeyword();
          if (/^\d+$/.test(genTok)) {
            this.skipSpace();
            if (d[this.pos] === 0x52 && (this.pos + 1 >= d.length || WS.has(d[this.pos + 1]) || DELIM.has(d[this.pos + 1]))) {
              this.pos++;
              return new PdfRef(Number(tok), Number(genTok));
            }
          }
        }
        this.pos = after;
      }
      return num;
    }
    throw new Error(`unexpected PDF token "${tok.slice(0, 24)}" at ${this.pos}`);
  }

  parseName(): PdfName {
    const d = this.data;
    this.pos++; // /
    let s = '';
    while (this.pos < d.length && !WS.has(d[this.pos]) && !DELIM.has(d[this.pos])) {
      const b = d[this.pos];
      if (b === 0x23 && this.pos + 2 < d.length) {
        const h = String.fromCharCode(d[this.pos + 1], d[this.pos + 2]);
        if (/^[0-9a-fA-F]{2}$/.test(h)) {
          s += String.fromCharCode(parseInt(h, 16));
          this.pos += 3;
          continue;
        }
      }
      s += String.fromCharCode(b);
      this.pos++;
    }
    return new PdfName(s);
  }

  parseLiteralString(): PdfString {
    const d = this.data;
    this.pos++; // (
    const out: number[] = [];
    let level = 1;
    while (this.pos < d.length && level > 0) {
      const b = d[this.pos++];
      if (b === 0x5c) { // backslash
        if (this.pos >= d.length) break;
        const e = d[this.pos++];
        if (e === 0x6e) out.push(0x0a);
        else if (e === 0x72) out.push(0x0d);
        else if (e === 0x74) out.push(0x09);
        else if (e === 0x62) out.push(0x08);
        else if (e === 0x66) out.push(0x0c);
        else if (e === 0x28 || e === 0x29 || e === 0x5c) out.push(e);
        else if (e === 0x0d) { if (d[this.pos] === 0x0a) this.pos++; }
        else if (e === 0x0a) { /* line continuation */ }
        else if (e >= 0x30 && e <= 0x37) {
          let oct = e - 0x30;
          if (d[this.pos] >= 0x30 && d[this.pos] <= 0x37) oct = oct * 8 + (d[this.pos++] - 0x30);
          if (d[this.pos] >= 0x30 && d[this.pos] <= 0x37) oct = oct * 8 + (d[this.pos++] - 0x30);
          out.push(oct & 0xff);
        } else out.push(e);
      } else if (b === 0x28) { level++; out.push(b); }
      else if (b === 0x29) { level--; if (level > 0) out.push(b); }
      else if (b === 0x0d) { if (d[this.pos] === 0x0a) this.pos++; out.push(0x0a); }
      else out.push(b);
    }
    return new PdfString(new Uint8Array(out));
  }

  parseHexString(): PdfString {
    const d = this.data;
    this.pos++; // <
    let hex = '';
    while (this.pos < d.length && d[this.pos] !== 0x3e) {
      const b = d[this.pos++];
      if (WS.has(b)) continue;
      hex += String.fromCharCode(b);
    }
    if (d[this.pos] === 0x3e) this.pos++;
    hex = hex.replace(/[^0-9a-fA-F]/g, '');
    if (hex.length % 2) hex += '0';
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return new PdfString(out);
  }

  parseArray(depth = 0): PdfValue[] {
    this.pos++; // [
    const out: PdfValue[] = [];
    for (;;) {
      this.skipSpace();
      if (this.pos >= this.data.length) throw new Error('unterminated array');
      if (this.data[this.pos] === 0x5d) { this.pos++; return out; }
      out.push(this.parseValue(depth + 1));
    }
  }

  parseDict(depth = 0): PdfDict {
    this.pos += 2; // <<
    const out: PdfDict = new Map();
    for (;;) {
      this.skipSpace();
      if (this.pos >= this.data.length) throw new Error('unterminated dict');
      if (this.data[this.pos] === 0x3e && this.data[this.pos + 1] === 0x3e) { this.pos += 2; return out; }
      if (this.data[this.pos] !== 0x2f) throw new Error('dictionary key is not a name');
      const key = this.parseName().name;
      const value = this.parseValue(depth + 1);
      out.set(key, value);
    }
  }
}

export function findBytes(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function lastFindBytes(haystack: Uint8Array, needle: Uint8Array): number {
  for (let i = haystack.length - needle.length; i >= 0; i--) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

export function asciiBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

// Parse "num gen obj ... endobj" at a byte offset. Returns the value and the offset after it.
export function parseIndirectAt(data: Uint8Array, offset: number): { num: number; gen: number; value: PdfValue; end: number } {
  const lex = new PdfLexer(data, offset);
  lex.skipSpace();
  const numTok = lex.readKeyword();
  const genTok = lex.readKeyword();
  const objTok = lex.readKeyword();
  if (!/^\d+$/.test(numTok) || !/^\d+$/.test(genTok) || objTok !== 'obj') {
    throw new Error(`no indirect object at ${offset}`);
  }
  const num = Number(numTok);
  const gen = Number(genTok);
  let value = lex.parseValue();
  lex.skipSpace();
  if (value instanceof Map) {
    const save = lex.pos;
    const kw = lex.readKeyword();
    if (kw === 'stream') {
      let p = lex.pos;
      if (data[p] === 0x0d && data[p + 1] === 0x0a) p += 2;
      else if (data[p] === 0x0a || data[p] === 0x0d) p += 1;
      const start = p;
      let end = -1;
      const lenVal = value.get('Length');
      if (typeof lenVal === 'number' && lenVal >= 0 && start + lenVal <= data.length) {
        end = start + lenVal;
        // verify endstream is nearby (allow EOL before it)
        const probe = new PdfLexer(data, end);
        probe.skipSpace();
        if (probe.readKeyword() !== 'endstream') end = -1;
      }
      if (end < 0) {
        const endstream = findBytes(data, asciiBytes('endstream'), start);
        if (endstream < 0) throw new Error('stream without endstream');
        end = endstream;
        while (end > start && (data[end - 1] === 0x0a || data[end - 1] === 0x0d)) end--;
      }
      const raw = data.subarray(start, end);
      value = new PdfStream(value, raw, start, end);
      const probe = new PdfLexer(data, end);
      probe.skipSpace();
      const maybe = probe.readKeyword();
      if (maybe !== 'endstream') {
        // be lenient: search forward for endstream
        const es = findBytes(data, asciiBytes('endstream'), end);
        if (es >= 0) probe.pos = es + 9;
      }
      lex.pos = probe.pos;
    } else {
      lex.pos = save;
    }
  }
  lex.skipSpace();
  const save2 = lex.pos;
  const endKw = lex.readKeyword();
  if (endKw !== 'endobj') lex.pos = save2;
  return { num, gen, value, end: lex.pos };
}

export function dictGet(dict: PdfDict | undefined | null, key: string): PdfValue | undefined {
  if (!dict) return undefined;
  return dict.get(key);
}

export function dictName(dict: PdfDict | undefined | null, key: string): string | null {
  const v = dictGet(dict, key);
  return v instanceof PdfName ? v.name : null;
}

export function dictNumber(dict: PdfDict | undefined | null, key: string): number | null {
  const v = dictGet(dict, key);
  return typeof v === 'number' ? v : null;
}
