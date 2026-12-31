// PDF document structure: startxref, xref tables and streams, incremental updates,
// object streams, page tree. Works on bytes with random access.
import {
  PdfLexer, PdfName, PdfRef, PdfString, PdfStream, parseIndirectAt, asciiBytes, lastFindBytes,
  type PdfDict, type PdfValue,
} from './lexer.ts';
import { decodeStream } from './filters.ts';

export interface XrefEntry {
  type: 0 | 1 | 2;
  offset?: number;
  gen: number;
  streamObj?: number;
  index?: number;
}

export interface XrefSection {
  offset: number;
  entries: Map<number, XrefEntry>;
  trailer: PdfDict;
  isStream: boolean;
}

export class PdfDocument {
  data: Uint8Array;
  sections: XrefSection[] = [];
  entries = new Map<number, XrefEntry>();
  trailer: PdfDict = new Map();
  encrypted = false;
  private cache = new Map<number, PdfValue | null>();
  private objStmCache = new Map<number, Map<number, PdfValue>>();
  private sectionCache = new Map<number, Map<number, PdfValue | null>>();

  constructor(data: Uint8Array) {
    this.data = data;
    this.load();
  }

  private load(): void {
    const startxref = lastFindBytes(this.data, asciiBytes('startxref'));
    if (startxref < 0) throw new Error('not a PDF: no startxref');
    const lex = new PdfLexer(this.data, startxref + 9);
    lex.skipSpace();
    const offTok = lex.readKeyword();
    if (!/^\d+$/.test(offTok)) throw new Error('startxref has no offset');
    let offset = Number(offTok);
    const seen = new Set<number>();
    let guard = 0;
    while (offset >= 0 && offset < this.data.length && !seen.has(offset) && guard++ < 200) {
      seen.add(offset);
      const section = this.parseSectionAt(offset);
      if (!section) break;
      this.sections.push(section);
      for (const [num, entry] of section.entries) {
        if (!this.entries.has(num)) this.entries.set(num, entry);
      }
      // hybrid xref: classic table points at an xref stream with compressed objects
      const xrefStm = section.trailer.get('XRefStm');
      if (typeof xrefStm === 'number' && !seen.has(xrefStm)) {
        try {
          const st = this.parseXrefStreamAt(xrefStm);
          if (st) for (const [num, e] of st.entries) if (!section.entries.has(num) && !this.entries.has(num)) section.entries.set(num, e);
        } catch { /* ignore bad hybrid stream */ }
      }
      const prev = section.trailer.get('Prev');
      if (typeof prev !== 'number') break;
      offset = prev;
    }
    if (this.sections.length === 0) throw new Error('no usable xref section');
    this.trailer = this.sections[0].trailer;
    this.encrypted = this.trailer.has('Encrypt');
    if (!this.trailer.has('Root') && this.trailer.has('XRefStm')) this.trailer = this.sections[0].trailer;
  }

  private parseSectionAt(offset: number): XrefSection | null {
    let p = offset;
    while (p < this.data.length && (this.data[p] === 0x0a || this.data[p] === 0x0d || this.data[p] === 0x20)) p++;
    if (this.data[p] === 0x78 && this.data[p + 1] === 0x72 && this.data[p + 2] === 0x65 && this.data[p + 3] === 0x66) {
      return this.parseClassicXref(p);
    }
    return this.parseXrefStreamAt(offset);
  }

