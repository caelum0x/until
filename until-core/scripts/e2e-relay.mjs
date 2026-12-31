// Whole way on a local chain: letter -> library -> relay -> SealBook -> verifyOnChain -> restart.
// Covers the 30 December rules: clerk limits count documents, rotate is counted by epoch,
// a clerk never revokes, and a seal for life is taken back only by both keys.
// Run: node scripts/e2e-relay.mjs
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import {
  newSigner, sealOne, sealMany, prepareEnroll, prepareSeal, prepareRotate, prepareAppoint, prepareDismiss,
  prepareRevoke, prepareBind, applyReceipt, verifyOnChain, proofToCall, encodeCall,
  bytesToHex, utf8Encode, newDailyKey,
} from '../lib/src/index.mjs';

const RPC = 'http://127.0.0.1:8546';
const RELAY_PORT = 18799;
const RELAY = `http://127.0.0.1:${RELAY_PORT}`;
const DATA = '/tmp/until-relay-e2e';
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ADDR = '0xf39Fd6e51aad88F8f6F4ce6aB8827279cffFb92266'.replace('88F8', '88F8');

const RELAYER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
let passed = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL', name); process.exitCode = 1; } else { passed++; console.log('ok  ', name); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params) {
  const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(method + ': ' + j.error.message);
  return j.result;
}
async function post(path, body, base = RELAY) {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}
async function get(path, base = RELAY) {
  const res = await fetch(base + path);
  return { status: res.status, json: await res.json() };
}
async function waitTx(hash, timeout = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const { json } = await get('/v1/tx/' + hash);
    if (json.state === 'confirmed' || json.state === 'failed') return json;
    await sleep(200);
  }
  throw new Error('timed out waiting for tx ' + hash);
}
async function sendAndWait(call, expectState = 'confirmed') {
  const r = await post('/v1/send', call);
  if (r.status !== 200) throw new Error('send refused ' + r.status + ': ' + r.json.error);
  if (!r.json.tx) throw new Error('no tx returned: ' + JSON.stringify(r.json));
  const tx = await waitTx(r.json.tx);
  if (tx.state !== expectState) throw new Error(`expected ${expectState}, got ${tx.state} (${tx.error || ''})`);
  return { tx, raw: r.json };
}
async function sendExpectRefused(call, status = 400) {
  const r = await post('/v1/send', call);
  return { ok: r.status === status, error: r.json.error, status: r.status };
}
async function signerWords(signerId) {
  const data = encodeCall('signerInfo', { signerId });
  const hex = await rpc('eth_call', [{ to: contract, data }, 'latest']);
  const raw = Buffer.from(hex.slice(2), 'hex');
  const w = (i) => BigInt('0x' + raw.subarray(i * 32, (i + 1) * 32).toString('hex'));
  return { dailyPkHash: '0x' + w(0).toString(16).padStart(64, '0'), paperPk: '0x' + w(1).toString(16).padStart(64, '0'), enrolledAt: Number(w(2)), nonce: w(3), sealsMade: Number(w(4)), epoch: Number(w(5)) };
}

function startRelay(env = {}) {
  const child = spawn(process.execPath, ['relay/relay.mjs'], {
    env: {
      ...process.env,
      UNTIL_RPC_URL: RPC, UNTIL_RELAY_KEY: KEY, UNTIL_CONTRACT: contract,
      UNTIL_PORT: String(RELAY_PORT), UNTIL_RELAY_DATA: DATA,
      UNTIL_TICK_MS: '250', UNTIL_RESEND_MS: '2500', UNTIL_MAX_PER_IP_HOUR: '100',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.env.E2E_VERBOSE && process.stdout.write('[relay] ' + d));
  child.stderr.on('data', (d) => process.stdout.write('[relay:err] ' + d));
  child.on('exit', (code, signal) => console.log('[relay exited]', code, signal));
  return child;
}
async function relayUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await get('/v1/health'); if (r.status === 200) return r.json; } catch {}
    await sleep(150);
  }
  throw new Error('relay did not come up');
}

let contract, anvil, relay;

