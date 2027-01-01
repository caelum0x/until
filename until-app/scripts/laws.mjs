// Reads the signed PDFs of all public laws of one Congress from govinfo.gov, the government's own publisher, one a second,
// and counts with which mathematics they are signed. node scripts/laws.mjs [congress=119] [most=250]
// It can be stopped and goes on: what was read stands in .data/laws-<congress>.json. No PDF is kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { scanPdfBytes } from '../src/lib/pdf/signatures.ts';

const congress = Number(process.argv[2] ?? 119), most = Number(process.argv[3] ?? 250), MISSES = 12, PAUSE = 1000;
const WORK = `.data/laws-${congress}.json`, OUT = 'src/data/laws.json';
const address = (n) => `https://www.govinfo.gov/content/pkg/PLAW-${congress}publ${n}/pdf/PLAW-${congress}publ${n}.pdf`;
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const work = existsSync(WORK) ? JSON.parse(readFileSync(WORK, 'utf8')) : {};
mkdirSync('.data', { recursive: true });

async function readLaw(n) {
  const res = await fetch(address(n), { headers: { 'user-agent': 'until-laws/1.0 (reads each public law once)' }, signal: AbortSignal.timeout(120_000) });
  const data = new Uint8Array(await res.arrayBuffer());
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('pdf')) return { n, missing: res.status };
  const report = await scanPdfBytes(data, { name: `PLAW-${congress}publ${n}.pdf` }), sha256 = createHash('sha256').update(data).digest('hex');
  const s = report.signatures.at(-1), cert = s?.signer?.cert;
  if (!s) return { n, bytes: data.length, sha256, signatures: 0, errors: report.errors };
  return {
    n, bytes: data.length, pages: report.pageCount, sha256, signatures: report.signatures.length, status: s.status, signedAt: s.signedAt,
    key: [s.signer?.keyAlg, s.signer?.keyBits].filter(Boolean).join(' '), digest: s.signer?.digestAlg ?? null, holds: s.signer?.signatureOk === true && s.signer?.cmsDigestOk === true && s.byteRangeValid === true,
    whole: s.coversWholeFile, by: cert?.subjectDisplay ?? null, notAfter: cert?.notAfter ?? null, holdUntil: s.policy?.holdUntil ?? null, errors: [...report.errors, ...s.errors],
  };
}

let misses = 0;
for (let n = 1; n <= most && misses < MISSES; n++) {
  if (!work[n] || work[n].missing || work[n].failed) {
    const began = Date.now();
    try { work[n] = await readLaw(n); } catch (e) { work[n] = { n, failed: e instanceof Error ? e.message : String(e) }; }
    writeFileSync(WORK, JSON.stringify(work));
    const w = work[n]; console.log(n, w.missing ? `not there (${w.missing})` : w.failed ? `failed: ${w.failed}` : `${w.signatures ? w.key : 'not signed'} ${w.holds === false ? 'DOES NOT HOLD' : ''} ${w.errors?.length ? w.errors[0] : ''}`);
    await rest(Math.max(0, PAUSE - (Date.now() - began)));
  }
  misses = work[n].missing ? misses + 1 : 0;
}

const all = Object.values(work), read = all.filter((w) => w.bytes), signed = read.filter((w) => w.signatures), by = (f) => signed.reduce((m, w) => ({ ...m, [f(w)]: (m[f(w)] ?? 0) + 1 }), {});
const now = Math.floor(Date.now() / 1000), last = Math.max(...read.map((w) => w.n));
const summary = {
  source: 'https://www.govinfo.gov/app/collection/plaw', congress, readAt: new Date().toISOString().slice(0, 10), last, read: read.length, pages: read.reduce((n, w) => n + w.pages, 0), signed: signed.length,
  keys: by((w) => `${w.key}, ${w.digest}`), holds: signed.filter((w) => w.holds).length, certificateEnded: signed.filter((w) => w.notAfter && w.notAfter < now).length, certificatesEnd: [...new Set(signed.map((w) => w.notAfter && new Date(w.notAfter * 1000).toISOString().slice(0, 10)))].filter(Boolean).sort(), holdUntil: by((w) => String(w.holdUntil)),
  missing: all.filter((w) => w.missing && w.n < last).map((w) => w.n), failed: all.filter((w) => w.failed).map((w) => [w.n, w.failed]), unsigned: read.filter((w) => !w.signatures).map((w) => w.n),
};
writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 1));
