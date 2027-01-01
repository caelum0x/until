// UNTIL stand-in relay: serves the app, pays the "gas" on the stand-in chain,
// applies the limits of INTERFACE.md, keeps the public wall and the leaf index.
// It can never change what was signed: every call is verified by SealBook.
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import { createReadStream, readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { emptyState, ChainError, normalizeSealId } from '../src/lib/until/sealbook.ts';
import { practiceChain, realChain, realFromEnv } from './chains.mjs';
import { STANDIN_CHAIN } from '../src/lib/until/config.ts';
import { parseProof, verify } from '../src/lib/until/proof.ts';
import { keccak, leafOfBytes, verifyPath } from '../src/lib/until/hash.ts';
import { fromHex0x, toHex, isHex } from '../src/lib/until/bytes.ts';
import { isCallName } from '../src/lib/until/abi.ts';
import { isSalt, letterBytes } from '../src/lib/until/letter.ts';
import { isCountryCode } from '../src/lib/countries.ts';
import { mailbox } from './office.mjs';
import { moderationReason, MODERATION_MESSAGES } from './moderation.mjs';
import { workDesk } from './work.mjs';
import { plainName } from '../src/lib/until/names.ts';

const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA_DIR = process.env.UNTIL_DATA || path.join(ROOT, '.data');
const STATE_FILE = path.join(DATA_DIR, 'relay-state.json');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DAILY_GAS_CEILING = Number(process.env.UNTIL_DAILY_GAS_CEILING || 500_000_000);
const GAS_PER_CALL = { enroll: 260_000, seal: 310_000, sealForLife: 460_000, rotate: 330_000, appoint: 270_000, dismiss: 210_000, revoke: 230_000 };
const PER_IP_HOUR = Number(process.env.UNTIL_PER_IP_HOUR || 40);
const PER_IP_DAY = Number(process.env.UNTIL_PER_IP_DAY || 300);
const WALL_PER_IP_HOUR = Number(process.env.UNTIL_WALL_PER_HOUR || 10);
const MAX_BODY = 32 * 1024 * 1024;
const REPORT_HIDE_AT = 3;

function todayKey() { return new Date().toISOString().slice(0, 10); }
function hourKey() { return new Date().toISOString().slice(0, 13); }
function nowSec() { return Math.floor(Date.now() / 1000); }
function newId() { return randomBytes(8).toString('hex'); }

let mem = {
  book: emptyState(STANDIN_CHAIN),
  wall: [],
  index: {},
  reports: [],
  usage: { day: todayKey(), gas: 0, ips: {} },
};

async function loadState() {
  try {
    if (!existsSync(STATE_FILE)) return;
    const raw = JSON.parse(await readFile(STATE_FILE, 'utf8'));
    if (raw && raw.book && raw.book.v === 2) {
      mem = {
        book: raw.book,
        wall: Array.isArray(raw.wall) ? raw.wall : [],
        index: raw.index && typeof raw.index === 'object' ? raw.index : {},
        reports: Array.isArray(raw.reports) ? raw.reports : [],
        usage: raw.usage && raw.usage.day ? raw.usage : mem.usage,
        passed: raw.passed ?? {}, bySeal: raw.bySeal ?? {}, names: raw.names ?? {},
      };
    }
  } catch (e) {
    console.error('could not load state:', e.message);
  }
}

let saveChain = Promise.resolve();
function saveState() {
  const snapshot = JSON.stringify(mem);
  saveChain = saveChain.then(async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = STATE_FILE + '.tmp';
    await writeFile(tmp, snapshot);
    await rename(tmp, STATE_FILE);
  }).catch((e) => console.error('save failed:', e.message));
  return saveChain;
}

const real = realFromEnv();
let chain; // made after the state is loaded
let office, work;
function openChain() {
  chain = real ? realChain(mem, real) : practiceChain(mem, STANDIN_CHAIN, { ceiling: DAILY_GAS_CEILING, costs: GAS_PER_CALL });
  office = mailbox(chain);
  work = workDesk({ chain, dir: path.join(DATA_DIR, 'work'), held: (name) => moderationReason(name) === 'word', sendJson, fail });
}

