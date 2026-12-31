// Compact guard of the library's cryptography and proof rules. Run: node scripts/check-lib.mjs
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  newSigner, exportSigner, importSigner, restoreFromWords, sealOne, sealMany, verify, applyReceipt,
  bytesToHex, hexToBytes, checkWords, wordsToEntropy, newPaperWords, entropyToWords, proofToCall, encodeCall,
  prepareRotate, prepareRevoke, prepareAppoint, prepareSeal, newDailyKey,
  samplePlan, sampleSeed, sampleIndices, drawSample, chanceSentence,
} from '../lib/src/index.mjs';
import { bytesToHex as b2h } from '../lib/src/bytes.mjs';

let passed = 0;
function ok(cond, name) {
  if (!cond) { console.error('FAIL', name); process.exitCode = 1; } else { passed++; console.log('ok  ', name); }
}
const contract = '0x' + 'ab'.repeat(20);
const opts = { contract, chainId: 196 };

const t0 = Date.now();
const signer = newSigner('Nadia');
console.log('newSigner in', Date.now() - t0, 'ms; words:', signer.words.split(' ').slice(0, 3).join(' ') + ' ...');
ok(checkWords(signer.words), '24 words pass the BIP-39 checksum');
ok(signer.signerId.startsWith('0x') && signer.signerId.length === 66, 'signerId computed');
const restored = restoreFromWords(signer.words);
ok(bytesToHex(restored.paper.publicKey) === bytesToHex(signer.paper.publicKey), 'the 24 words restore the same paper key');
const imported = importSigner(exportSigner(signer));
ok(imported.signerId === signer.signerId && bytesToHex(imported.daily.publicKey) === bytesToHex(signer.daily.publicKey), 'signer file round trip');
const badWords = signer.words.replace(/\b\w+$/, 'zoo') === signer.words ? signer.words.replace(/^\w+/, 'zoo') : signer.words.replace(/\b\w+$/, 'zoo');
ok(!checkWords(badWords), 'a changed word fails the checksum');
let threw = false;
try { restoreFromWords('abandon '.repeat(24)); } catch { threw = true; }
ok(threw, 'wrong 24 words refused');

// real file on disk, written by one side and read by the other
const dir = mkdtempSync(join(tmpdir(), 'until-lib-'));
const file = join(dir, 'letter-2050.txt');
const text = 'To whoever reads this in 2050: we signed this on New Year\'s Eve, 2026.\n';
writeFileSync(file, text);
const bytes = new Uint8Array(readFileSync(file));
const proof = sealOne(signer, bytes, { ...opts, name: 'letter-2050.txt', nonce: 0, validUntil: 4102444800 });
writeFileSync(join(dir, proof.document.name + '.until'), JSON.stringify(proof, null, 2));
const readProof = JSON.parse(readFileSync(join(dir, proof.document.name + '.until'), 'utf8'));
const v1 = verify(readProof, new Uint8Array(readFileSync(file)));
ok(v1.ok, 'real file and proof file verify offline: ' + (v1.reasons.join('; ') || 'no reasons'));
const tampered = new Uint8Array(readFileSync(file)); tampered[3] ^= 1;
const v2 = verify(readProof, tampered);
ok(!v2.ok && v2.reasons.some((r) => r.includes('sha256')), 'one flipped byte in the document is refused');
const p2 = JSON.parse(JSON.stringify(readProof)); p2.seal.root = '0x' + '11'.repeat(32);
const v3 = verify(p2, bytes);
ok(!v3.ok, 'changed root is refused');
const p3 = JSON.parse(JSON.stringify(readProof)); p3.chain.id = 1;
const v4 = verify(p3, bytes);
ok(!v4.ok, 'proof signed for another chain is refused');
const p4 = JSON.parse(JSON.stringify(readProof)); p4.chain.contract = '0x' + 'cd'.repeat(20);
const v5 = verify(p4, bytes);
ok(!v5.ok, 'proof signed for another contract is refused');
const p5 = JSON.parse(JSON.stringify(readProof)); p5.signature.daily = p5.signature.daily.slice(0, -2) + (p5.signature.daily.endsWith('00') ? '01' : '00');
const v6 = verify(p5, bytes);
ok(!v6.ok, 'changed signature is refused');
const p6 = JSON.parse(JSON.stringify(readProof)); p6.document.name = 'other.txt';
const v7 = verify(p6, bytes);
ok(v7.ok, 'the document name is not signed and may change');