  private parseClassicXref(offset: number): XrefSection | null {
    const lex = new PdfLexer(this.data, offset);
    const kw = lex.readKeyword();
    if (kw !== 'xref') return this.parseXrefStreamAt(offset);
    const entries = new Map<number, XrefEntry>();
    for (;;) {
      lex.skipSpace();
      if (this.data.slice(lex.pos, lex.pos + 7).every((b, i) => b === asciiBytes('trailer')[i])) {
        lex.pos += 7;
        break;
      }
      const startTok = lex.readKeyword();
      const countTok = lex.readKeyword();
      if (!/^\d+$/.test(startTok) || !/^\d+$/.test(countTok)) return null;
      const start = Number(startTok);
      const count = Number(countTok);
      for (let i = 0; i < count; i++) {
        lex.skipSpace();
        const offTok = lex.readKeyword();
        const genTok = lex.readKeyword();
        const flag = lex.readKeyword();
        if (!/^\d+$/.test(offTok) || !/^\d+$/.test(genTok)) return null;
        if (flag === 'n') entries.set(start + i, { type: 1, offset: Number(offTok), gen: Number(genTok) });
        else if (flag === 'f') entries.set(start + i, { type: 0, gen: Number(genTok) });
      }
    }
    lex.skipSpace();
    let trailer: PdfDict;
    try {
      const v = lex.parseValue();
      trailer = v instanceof Map ? (v as PdfDict) : new Map();
    } catch {
      trailer = new Map();
    }
    return { offset, entries, trailer, isStream: false };
  }

  private parseXrefStreamAt(offset: number): XrefSection | null {
    let parsed;
    try { parsed = parseIndirectAt(this.data, offset); } catch { return null; }
    const stream = parsed.value;
    if (!(stream instanceof PdfStream)) return null;
    const dict = stream.dict;
    const type = dict.get('Type');
    if (!(type instanceof PdfName) || type.name !== 'XRef') return null;
    let data: Uint8Array;
    try { data = decodeStream(dict, stream.raw); } catch { return null; }
    const wVal = dict.get('W');
    if (!Array.isArray(wVal) || wVal.length < 3) return null;
    const w = wVal.map((x) => (typeof x === 'number' ? x : 0));
    const rowLen = w[0] + w[1] + w[2];
    if (rowLen <= 0) return null;
    const size = typeof dict.get('Size') === 'number' ? (dict.get('Size') as number) : 0;
    let index: number[];
    const idxVal = dict.get('Index');
    if (Array.isArray(idxVal)) index = idxVal.map((x) => (typeof x === 'number' ? x : 0));
    else index = [0, size];
    const entries = new Map<number, XrefEntry>();
    let pos = 0;
    const readField = (width: number, def: number): number => {
      if (width === 0) return def;
      let v = 0;
      for (let i = 0; i < width; i++) v = v * 256 + (data[pos++] ?? 0);
      return v;
    };
    for (let k = 0; k + 1 < index.length; k += 2) {
      const first = index[k];
      const count = index[k + 1];
      for (let i = 0; i < count; i++) {
        if (pos + rowLen > data.length) break;
        const t = readField(w[0], 1);
        const f2 = readField(w[1], 0);
        const f3 = readField(w[2], 0);
        const num = first + i;
        if (t === 1) entries.set(num, { type: 1, offset: f2, gen: f3 });
        else if (t === 2) entries.set(num, { type: 2, gen: 0, streamObj: f2, index: f3 });
        else entries.set(num, { type: 0, gen: f3 });
      }
    }
    return { offset, entries, trailer: dict, isStream: true };
  }