// Behind our own proxy every visitor would share one address and one limit. The proxy writes the address it saw at
// the end of the list; whatever stands before it the visitor may have written himself. UNTIL_TRUST_PROXY: how many proxies are ours.
const PROXIES = Math.max(0, Math.trunc(Number(process.env.UNTIL_TRUST_PROXY) || 0));
function ipOf(req) {
  const seen = String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => a.trim()).filter(Boolean);
  return String((PROXIES && seen.at(-PROXIES)) || req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '').slice(0, 64);
}

function usageFor(ip) {
  const day = todayKey();
  const hour = hourKey();
  if (mem.usage.day !== day) { mem.usage.day = day; mem.usage.gas = 0; }
  let rec = mem.usage.ips[ip];
  if (!rec) rec = mem.usage.ips[ip] = { day, hour, hourCount: 0, dayCount: 0, wallHour: hour, wallCount: 0 };
  if (rec.day !== day) { rec.day = day; rec.dayCount = 0; }
  if (rec.hour !== hour) { rec.hour = hour; rec.hourCount = 0; }
  if (rec.wallHour !== hour) { rec.wallHour = hour; rec.wallCount = 0; }
  return rec;
}

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj));
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  if ((res.req?.headers['accept-encoding'] || '').includes('gzip') && body.length > 512) {
    const z = gzipSync(body);
    headers['content-encoding'] = 'gzip';
    res.writeHead(status, headers);
    res.end(z);
  } else {
    res.writeHead(status, headers);
    res.end(body);
  }
}

function fail(res, status, error, message, hint = '') {
  sendJson(res, status, { error, message, hint });
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413, code: 'too-large' });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object') throw new Error('not an object');
    return v;
  } catch {
    throw Object.assign(new Error('body is not JSON'), { status: 400, code: 'bad-args' });
  }
}

function wallVisible(item) {
  const reports = mem.reports.filter((r) => r.wallId === item.id);
  const distinct = new Set(reports.map((r) => r.ip));
  return distinct.size < REPORT_HIDE_AT;
}

function wallSummary(item) {
  return {
    id: item.id,
    createdAt: item.createdAt,
    to: item.to,
    country: item.country,
    firstLine: item.firstLine,
    sealId: item.sealId,
    signerClassYear: item.signerClassYear ?? null,
  };
}

const OURS = JSON.parse(readFileSync(new URL('./ours.json', import.meta.url), 'utf8'));
const OWN = new Set(OURS.signers.map((x) => x.toLowerCase()));
const TEST_NAME = 'Judges page test'; // src/components/judges/attacks.ts seals under this name when a visitor presses an attack
/** Ours: made by us. Test: made by a visitor who pressed an attack on the page for judges. Neither is use. */
const whose = (s) => ({ ours: real?.contract.toLowerCase() === OURS.contract && (Number(s.id) <= OURS.upTo || OWN.has(String(s.signerId).toLowerCase())), test: s.name === TEST_NAME });
const counted = { upTo: 0, own: 0 };
let counting = Promise.resolve(0);
/** How many of all seals are ours or tests. A seal never changes its signer, so each one is looked at once. */
function ownSeals(total) { return (counting = counting.then(() => countOwn(total), () => countOwn(total))); } // one after another, or a seal is counted twice
async function countOwn(total) {
  while (counted.upTo < total) {
    const { items } = await chain.list(Math.min(total, counted.upTo + 48) + 1, Math.min(48, total - counted.upTo));
    if (!items.length) break;
    counted.own += items.filter((s) => { const w = whose(s); return w.ours || w.test; }).length;
    counted.upTo = Math.max(...items.map((s) => Number(s.id)));
  }
  return counted.own;
}

/** A name the filter holds back is left out, wherever it would be shown. */
const shownName = (said) => { const name = plainName(said); return name && !moderationReason(name) ? name : ''; };

