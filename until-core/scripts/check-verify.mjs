// Guards out/verify.html: size, its own hash, and the inlined verifier on a real proof.
import { readFileSync, statSync } from 'node:fs';
import vm from 'node:vm';
import { sha256 } from '@noble/hashes/sha2.js';
import { newSigner, sealOne, sealMany, bytesToHex } from '../lib/src/index.mjs';
import { utf8Encode } from '../lib/src/bytes.mjs';

const html = readFileSync('out/verify.html');
const text = html.toString('utf8');
let passed = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL', name); process.exitCode = 1; } else { passed++; console.log('ok  ', name); } };

ok(statSync('out/verify.html').size < 300 * 1024, 'under 300 KB: ' + statSync('out/verify.html').size + ' bytes');

// its own hash: sha256 of the file with the attribute value replaced by 64 zeros
const attr = text.match(/data-self-sha256="([0-9a-f]{64})"/);
ok(!!attr, 'html carries data-self-sha256');
const zeroed = Buffer.from(html);
const attrBytes = Buffer.from(attr[1]);
const at = zeroed.indexOf(attrBytes, zeroed.indexOf('data-self-sha256="'));
zeroed.fill(0x30, at, at + 64);
ok(bytesToHex(sha256(zeroed)).slice(2) === attr[1], 'printed hash matches the file with the field zeroed');

// run the inlined bundle in a sandbox and verify real proofs through it
const m = text.match(/<script id="until-crypto">([\s\S]*?)<\/script>/);
ok(!!m, 'crypto script found');
const sandbox = { globalThis: {}, TextEncoder, TextDecoder, Uint8Array, crypto: globalThis.crypto, fetch: globalThis.fetch, console, BigInt, URL };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(m[1], sandbox);
const V = sandbox.UntilVerify;
ok(!!V && typeof V.verify === 'function', 'UntilVerify loaded in a clean context');

const contract = '0x' + 'ab'.repeat(20);
const signer = newSigner('Archive');
const doc = utf8Encode('A diploma issued in 2026, meant to be checked in 2075.');
const proof = sealOne(signer, doc, { contract, chainId: 196, name: 'diploma.txt' });
const good = V.verify(proof, doc);
ok(good.ok, 'inlined verifier accepts a real single-document proof: ' + good.reasons.join('; '));
const badDoc = new Uint8Array(doc); badDoc[10] ^= 1;
ok(!V.verify(proof, badDoc).ok, 'inlined verifier refuses a changed document');
const life = sealOne(signer, doc, { contract, chainId: 196, name: 'will.txt', forLife: true, kind: 0, nonce: 1 });
ok(V.verify(life, doc).ok, 'inlined verifier accepts a for-life proof (ML-DSA + SLH-DSA)');
const docs = [];
for (let i = 0; i < 7; i++) docs.push({ name: `d${i}`, bytes: utf8Encode('batch item ' + i) });
const batch = await sealMany(signer, docs, { contract, chainId: 196, nonce: 2 });
let allOk = true;
for (let i = 0; i < docs.length; i++) if (!V.verify(batch.proofFor(i), docs[i].bytes).ok) allOk = false;
ok(allOk, 'inlined verifier accepts all 7 batch proofs');
const bp = batch.proofFor(2); bp.path[0] = '0x' + '11'.repeat(32);
ok(!V.verify(bp, docs[2].bytes).ok, 'inlined verifier refuses a changed path step');
const wrongChain = JSON.parse(JSON.stringify(proof)); wrongChain.chain.id = 1952;
ok(!V.verify(wrongChain, doc).ok, 'inlined verifier refuses another chain');
console.log(`\n${passed} verify.html checks passed`);
