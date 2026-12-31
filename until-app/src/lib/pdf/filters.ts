// Stream filters: Flate (zlib), LZW, ASCIIHex, ASCII85, RunLength, plus PNG/TIFF predictors.
import { inflateSync, unzlibSync } from 'fflate';
import type { PdfDict, PdfValue } from './lexer.ts';

export function decodeStream(dict: PdfDict, raw: Uint8Array, resolve?: (v: PdfValue) => PdfValue): Uint8Array {
  const filterVal = resolve ? resolve(dict.get('Filter') as PdfValue) : dict.get('Filter');
  const parmsVal = resolve ? resolve(dict.get('DecodeParms') as PdfValue) : dict.get('DecodeParms');
  const filters: string[] = [];
  if (filterVal && typeof filterVal === 'object' && 'name' in (filterVal as object)) filters.push((filterVal as { name: string }).name);
  else if (Array.isArray(filterVal)) {
    for (const f of filterVal) {
      const r = resolve ? resolve(f) : f;
      if (r && typeof r === 'object' && 'name' in (r as object)) filters.push((r as { name: string }).name);
    }
  }
  const parmsArr: Array<PdfDict | null> = [];
  if (Array.isArray(parmsVal)) {
    for (const p of parmsVal) {
      const r = resolve ? resolve(p) : p;
      parmsArr.push(r instanceof Map ? (r as PdfDict) : null);
    }
  } else if (parmsVal instanceof Map) parmsArr.push(parmsVal as PdfDict);

  let data = raw;
  for (let i = 0; i < filters.length; i++) {
    const name = filters[i];
    const parms = parmsArr[i] ?? null;
    if (name === 'FlateDecode' || name === 'Fl') data = flateDecode(data);
    else if (name === 'LZWDecode' || name === 'LZW') data = lzwDecode(data, parms);
    else if (name === 'ASCIIHexDecode' || name === 'AHx') data = asciiHexDecode(data);
    else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85Decode(data);
    else if (name === 'RunLengthDecode' || name === 'RL') data = runLengthDecode(data);
    else throw new Error(`unsupported stream filter ${name}`);
    if ((name === 'FlateDecode' || name === 'Fl' || name === 'LZWDecode' || name === 'LZW') && parms) {
      data = applyPredictor(data, parms);
    }
  }
  return data;
}

function flateDecode(data: Uint8Array): Uint8Array {
  try {
    return unzlibSync(data);
  } catch {
    // some files carry raw deflate or zlib with junk in front; try both
    try { return inflateSync(data); } catch { /* fall through */ }
    for (let skip = 1; skip <= 2 && skip < data.length; skip++) {
      try { return unzlibSync(data.subarray(skip)); } catch { /* try next */ }
    }
    throw new Error('FlateDecode failed');
  }
}

function asciiHexDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0x3e) break;
    let v = -1;
    if (c >= 0x30 && c <= 0x39) v = c - 0x30;
    else if (c >= 0x41 && c <= 0x46) v = c - 0x41 + 10;
    else if (c >= 0x61 && c <= 0x66) v = c - 0x61 + 10;
    if (v < 0) continue;
    if (hi < 0) hi = v; else { out.push((hi << 4) | v); hi = -1; }
  }
  if (hi >= 0) out.push(hi << 4);
  return new Uint8Array(out);
}

function ascii85Decode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const group: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === 0x7e && data[i + 1] === 0x3e) break; // ~>
    if (c === 0x7a && group.length === 0) { out.push(0, 0, 0, 0); continue; } // z
    if (c < 0x21 || c > 0x75) continue;
    group.push(c - 0x21);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
      group.length = 0;
    }
  }
  if (group.length > 1) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    out.push(...bytes.slice(0, n - 1));
  }
  return new Uint8Array(out);
}