async function handleApi(req, res, url) {
  const p = url.pathname;
  const ip = ipOf(req);

  if (req.method === 'GET' && p === '/v1/health') {
    const { chainId, contract, standin } = chain.config;
    // Addresses come from this server's own settings: the relay as its origin only, never a path or a password.
    const origin = real ? new URL(real.relay) : null, sender = /^0x[0-9a-fA-F]{40}$/.test(process.env.UNTIL_WALLET ?? '') ? process.env.UNTIL_WALLET : null;
    const deployed = { ...(origin?.hostname.includes('.') ? { relay: origin.origin } : {}), ...(sender ? { sender } : {}) }; // a name inside this server helps nobody
    const source = /^https:\/\//.test(process.env.UNTIL_SOURCE_URL ?? '') ? { source: process.env.UNTIL_SOURCE_URL } : {};
    return sendJson(res, 200, { ...(await chain.health()), standin, chainId, contract, ...deployed, ...source, wall: mem.wall.filter(wallVisible).length });
  }

  // The wall of seals: public parts only, newest first.
  if (req.method === 'GET' && p === '/v1/seals') {
    const before = Math.max(0, Math.trunc(Number(url.searchParams.get('before')) || 0));
    const limit = Math.min(48, Math.max(1, Math.trunc(Number(url.searchParams.get('limit')) || 24)));
    const { items, total } = await chain.list(before, limit);
    return sendJson(res, 200, { items: items.map((s) => ({ ...s, name: shownName(s.name), ...whose(s), tx: mem.bySeal?.[s.id] ?? null })), total, ours: await ownSeals(total) });
  }

  if (req.method === 'POST' && p === '/v1/send') {
    const { call, args } = await readJson(req);
    if (!isCallName(call) || !args || typeof args !== 'object') return fail(res, 400, 'bad-args', 'send expects { call, args }');
    const u = usageFor(ip);
    if (u.hourCount >= PER_IP_HOUR) return fail(res, 429, 'limit', 'too many calls from this address in an hour', 'try again later');
    if (u.dayCount >= PER_IP_DAY) return fail(res, 429, 'limit', 'too many calls from this address today', 'try again tomorrow');
    const sent = await chain.send(call, args, ip);
    u.hourCount++; u.dayCount++;
    await saveState();
    return sendJson(res, 200, sent);
  }

  if (req.method === 'GET' && p.startsWith('/v1/tx/')) {
    const hash = decodeURIComponent(p.slice('/v1/tx/'.length));
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return fail(res, 400, 'bad-args', 'a transaction is 0x and 64 characters');
    const rec = await chain.tx(hash);
    if (rec?.sealId) await saveState();
    return rec ? sendJson(res, 200, rec) : sendJson(res, 404, { state: 'unknown', error: 'not-found', message: 'no such transaction' });
  }

  if (req.method === 'GET' && p.startsWith('/v1/signer/')) {
    const id = decodeURIComponent(p.slice('/v1/signer/'.length));
    if (!/^0x[0-9a-fA-F]{64}$/.test(id)) return fail(res, 400, 'bad-args', 'a signer is 0x and 64 characters');
    return sendJson(res, 200, await chain.signer(id)); // null: not enrolled yet, which is an answer and not a fault
  }

  if (p.startsWith('/v1/office/')) {
    const [status, answer] = await office(req.method, decodeURIComponent(p.slice('/v1/office/'.length)), ip, () => readJson(req));
    return sendJson(res, status, answer);
  }

  if (req.method === 'POST' && p === '/v1/check') {
    const body = await readJson(req);
    if (body.sealId === undefined || !Array.isArray(body.path ?? []) || (body.path ?? []).length > 20) return fail(res, 400, 'bad-args', 'check expects { sealId, leaf, path }');
    return sendJson(res, 200, { state: await chain.check(body.sealId, body.leaf, body.path ?? []) });
  }

  if (req.method === 'GET' && p.startsWith('/v1/seal/')) {
    const id = decodeURIComponent(p.slice('/v1/seal/'.length));
    const seal = await chain.seal(id);
    if (!seal) return fail(res, 404, 'not-found', 'no such seal');
    const signer = await chain.signer(seal.signerId);
    const leaf = url.searchParams.get('leaf')?.toLowerCase();
    const known = leaf && isHex(leaf) ? mem.index[seal.id]?.[leaf] ?? (seal.count === 1 && leaf === seal.root.toLowerCase() ? [] : null) : null;
    const byHash = seal.sealedBy ? toHex(keccak(fromHex0x(seal.sealedBy))) : null;
    return sendJson(res, 200, {
      seal: { ...seal, ...whose({ ...seal, name: signer?.name }), tx: mem.bySeal?.[seal.id] ?? null },
      signer: signer && { signerId: signer.signerId, name: shownName(signer.name), classYear: signer.classYear, tokenId: signer.tokenId, dailyPk: signer.dailyPk ?? seal.sealedBy, paperPk: signer.paperPk },
      config: chain.config,
      path: known,
      clerk: byHash !== null && byHash !== signer?.dailyPkHash && !!(await chain.clerk(seal.signerId, byHash)),
    });
  }

  if (req.method === 'POST' && p === '/v1/index') {
    let body;
    try { body = await readJson(req); } catch (e) { return fail(res, e.status || 400, e.code || 'bad-args', e.message); }
    const { sealId, entries } = body;
    let id;
    try { id = normalizeSealId(sealId); } catch { return fail(res, 400, 'bad-args', 'sealId is not an integer'); }
    const seal = await chain.seal(id);
    if (!seal) return fail(res, 404, 'not-found', 'no such seal');
    if (!Array.isArray(entries)) return fail(res, 400, 'bad-args', 'index expects { sealId, entries: [{ leaf, path }] }');
    const root = fromHex0x(seal.root, 32);
    const map = mem.index[id] ?? (mem.index[id] = {});
    const existing = Object.keys(map).length;
    if (existing + entries.length > 1_000_000) return fail(res, 400, 'limit', 'index holds at most 1,000,000 leaves per seal');
    let stored = 0;
    for (const e of entries) {
      try {
        const leaf = fromHex0x(String(e.leaf), 32);
        if (!Array.isArray(e.path) || e.path.length > 20) throw new Error('path');
        const pathArr = e.path.map((x) => fromHex0x(String(x), 32));
        if (!verifyPath(leaf, pathArr, root)) throw new Error('leaf is not in this seal');
        map[toHex(leaf).toLowerCase()] = pathArr.map((x) => toHex(x).toLowerCase());
        stored++;
      } catch (err) {
        return fail(res, 400, 'bad-args', `index entry ${stored}: ${err instanceof Error ? err.message : 'bad'}`);
      }
    }
    await saveState();
    return sendJson(res, 200, { stored, total: Object.keys(map).length });
  }

  if (req.method === 'GET' && p === '/v1/wall') {
    const sort = url.searchParams.get('sort') || 'newest';
    const country = url.searchParams.get('country');
    let items = mem.wall.filter(wallVisible);
    if (country && isCountryCode(country)) items = items.filter((w) => w.country === country.toUpperCase());
    if (sort === 'country') {
      items = items.slice().sort((a, b) => (a.country ?? 'zz').localeCompare(b.country ?? 'zz') || b.createdAt - a.createdAt);
    } else {
      items = items.slice().sort((a, b) => b.createdAt - a.createdAt);
    }
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 60)));
    return sendJson(res, 200, { items: items.slice(0, limit).map(wallSummary), total: items.length });
  }

  if (req.method === 'GET' && p.startsWith('/v1/wall/')) {
    const id = decodeURIComponent(p.slice('/v1/wall/'.length));
    const item = mem.wall.find((w) => w.id === id);
    if (!item || !wallVisible(item)) return fail(res, 404, 'not-found', 'no such letter');
    return sendJson(res, 200, item);
  }

  if (req.method === 'POST' && p === '/v1/wall') {
    let body;
    try { body = await readJson(req); } catch (e) { return fail(res, e.status || 400, e.code || 'bad-args', e.message); }
    const u = usageFor(ip);
    if (u.wallCount >= WALL_PER_IP_HOUR) return fail(res, 429, 'limit', 'too many wall posts from this address in an hour');
    const { proof: rawProof, text, salt, to, country, firstLine } = body;
    if (typeof text !== 'string') return fail(res, 400, 'bad-args', 'text is required');
    if (!['myself', 'child', 'everyone'].includes(to)) return fail(res, 400, 'bad-args', 'to must be myself, child or everyone');
    let proof;
    try { proof = parseProof(rawProof); } catch (e) { return fail(res, 400, 'bad-args', e instanceof Error ? e.message : 'bad proof'); }
    if (salt !== undefined && !isSalt(salt)) return fail(res, 400, 'bad-args', 'salt is 32 hexadecimal characters');
    const bytes = letterBytes({ text, salt });
    const v = verify(proof, bytes);
    if (!v.ok) return fail(res, 400, 'bad-args', `the proof does not check: ${v.reasons.join(', ')}`);
    const leafHex = toHex(leafOfBytes(bytes));
    const seal = await chain.seal(proof.seal.id);
    if (!seal) return fail(res, 400, 'not-found', 'the seal is not on this chain');
    if (seal.signerId.toLowerCase() !== proof.signer.id.toLowerCase() || seal.root.toLowerCase() !== proof.seal.root.toLowerCase()) {
      return fail(res, 400, 'bad-args', 'the proof does not match the chain record');
    }
    if (await chain.check(seal.id, leafHex, proof.path) !== 1) return fail(res, 400, 'not-found', 'this seal is revoked or expired');
    const mod = moderationReason(text, firstLine ?? '');
    if (mod) return fail(res, 400, 'filter', MODERATION_MESSAGES[mod] ?? 'held by the filter');
    if (mem.wall.some((w) => w.sealId === seal.id)) return fail(res, 409, 'replay', 'this letter is already on the wall');
    const signer = await chain.signer(proof.signer.id);
    const item = {
      id: newId(),
      createdAt: proof.chain.time || nowSec(),
      to,
      country: country && isCountryCode(country) ? String(country).toUpperCase() : null,
      firstLine: String(firstLine ?? text.split('\n').find((l) => l.trim()) ?? '').slice(0, 200),
      text: text.replace(/\r\n/g, '\n'),
      ...(salt ? { salt } : {}),
      proof,
      sealId: seal.id,
      signerClassYear: signer?.classYear ?? null,
    };
    mem.wall.push(item);
    u.wallCount++;
    await saveState();
    return sendJson(res, 201, { id: item.id });
  }

  if (req.method === 'POST' && p === '/v1/report') {
    let body;
    try { body = await readJson(req); } catch (e) { return fail(res, e.status || 400, e.code || 'bad-args', e.message); }
    const item = mem.wall.find((w) => w.id === body.id);
    if (!item) return fail(res, 404, 'not-found', 'no such letter');
    const reason = String(body.reason ?? 'other').slice(0, 120);
    mem.reports.push({ wallId: item.id, reason, at: nowSec(), ip });
    await saveState();
    return sendJson(res, 200, { ok: true });
  }

  return fail(res, 404, 'not-found', 'no such endpoint');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

