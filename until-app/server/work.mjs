// Sealed work: keeps the record and the proof of a commit somebody sealed, so that its page and its badge can show them.
// Nothing is believed: the proof has to fit the record, and the chain has to know the seal.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseRecord } from '../src/lib/work/record.ts';
import { parseProof, verify } from '../src/lib/until/proof.ts';
import { leafOfBytes } from '../src/lib/until/hash.ts';
import { toHex, utf8 } from '../src/lib/until/bytes.ts';
import { badge } from './badge.mjs';

const MOST = 64 * 1024, PER_HOUR = Number(process.env.UNTIL_WORK_PER_HOUR || 30);

async function shortJson(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MOST) throw Object.assign(new Error('a record and its proof fit into 64 KB'), { status: 413, code: 'too-large' });
    parts.push(part);
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (v && typeof v === 'object') return v;
  } catch { /* said below */ }
  throw Object.assign(new Error('body is not JSON'), { status: 400, code: 'bad-args' });
}

export function workDesk({ chain, dir, held, sendJson, fail }) {
  const seen = new Map(); // address -> [hour, count]
  const file = (id) => path.join(dir, `${id}.json`);

  /** What was kept for a seal, or null. */
  async function of(id) {
    if (!/^\d{1,78}$/.test(id)) return null;
    try {
      const { record, proof } = JSON.parse(await readFile(file(id), 'utf8'));
      return { record, proof, work: parseRecord(record) };
    } catch (e) {
      if (e?.code !== 'ENOENT') console.error('work', id, e?.message);
      return null;
    }
  }

  function tooMany(ip) {
    const hour = Math.floor(Date.now() / 3_600_000), [at, n] = seen.get(ip) ?? [hour, 0];
    if (seen.size > 5000) seen.clear();
    seen.set(ip, [hour, at === hour ? n + 1 : 1]);
    return at === hour && n >= PER_HOUR;
  }

  async function keep(req, res, ip) {
    if (tooMany(ip)) return fail(res, 429, 'limit', 'too many from this address in an hour', 'try again later');
    const body = await shortJson(req);
    let work, proof;
    try { work = parseRecord(body.record); proof = parseProof(body.proof); } catch (e) { return fail(res, 400, 'bad-args', e instanceof Error ? e.message : 'bad record'); }
    const bytes = utf8(body.record), v = verify(proof, bytes);
    if (!v.ok) return fail(res, 400, 'bad-args', `the proof does not check: ${v.reasons.join(', ')}`);
    const seal = await chain.seal(proof.seal.id);
    if (!seal) return fail(res, 400, 'not-found', 'the seal is not on this chain');
    if (seal.signerId.toLowerCase() !== proof.signer.id.toLowerCase() || seal.root.toLowerCase() !== proof.seal.root.toLowerCase() || seal.count !== 1) return fail(res, 400, 'bad-args', 'the proof does not match the chain record');
    if (await chain.check(seal.id, toHex(leafOfBytes(bytes)), proof.path) !== 1) return fail(res, 400, 'not-found', 'this seal is revoked or expired');
    if (held(work.repo.slice('github.com/'.length).replace(/[/._-]+/g, ' '))) return fail(res, 400, 'filter', 'this name is not shown here');
    await mkdir(dir, { recursive: true });
    const draft = `${file(seal.id)}.${process.pid}.tmp`;
    await writeFile(draft, JSON.stringify({ record: body.record, proof }));
    await rename(draft, file(seal.id)); // the same seal can only ever carry the same record, so writing twice changes nothing
    return sendJson(res, 201, { id: seal.id });
  }

  /** True when this address was ours and is answered. */
  async function handle(req, res, url, ip) {
    const p = url.pathname;
    if (p === '/v1/work' && req.method === 'POST') { await keep(req, res, ip); return true; }
    if (p.startsWith('/v1/work/') && req.method === 'GET') {
      const kept = await of(p.slice('/v1/work/'.length));
      if (kept) sendJson(res, 200, { record: kept.record, proof: kept.proof });
      else sendJson(res, 200, null); // most seals are no work: an answer, not a fault
      return true;
    }
    const sign = /^\/s\/(\d{1,78})\/badge\.svg$/.exec(p);
    if (sign && (req.method === 'GET' || req.method === 'HEAD')) {
      const kept = await of(sign[1]), seal = kept && await chain.seal(sign[1]);
      if (!seal || seal.revoked) { fail(res, 404, 'not-found', 'no sealed work under this number'); return true; }
      res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      res.end(req.method === 'HEAD' ? undefined : badge(seal.sealedAt));
      return true;
    }
    return false;
  }
  return { handle, of };
}