// for life: needs the paper signature, survives expiry
const life = sealOne(signer, bytes, { ...opts, name: 'will.txt', forLife: true, kind: 0, nonce: 1 });
ok(verify(life, bytes).ok && life.signature.paper, 'seal for life verifies with both signatures');
const lifeNoPaper = JSON.parse(JSON.stringify(life)); lifeNoPaper.signature.paper = null;
ok(!verify(lifeNoPaper, bytes).ok, 'for-life proof without paper signature is refused');
const lifeFar = verify(life, bytes, { now: 4102444800 + 10 });
ok(lifeFar.ok, 'for-life proof never expires');
const expiring = sealOne(signer, bytes, { ...opts, name: 'loan.txt', validUntil: 1800000000, nonce: 2 });
ok(!verify(expiring, bytes, { now: 1800000001 }).ok, 'expired proof is refused offline when now is given');

// batch stream: 5 documents, duplicate-last padding, paths
const docs = [];
for (let i = 0; i < 5; i++) docs.push({ name: `doc-${i}.bin`, bytes: new TextEncoder().encode(`document number ${i}`) });
const batch = await sealMany(signer, (async function* () { for (const d of docs) yield d; })(), { ...opts, nonce: 3 });
ok(batch.count === 5 && batch.kind === 2, 'batch sealed 5 documents');
for (let i = 0; i < 5; i++) {
  const bp = batch.proofFor(i);
  const v = verify(bp, docs[i].bytes);
  ok(v.ok, `batch proof ${i} verifies: ${v.reasons.join('; ')}`);
  ok(!verify(bp, docs[(i + 1) % 5].bytes).ok, `batch proof ${i} refused for another document`);
  if (i === 0) ok(JSON.stringify(bp.path.map((x) => x.length)) === JSON.stringify([66, 66, 66]), 'batch path has 3 steps');
  if (i === 3) ok(JSON.stringify(bp.path.map((x) => x.length)) === JSON.stringify([66, 66, 66]), 'padded last leaf path has 3 steps');
}
const bpNode = batch.proofFor(0);
bpNode.path = bpNode.path.slice(0, 2);
ok(!verify(bpNode, docs[0].bytes).ok, 'a path one step short is refused');

// relay call shape from a proof
const call = proofToCall(proof);
ok(call.call === 'seal' && call.args.signerId === signer.signerId && call.args.root === proof.seal.root, 'proofToCall builds the relay call');
ok(encodeCall('seal', call.args).startsWith('0x') && encodeCall('seal', call.args).length > 2000, 'encodeCall produces calldata');
const receipted = applyReceipt(proof, { id: 7, tx: '0x' + '77'.repeat(32), block: 123, time: 1767225600 });
ok(receipted.seal.id === '7' && verify(receipted, bytes).ok, 'receipt fills id/tx/block/time and proof still verifies');