function runLengthDecode(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < data.length) {
    const len = data[i++];
    if (len === 128) break;
    if (len < 128) {
      for (let j = 0; j <= len && i < data.length; j++) out.push(data[i++]);
    } else {
      const count = 257 - len;
      const b = data[i++] ?? 0;
      for (let j = 0; j < count; j++) out.push(b);
    }
  }
  return new Uint8Array(out);
}

function lzwDecode(data: Uint8Array, parms: PdfDict | null): Uint8Array {
  const early = parms && typeof parms.get('EarlyChange') === 'number' ? (parms.get('EarlyChange') as number) : 1;
  const out: number[] = [];
  let dict: number[][] = [];
  const reset = () => {
    dict = [];
    for (let i = 0; i < 256; i++) dict.push([i]);
    dict.push([], []); // 256 clear, 257 EOD
  };
  reset();
  let codeLen = 9;
  let bitBuf = 0;
  let bitCount = 0;
  let prev: number[] | null = null;
  for (let i = 0; i < data.length; i++) {
    bitBuf = (bitBuf << 8) | data[i];
    bitCount += 8;
    while (bitCount >= codeLen) {
      const code = (bitBuf >>> (bitCount - codeLen)) & ((1 << codeLen) - 1);
      bitCount -= codeLen;
      bitBuf &= (1 << bitCount) - 1;
      if (code === 256) { reset(); codeLen = 9; prev = null; continue; }
      if (code === 257) return new Uint8Array(out);
      let entry: number[];
      if (code < dict.length) entry = dict[code];
      else if (code === dict.length && prev) entry = [...prev, prev[0]];
      else throw new Error('bad LZW code');
      out.push(...entry);
      if (prev) {
        dict.push([...prev, entry[0]]);
        const threshold = dict.length + early;
        if (threshold === 512) codeLen = 10;
        else if (threshold === 1024) codeLen = 11;
        else if (threshold === 2048) codeLen = 12;
      }
      prev = entry;
    }
  }
  return new Uint8Array(out);
}

function applyPredictor(data: Uint8Array, parms: PdfDict): Uint8Array {
  const predictor = typeof parms.get('Predictor') === 'number' ? (parms.get('Predictor') as number) : 1;
  if (predictor <= 1) return data;
  const colors = typeof parms.get('Colors') === 'number' ? (parms.get('Colors') as number) : 1;
  const bpc = typeof parms.get('BitsPerComponent') === 'number' ? (parms.get('BitsPerComponent') as number) : 8;
  const columns = typeof parms.get('Columns') === 'number' ? (parms.get('Columns') as number) : 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  if (predictor === 2) {
    // TIFF predictor, 8-bit only here
    if (bpc !== 8) return data;
    const out = new Uint8Array(data);
    for (let row = 0; row + rowLen <= out.length; row += rowLen) {
      for (let i = bpp; i < rowLen; i++) out[row + i] = (out[row + i] + out[row + i - bpp]) & 0xff;
    }
    return out;
  }
  // PNG predictors: each row starts with a filter byte
  const rows: Uint8Array[] = [];
  let prev = new Uint8Array(rowLen);
  let pos = 0;
  while (pos < data.length) {
    const type = data[pos++];
    const row = new Uint8Array(rowLen);
    const avail = Math.min(rowLen, data.length - pos);
    row.set(data.subarray(pos, pos + avail));
    pos += avail;
    for (let i = 0; i < rowLen; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      if (type === 1) row[i] = (row[i] + left) & 0xff;
      else if (type === 2) row[i] = (row[i] + up) & 0xff;
      else if (type === 3) row[i] = (row[i] + ((left + up) >> 1)) & 0xff;
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        const pred = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        row[i] = (row[i] + pred) & 0xff;
      }
      // type 0: raw
    }
    rows.push(row);
    prev = row;
  }
  const out = new Uint8Array(rows.length * rowLen);
  rows.forEach((r, i) => out.set(r, i * rowLen));
  return out;
}