/** A film is sent in pieces: a phone asks for the end of it first and plays nothing without an answer to that. */
async function film(req, res, filePath) {
  const size = (await stat(filePath).catch(() => null))?.size;
  if (!size) return notFound(res);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? ''), asked = m && (m[1] || m[2]);
  const from = !asked ? 0 : m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), to = asked && m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from > to || from >= size) { res.writeHead(416, { 'content-range': `bytes */${size}` }); return res.end(); }
  res.writeHead(asked ? 206 : 200, { 'content-type': 'video/mp4', 'content-length': to - from + 1, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=300', ...(asked ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  if (req.method === 'HEAD') return res.end();
  createReadStream(filePath, { start: from, end: to }).on('error', () => res.destroy()).pipe(res);
}

const SITE = process.env.UNTIL_SITE || 'https://until.ereboslab.com';
const html = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** /s/<id>: what a messenger shows of a seal, and the way on for a person. Nothing of a letter is here: the server never saw it. */
async function sendShort(res, id) {
  const on = `/#/wall/${id}`;
  let title = 'A seal on X Layer', line = 'Anyone can check it, in any browser, also without us.';
  try {
    const s = await chain.seal(id);
    if (!s) return res.writeHead(302, { location: on, 'cache-control': 'no-store' }).end();
    const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(s.sealedAt * 1000));
    title = s.kind === 0 ? 'Somebody wrote a letter to 2050.' : s.kind === 1 ? 'A document, sealed to last.' : `${s.count} documents, sealed to last.`;
    const sealed = s.kind === 1 ? await work.of(id) : null;
    if (sealed) title = `${sealed.work.repo.slice('github.com/'.length)}: this commit was there.`;
    line = `Sealed on ${day}. ${s.kind === 0 ? 'Write yours, it takes a minute.' : line}`;
  } catch (e) { console.warn('short address', e?.message); } // the chain is slow: the person still gets on
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${html(title)}</title><meta name="description" content="${html(line)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="until"><meta property="og:title" content="${html(title)}"><meta property="og:description" content="${html(line)}"><meta property="og:url" content="${SITE}/s/${id}"><meta property="og:image" content="${SITE}/card.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${on}"></head><body><p><a href="${on}">${html(title)}</a></p></body></html>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
  res.end(body);
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'bad-args', 'method not allowed');
  let p = decodeURIComponent(url.pathname);
  const seal = /^\/s\/(\d{1,78})(?:\/|$)/.exec(p); // the short address on a printed paper: the check of that seal, in the reader's own browser
  if (seal) return sendShort(res, seal[1]);
  if (p === '/' || p === '') p = '/index.html';
  if (p === '/docs') p = '/docs/index.html';
  const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(DIST, safe);
  if (!filePath.startsWith(DIST)) return fail(res, 403, 'bad-args', 'forbidden');
  if (path.extname(filePath) === '.mp4') return film(req, res, filePath);
  let data;
  try {
    data = await readFile(filePath);
  } catch {
    if (!path.extname(safe)) {
      try { data = await readFile(path.join(DIST, 'index.html')); } catch { return notFound(res); }
    } else return notFound(res);
  }
  const ext = path.extname(filePath) || '.html';
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  };
  if (ext === '.html') {
    headers['content-security-policy'] = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://rpc.xlayer.tech https://api.github.com https://raw.githubusercontent.com; frame-ancestors 'none'; base-uri 'self'";
  }
  if ((req.headers['accept-encoding'] || '').includes('gzip') && data.length > 1024) {
    headers['content-encoding'] = 'gzip';
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : gzipSync(data));
  } else {
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
  }
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
}