// rotate is counted by epoch, not by the common nonce; revoke for life needs both keys
let epochErr = false;
try { prepareRotate(signer, { ...opts, newDailyPk: bytesToHex(newDailyKey().publicKey) }); } catch { epochErr = true; }
ok(epochErr, 'prepareRotate refuses to sign without the current epoch');
const rot = prepareRotate(signer, { ...opts, epoch: 0 });
ok(rot.args.epoch === 0 && rot.call.call === 'rotate' && rot.args.paperSig && rot.newDaily, 'prepareRotate builds the epoch call and a new daily key');
const revLife = prepareRevoke(signer, { ...opts, sealId: 9, reasonHash: '0x' + '33'.repeat(32), nonce: 5, forLife: true });
ok(revLife.call.call === 'revokeForLife' && revLife.args.paperSig, 'prepareRevoke for a for-life seal asks both keys');
const revPlain = prepareRevoke(signer, { ...opts, sealId: 9, reasonHash: '0x' + '33'.repeat(32), nonce: 5 });
ok(revPlain.call.call === 'revoke' && !revPlain.args.paperSig, 'plain revoke stays daily-only');
const restoredOnly = restoreFromWords(signer.words);
const rotRestored = prepareRotate(restoredOnly, { ...opts, signerId: signer.signerId, epoch: 2 });
ok(rotRestored.call.call === 'rotate' && rotRestored.args.signerId === signer.signerId, 'the 24 words alone can sign a rotate for a known signerId');
const clerk = newDailyKey();
const ap = prepareAppoint(signer, { ...opts, clerkPk: bytesToHex(clerk.publicKey), until: 1900000000, maxDocuments: 10, nonce: 6 });
ok(ap.call.call === 'appoint' && encodeCall('appoint', ap.args).length > 100, 'appoint encodes with the clerk key');
const clerkSigner = { daily: clerk, paper: signer.paper, signerId: signer.signerId };
const clerkSeal = prepareSeal(clerkSigner, { ...opts, root: proof.seal.root, count: 3, kind: 2, nonce: 7 });
ok(clerkSeal.call.call === 'seal' && clerkSeal.args.dailyPk === bytesToHex(clerk.publicKey), 'a clerk key builds a seal for the office');

// sampling: the numbers in until-app/FEATURES.md and a draw nobody can steer
ok(samplePlan({ files: 1_000_000, surePct: 99, sharePct: 0.1 }).n === 4603, 'formula: 0.1% share, 99% sure -> 4603 of a million');
ok(samplePlan({ files: 1_000_000, surePct: 99, sharePct: 0.1 }).method === 'formula', 'a million files uses the closed form');
const small = samplePlan({ files: 5000, surePct: 99, sharePct: 0.1 });
ok(small.method === 'exact' && small.n > 0 && small.n < 4603, 'below 100,000 files the exact hypergeometric applies (5000 -> ' + small.n + ')');
ok(samplePlan({ files: 5000, surePct: 99.9, sharePct: 0.1 }).n >= small.n, 'more sure never samples fewer files');
ok(samplePlan({ files: 5000, surePct: 99, sharePct: 1 }).n < small.n, 'a larger bad share needs fewer files');
const seed1 = sampleSeed('0x' + '11'.repeat(32), '0x' + '22'.repeat(32));
const drawA = sampleIndices(100000, 20, seed1);
const drawB = sampleIndices(100000, 20, seed1);
ok(JSON.stringify(drawA) === JSON.stringify(drawB), 'same root and block hash -> same files on every machine');
ok(new Set(drawA).size === 20 && drawA.every((i) => i >= 0 && i < 100000), 'draw gives 20 distinct indices inside the folder');
ok(JSON.stringify(drawA) !== JSON.stringify(sampleIndices(100000, 20, sampleSeed('0x' + '11'.repeat(32), '0x' + '33'.repeat(32)))), 'another block hash gives another draw');
ok(JSON.stringify(drawA) !== JSON.stringify(sampleIndices(100000, 20, sampleSeed('0x' + '99'.repeat(32), '0x' + '22'.repeat(32)))), 'another root gives another draw');
const full = drawSample({ total: 5000, surePct: 99, sharePct: 0.1, root: '0x' + '11'.repeat(32), blockHash: '0x' + '22'.repeat(32) });
ok(full.indices.length === full.n && full.sentence.includes('99 times in 100'), 'drawSample: ' + full.sentence);

// words encoding
const ent = wordsToEntropy(signer.words);
ok(entropyToWords(ent) === signer.words, 'words -> entropy -> words is stable');

rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} library checks passed`);