async function main() {
  rmSync(DATA, { recursive: true, force: true });
  anvil = spawn('anvil', ['--port', '8546', '--chain-id', '196', '--silent'], { stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { await rpc('eth_chainId', []); break; } catch { await sleep(100); } }

  // stand-ins at the two built-in check addresses in lenient mode (anvil has no lattice arithmetic)
  const mockML = JSON.parse(readFileSync('build/Mocks.sol/MockML.json'));
  const mockSLH = JSON.parse(readFileSync('build/Mocks.sol/MockSLH.json'));
  await rpc('anvil_setCode', ['0x786C617965720000000000000000000000000100', mockML.deployedBytecode.object]);
  await rpc('anvil_setCode', ['0x786C617965720000000000000000000000000101', mockSLH.deployedBytecode.object]);
  await rpc('anvil_setStorageAt', ['0x786C617965720000000000000000000000000100', '0x0', '0x' + '0'.repeat(63) + '1']);
  await rpc('anvil_setStorageAt', ['0x786C617965720000000000000000000000000101', '0x0', '0x' + '0'.repeat(63) + '1']);

  const art = JSON.parse(readFileSync('build/SealBook.sol/SealBook.json'));
  const deployTx = await rpc('eth_sendTransaction', [{ from: RELAYER, data: art.bytecode.object, gas: '0x1c9c380' }]);
  let receipt = null;
  for (let i = 0; i < 100 && !receipt; i++) { receipt = await rpc('eth_getTransactionReceipt', [deployTx]); await sleep(100); }
  contract = receipt.contractAddress;
  console.log('SealBook deployed at', contract, 'block', parseInt(receipt.blockNumber, 16));

  relay = startRelay();
  const health = await relayUp();
  ok(health.balance_ok === true && typeof health.left_today === 'number', 'relay health: ' + JSON.stringify(health));

  const signer = newSigner('Office of the Registrar');
  const chain = { contract, chainId: 196 };

  // 1. enroll
  await sendAndWait(prepareEnroll(signer, chain).call);
  ok((await signerWords(signer.signerId)).nonce === 0n, 'enroll confirmed and signer nonce is 0');

  // 2. single document through the relay, checked on chain
  const doc = utf8Encode('Diploma of the Faculty of Engineering, issued 31 December 2026.');
  const proof = sealOne(signer, doc, { ...chain, name: 'diploma.txt', nonce: 0 });
  const s2 = await sendAndWait(proofToCall(proof));
  ok(s2.tx.sealId === 1, 'first seal confirmed as seal 1');
  const finished = applyReceipt(proof, { id: s2.tx.sealId, tx: s2.raw.tx, block: s2.tx.block, time: Math.floor(Date.now() / 1000) });
  const onChain = await verifyOnChain(finished, RPC);
  ok(onChain.ok && onChain.state === 1, 'verifyOnChain says good (state ' + onChain.state + ')');

  // 3. same signed message only once
  const dup = await post('/v1/send', proofToCall(proof));
  ok(dup.status === 200 && dup.json.duplicate === true && dup.json.tx === s2.raw.tx, 'same signed message accepted only once');
  const badCall = JSON.parse(JSON.stringify(proofToCall(proof)));
  badCall.args.nonce = '1';
  badCall.args.dailySig = badCall.args.dailySig.slice(0, -2) + (badCall.args.dailySig.endsWith('00') ? '01' : '00');
  ok((await post('/v1/send', badCall)).status === 400, 'forged signature refused with 400');
  ok((await post('/v1/send', { call: 'seal', args: { nonsense: true } })).status === 400, 'malformed args refused with 400');

  // 4. nonce order: submit nonce 2 before nonce 1
  const docA = utf8Encode('page one of the deed');
  const docB = utf8Encode('page two of the deed');
  const proofA = sealOne(signer, docA, { ...chain, name: 'deed-1.txt', nonce: 1 });
  const proofB = sealOne(signer, docB, { ...chain, name: 'deed-2.txt', nonce: 2 });
  const rB = await post('/v1/send', proofToCall(proofB));
  ok(rB.status === 200 && rB.json.tx === null && rB.json.state === 'queued', 'nonce 2 submitted first is queued, not sent');
  const sA = await sendAndWait(proofToCall(proofA));
  ok(sA.tx.sealId === 2, 'nonce 1 confirmed as seal 2');
  let txB = null;
  for (let i = 0; i < 80 && !txB; i++) {
    const again = await post('/v1/send', proofToCall(proofB));
    if (again.json.tx) txB = await waitTx(again.json.tx);
    else await sleep(250);
  }
  ok(txB && txB.state === 'confirmed' && txB.sealId === 3, 'queued nonce 2 sent by itself after nonce 1 and became seal 3');

  // 5. batch of three documents
  const docs = [1, 2, 3].map((i) => ({ name: `sheet-${i}.txt`, bytes: utf8Encode('drawing sheet ' + i) }));
  const batch = await sealMany(signer, docs, { ...chain, nonce: 3 });
  const sBatch = await sendAndWait(batch.call);
  ok(sBatch.tx.sealId === 4, 'batch of 3 confirmed as seal 4');
  const bp = applyReceipt(batch.proofFor(2), { id: sBatch.tx.sealId, tx: sBatch.raw.tx, block: sBatch.tx.block, time: Math.floor(Date.now() / 1000) });
  ok((await verifyOnChain(bp, RPC)).ok, 'batch proof verified on chain');

  // 6. revoke a plain seal
  await sendAndWait(prepareRevoke(signer, { sealId: 1, reasonHash: '0x' + '42'.repeat(32), nonce: 4, ...chain }).call);
  const afterRevoke = await verifyOnChain(finished, RPC);
  ok(!afterRevoke.ok && afterRevoke.state === 2, 'verifyOnChain answers revoked after revoke (state ' + afterRevoke.state + ')');

  // 7. seal for life: plain revoke is refused before gas, both keys revoke it
  const lifeDoc = utf8Encode('Last will and testament, signed for life.');
  const lifeProof = sealOne(signer, lifeDoc, { ...chain, name: 'will.txt', forLife: true, kind: 0, nonce: 5 });
  const sLife = await sendAndWait(proofToCall(lifeProof));
  ok(sLife.tx.sealId === 5, 'seal for life confirmed as seal 5');
  const lifeDone = applyReceipt(lifeProof, { id: sLife.tx.sealId, tx: sLife.raw.tx, block: sLife.tx.block, time: Math.floor(Date.now() / 1000) });
  ok((await verifyOnChain(lifeDone, RPC)).ok, 'for-life proof verified on chain');
  const plainRevokeLife = prepareRevoke(signer, { sealId: 5, reasonHash: '0x' + '99'.repeat(32), nonce: 6, ...chain });
  const quoted = plainRevokeLife.call;
  quoted.call = 'revoke';
  delete quoted.args.paperSig;
  const refusedLife = await sendExpectRefused(quoted, 400);
  ok(refusedLife.ok && /for life needs paper/.test(refusedLife.error), 'relay refuses plain revoke of a seal for life: ' + refusedLife.error);
  const revLife = prepareRevoke(signer, { sealId: 5, reasonHash: '0x' + '99'.repeat(32), nonce: 6, forLife: true, ...chain });
  await sendAndWait(revLife.call);
  ok((await verifyOnChain(lifeDone, RPC)).state === 2, 'a seal for life is revoked by daily + paper and check says 2');

  // 8. rotate by the paper key, counted by epoch (a thief with the daily key cannot block it)
  const before = await signerWords(signer.signerId);
  ok(before.epoch === 0 && before.nonce === 7n, 'before rotate: epoch 0, nonce 7');
  const rot = prepareRotate(signer, { ...chain, epoch: before.epoch });
  await sendAndWait(rot.call);
  const after = await signerWords(signer.signerId);
  ok(after.epoch === 1 && after.nonce === 7n && after.dailyPkHash === bytesToHex(await import('@noble/hashes/sha3.js').then((m) => m.keccak_256(rot.newDaily.publicKey))), 'rotate moved the daily key and the epoch, not the nonce');
  const oldDaily = signer;
  const office = { ...signer, daily: rot.newDaily };
  const sOld = await sendExpectRefused(proofToCall(sealOne(oldDaily, utf8Encode('old key'), { ...chain, name: 'old.txt', nonce: 7 })), 400);
  ok(sOld.ok, 'the old daily key is refused after rotate: ' + sOld.error);
  const sNew = await sendAndWait(proofToCall(sealOne(office, utf8Encode('new key deed'), { ...chain, name: 'new.txt', nonce: 7 })));
  ok(sNew.tx.sealId === 6, 'the new daily key seals as seal 6');

  // 9. clerk: limit counts documents, clerk cannot revoke, dismiss ends it
  const clerkKey = newDailyKey();
  await sendAndWait(prepareAppoint(office, { ...chain, clerkPk: bytesToHex(clerkKey.publicKey), until: Math.floor(Date.now() / 1000) + 3600, maxDocuments: 5, nonce: 8 }).call);
  const clerkSigner = { daily: clerkKey, paper: signer.paper, signerId: signer.signerId };
  const clerkDocs = [1, 2, 3].map((i) => ({ name: `c${i}`, bytes: utf8Encode('clerk doc ' + i) }));
  const clerkBatch = await sealMany(clerkSigner, clerkDocs, { ...chain, nonce: 9 });
  const sClerk = await sendAndWait(clerkBatch.call);
  ok(sClerk.tx.sealId === 7, 'clerk batch of 3 documents confirmed as seal 7 (uses 3 of 5)');
  const clerkBatch2 = await sealMany(clerkSigner, clerkDocs, { ...chain, nonce: 10 });
  const overLimit = await sendExpectRefused(clerkBatch2.call, 400);
  ok(overLimit.ok && /document limit/.test(overLimit.error), 'a second batch of 3 is over the clerk limit of 5: ' + overLimit.error);
  const clerkRevoke = prepareRevoke(signer, { sealId: 2, reasonHash: '0x' + '11'.repeat(32), nonce: 10, ...chain });
  const clerkSignedRevoke = { call: 'revoke', args: { ...clerkRevoke.args } };
  // re-sign the revoke digest with the clerk key, as a clerk would
  const { digestRevoke } = await import('../lib/src/digest.mjs');
  const { signDaily } = await import('../lib/src/pq.mjs');
  const { keccak_256 } = await import('@noble/hashes/sha3.js');
  const revDigest = digestRevoke({ chainId: 196, contract, sealId: 2, reasonHash: '0x' + '11'.repeat(32), nonce: 10 });
  clerkSignedRevoke.args.dailyPk = bytesToHex(clerkKey.publicKey);
  clerkSignedRevoke.args.dailySig = bytesToHex(signDaily(clerkKey.secretKey, revDigest));
  const clerkRev = await sendExpectRefused(clerkSignedRevoke, 400);
  ok(clerkRev.ok && /clerk/.test(clerkRev.error), 'a clerk cannot revoke: ' + clerkRev.error);
  await sendAndWait(prepareDismiss(office, { ...chain, clerkPk: bytesToHex(clerkKey.publicKey), nonce: 10 }).call);
  void keccak_256;
  const afterDismiss = await sendExpectRefused(proofToCall(sealOne(clerkSigner, utf8Encode('late'), { ...chain, name: 'late.txt', nonce: 11 })), 400);
  ok(afterDismiss.ok && /clerk/.test(afterDismiss.error), 'a dismissed clerk is refused: ' + afterDismiss.error);

  // 10. restart the relay: journal survives, queued work finishes
  const proofC = sealOne(office, utf8Encode('third deed'), { ...chain, name: 'deed-3.txt', nonce: 11 });
  const proofD = sealOne(office, utf8Encode('fourth deed'), { ...chain, name: 'deed-4.txt', nonce: 12 });
  const rD = await post('/v1/send', proofToCall(proofD));
  ok(rD.json.state === 'queued', 'nonce 12 queued before restart');
  const sC = await sendAndWait(proofToCall(proofC));
  ok(sC.tx.sealId === 8, 'nonce 11 confirmed as seal 8');
  relay.kill('SIGTERM');
  await sleep(500);
  relay = startRelay();
  await relayUp();
  ok((await get('/v1/tx/' + sC.raw.tx)).json.sealId === 8, 'restart remembers confirmed seal 8');
  ok((await get('/v1/tx/' + s2.raw.tx)).json.sealId === 1, 'restart remembers seal 1');
  let txD = null;
  for (let i = 0; i < 80 && !txD; i++) {
    const again = await post('/v1/send', proofToCall(proofD));
    if (again.json.tx) txD = await waitTx(again.json.tx);
    else await sleep(250);
  }
  ok(txD && txD.state === 'confirmed' && txD.sealId === 9, 'queued nonce 12 finished after restart as seal 9');

  // 11. resend when stuck: stop mining, the relay must rebroadcast with a higher gas price
  await rpc('evm_setAutomine', [false]);
  const proofE = sealOne(office, utf8Encode('fifth deed, stuck in the mempool'), { ...chain, name: 'deed-5.txt', nonce: 13 });
  const rE = await post('/v1/send', proofToCall(proofE));
  ok(rE.status === 200 && rE.json.tx, 'nonce 13 sent while mining is off');
  await sleep(6500);
  const journal = readFileSync(DATA + '/journal.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const attempts = journal.filter((r) => r.t === 'attempt' && r.digest === proofToCall(proofE).args && false);
  void attempts;
  const allAttempts = journal.filter((r) => r.t === 'attempt');
  const lastTwo = allAttempts.slice(-2);
  ok(lastTwo.length === 2 && BigInt(lastTwo[1].gasPrice) > BigInt(lastTwo[0].gasPrice), 'stuck transaction was resent with a higher gas price (' + lastTwo.map((a) => a.gasPrice).join(' -> ') + ')');
  await rpc('evm_setAutomine', [true]);
  await rpc('evm_mine', []);
  let txE = null;
  for (let i = 0; i < 40 && !txE; i++) { const cur = await get('/v1/tx/' + rE.json.tx); if (cur.json.state === 'confirmed') txE = cur.json; else await sleep(250); }
  ok(txE && txE.state === 'confirmed' && txE.sealId === 10, 'resent transaction confirmed as seal 10');

  // 12. bind the soulbound token to an address
  await sendAndWait(prepareBind(office, { ...chain, to: '0x00000000000000000000000000000000000000b0', nonce: 14 }).call);
  const ownerHex = await rpc('eth_call', [{ to: contract, data: encodeCall('ownerOf', { tokenId: BigInt(office.signerId).toString() }) }, 'latest']);
  ok(ownerHex.toLowerCase().endsWith('00b0'), 'token bound to 0x...00b0');

  // 13. rate limit: a second relay with one message per hour per address
  const limitPort = 18798;
  relay.kill('SIGTERM');
  await sleep(300);
  rmSync('/tmp/until-relay-limit', { recursive: true, force: true });
  const limiter = spawn(process.execPath, ['relay/relay.mjs'], {
    env: { ...process.env, UNTIL_RPC_URL: RPC, UNTIL_RELAY_KEY: KEY, UNTIL_CONTRACT: contract, UNTIL_PORT: String(limitPort), UNTIL_RELAY_DATA: '/tmp/until-relay-limit', UNTIL_TICK_MS: '200', UNTIL_MAX_PER_IP_HOUR: '1' },
    stdio: 'ignore',
  });
  const LB = `http://127.0.0.1:${limitPort}`;
  for (let i = 0; i < 50; i++) { try { const r = await fetch(LB + '/v1/health'); if (r.status === 200) break; } catch {} await sleep(150); }
  const l1 = await post('/v1/send', prepareEnroll(newSigner('Second'), chain).call, LB);
  ok(l1.status === 200, 'limiter accepts the first message');
  const l2 = await post('/v1/send', prepareEnroll(newSigner('Third'), chain).call, LB);
  ok(l2.status === 429, 'limiter refuses the second message with 429 (' + l2.json.error + ')');
  limiter.kill('SIGTERM');

  console.log(`\n${passed} end-to-end checks passed`);
}

try {
  await main();
} finally {
  if (relay) relay.kill('SIGTERM');
  if (anvil) anvil.kill('SIGTERM');
  await sleep(200);
}