/** The path as asked. The host is not ours to believe, and a path like "//" is no address: it must never throw out of here. */
function addressOf(req) {
  try {
    const url = new URL('http://until.local' + (req.url?.startsWith('/') ? req.url : '/'));
    decodeURIComponent(url.pathname);
    return url;
  } catch {
    throw Object.assign(new Error('this address cannot be read'), { status: 400, code: 'bad-args' });
  }
}

const server = http.createServer(async (req, res) => {
  res.req = req;
  let url;
  try {
    url = addressOf(req);
    if (await work.handle(req, res, url, ipOf(req))) return;
    if (url.pathname.startsWith('/v1/')) return await handleApi(req, res, url);
    return await serveStatic(req, res, url);
  } catch (e) {
    if (e instanceof ChainError) return fail(res, e.code === 'limit' ? 429 : e.code === 'nonce' ? 409 : e.code === 'not-found' ? 404 : 400, e.code, e.message, e.hint);
    if (e?.status) return fail(res, e.status, e.code || 'bad-args', e.message);
    console.error('request failed:', url?.pathname, e?.stack || e);
    if (!res.headersSent) fail(res, 500, 'bad-args', 'something broke on our side', 'try again in a minute');
    else res.end();
  }
});

await loadState();
openChain();
if (chain.tidy) setInterval(() => chain.tidy(), 3_600_000).unref();
server.listen(PORT, HOST, () => {
  console.log(`until on http://localhost:${PORT}, ${real ? `SealBook ${real.contract} on chain ${real.chainId}` : 'practice chain'}, ${mem.wall.length} letters on the wall`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