  private loadObjStm(streamObj: number): Map<number, PdfValue> {
    const cached = this.objStmCache.get(streamObj);
    if (cached) return cached;
    const out = new Map<number, PdfValue>();
    this.objStmCache.set(streamObj, out);
    const streamVal = this.getObject(streamObj);
    if (!(streamVal instanceof PdfStream)) return out;
    let data: Uint8Array;
    try { data = decodeStream(streamVal.dict, streamVal.raw, (v) => this.resolve(v)); } catch { return out; }
    const n = typeof streamVal.dict.get('N') === 'number' ? (streamVal.dict.get('N') as number) : 0;
    const first = typeof streamVal.dict.get('First') === 'number' ? (streamVal.dict.get('First') as number) : 0;
    const lex = new PdfLexer(data, 0);
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const numTok = lex.readKeyword();
      const offTok = lex.readKeyword();
      if (!/^\d+$/.test(numTok) || !/^\d+$/.test(offTok)) break;
      pairs.push([Number(numTok), Number(offTok)]);
    }
    for (const [num, off] of pairs) {
      try {
        const l2 = new PdfLexer(data, first + off);
        out.set(num, l2.parseValue());
      } catch { /* skip broken object */ }
    }
    return out;
  }

  getObject(num: number): PdfValue | null {
    if (this.cache.has(num)) return this.cache.get(num) ?? null;
    const entry = this.entries.get(num);
    let value: PdfValue | null = null;
    if (entry) {
      if (entry.type === 1 && entry.offset !== undefined && entry.offset >= 0 && entry.offset < this.data.length) {
        try {
          const parsed = parseIndirectAt(this.data, entry.offset);
          value = parsed.value;
        } catch {
          value = null;
        }
      } else if (entry.type === 2 && entry.streamObj !== undefined) {
        const map = this.loadObjStm(entry.streamObj);
        value = map.get(num) ?? null;
      }
    }
    this.cache.set(num, value);
    return value;
  }

  resolve(v: PdfValue | undefined, depth = 0): PdfValue {
    let cur = v;
    let d = 0;
    while (cur instanceof PdfRef && d++ < 30) {
      cur = this.getObject(cur.num) ?? null;
    }
    return cur === undefined ? null : cur;
  }

  dict(v: PdfValue | undefined): PdfDict | null {
    const r = this.resolve(v);
    if (r instanceof PdfStream) return r.dict;
    return r instanceof Map ? (r as PdfDict) : null;
  }

  streamBytes(v: PdfValue | undefined): Uint8Array | null {
    const r = this.resolve(v);
    if (!(r instanceof PdfStream)) return null;
    try { return decodeStream(r.dict, r.raw, (x) => this.resolve(x)); } catch { return null; }
  }

  catalog(): PdfDict | null {
    return this.dict(this.trailer.get('Root'));
  }

  info(): PdfDict | null {
    return this.dict(this.trailer.get('Info'));
  }

  pages(): PdfDict[] {
    const root = this.catalog();
    if (!root) return [];
    const pagesRoot = root.get('Pages');
    const out: PdfDict[] = [];
    const seen = new Set<number>();
    const walk = (node: PdfValue | undefined, depth: number) => {
      if (depth > 64 || out.length > 100000) return;
      if (node instanceof PdfRef) {
        if (seen.has(node.num)) return;
        seen.add(node.num);
      }
      const d = this.dict(node);
      if (!d) return;
      const typeVal = d.get('Type');
      const typeName = typeVal instanceof PdfName ? typeVal.name : '';
      const kids = d.get('Kids');
      if (typeName === 'Pages' || (Array.isArray(this.resolve(kids)) && typeName !== 'Page')) {
        const arr = this.resolve(kids);
        if (Array.isArray(arr)) {
          for (const k of arr) walk(k, depth + 1);
          return;
        }
      }
      out.push(d);
    };
    walk(pagesRoot, 0);
    return out;
  }

  pageCount(): number {
    try { return this.pages().length; } catch { return 0; }
  }

  // Every indirect object in a given xref section (for finding signatures across revisions).
  objectInSection(section: XrefSection, num: number): PdfValue | null {
    let cache = this.sectionCache.get(section.offset);
    if (!cache) { cache = new Map(); this.sectionCache.set(section.offset, cache); }
    if (cache.has(num)) return cache.get(num) ?? null;
    const entry = section.entries.get(num);
    let value: PdfValue | null = null;
    if (entry) {
      if (entry.type === 1 && entry.offset !== undefined) {
        try { value = parseIndirectAt(this.data, entry.offset).value; } catch { value = null; }
      } else if (entry.type === 2 && entry.streamObj !== undefined) {
        const map = this.loadObjStm(entry.streamObj);
        value = map.get(num) ?? null;
      }
    }
    cache.set(num, value);
    return value;
  }
}
