// The free way, once from end to end on the real chain: relay with UNTIL_SENDER=wallet, a new signer, one sealed test line,
// the proof checked offline and by the chain. It is OUR transaction and never counted as a user.
//   UNTIL_WALLET=0x... node scripts/first-light.mjs 0xCONTRACT
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import * as lib from '../lib/src/index.mjs';

const free = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const contract = process.argv[2], PORT = await free(), base = `http://127.0.0.1:${PORT}`, dir = mkdtempSync(join(tmpdir(), 'until-light-'));
const relay = spawn('node', ['relay/relay.mjs'], { env: { ...process.env, UNTIL_SENDER: 'wallet', UNTIL_CONTRACT: contract, UNTIL_PORT: String(PORT), UNTIL_RELAY_DATA: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
relay.stdout.on('data', (d) => process.stdout.write(String(d).replace(/^/gm, '  relay ').trimEnd() + '\n'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), post = async (body) => (await fetch(`${base}/v1/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const until = async (first, what) => { const t = Date.now(); let s = first; while (!['confirmed', 'failed'].includes(s.state)) { if (s.error || Date.now() - t > 60000) throw new Error(`${what}: ${JSON.stringify(s)}`); await sleep(1500); if (s.tx) s = { ...s, ...(await (await fetch(`${base}/v1/tx/${s.tx}`)).json()) }; } console.log(`${what}: ${s.state} in ${((Date.now() - t) / 1000).toFixed(1)} s`, s.tx, s.sealId ?? ''); if (s.state === 'failed') throw new Error(s.error); return s; };
try {
  for (let i = 0; i < 40; i++) { try { await fetch(`${base}/v1/health`); break; } catch { await sleep(250); } }
  console.log('health', await (await fetch(`${base}/v1/health`)).json());
  const signer = lib.newSigner('UNTIL, own test'), at = { contract, chainId: 196 };
  await until(await post(lib.prepareEnroll(signer, at).call), 'signer');
  const bytes = lib.utf8Encode('UNTIL. The first line, written by ourselves on 31 December 2026 to try the way. Not a user.');
  const proof = lib.sealOne(signer, bytes, { ...at, name: 'first-light.txt', nonce: 0 });
  const done = await until(await post(lib.proofToCall(proof)), 'seal');
  const sealed = lib.applyReceipt(proof, { id: done.sealId, tx: done.tx, block: done.block, time: Math.floor(Date.now() / 1000) });
  writeFileSync('.tmp-first-light.until', JSON.stringify(sealed, null, 1));
  console.log('offline', lib.verify(sealed, bytes).ok, '| chain', JSON.stringify(await lib.verifyOnChain(sealed)));
} finally { relay.kill(); }
