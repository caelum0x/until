// Runs the compiled SealBook against the REAL built-in ML-DSA-65 and SLH-DSA-SHA2-128s checks
// on X Layer mainnet through an eth_call state override. Nothing is deployed, no key holds value.
// Usage: node scripts/prove-mainnet.mjs [rpc]
import { readFileSync } from 'node:fs';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { encodeAbi, word } from '../lib/src/abi.mjs';
import { concatBytes, bytesToHex, hexToBytes, utf8Encode } from '../lib/src/bytes.mjs';
import {
  digestEnroll, digestSeal as digestSealLib, digestRotate, digestAppoint, digestDismiss, digestRevoke, digestBind,
} from '../lib/src/digest.mjs';
import { leafHash, nodeHash } from '../lib/src/merkle.mjs';

const RPC = process.argv[2] || 'https://rpc.xlayer.tech';
const OVERRIDE = process.env.UNTIL_PROOF_ADDR || '0x554e54494c000000000000000000000000000001';
const OTHER_ADDR = '0x554e54494c000000000000000000000000000002';

const k = (s) => keccak_256(utf8Encode(s));
const DOM = {
  enroll: k('until.v1.enroll'),
  seal: k('until.v1.seal'),
  sealForLife: k('until.v1.sealForLife'),
  rotate: k('until.v1.rotate'),
  appoint: k('until.v1.appoint'),
  dismiss: k('until.v1.dismiss'),
  revoke: k('until.v1.revoke'),
  bind: k('until.v1.bind'),
};

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) { const e = new Error(`${method}: ${json.error.message || JSON.stringify(json.error)}`); e.data = json.error.data; throw e; }
  return json.result;
}

const chainId = BigInt(await rpc('eth_chainId', []));
const block = await rpc('eth_getBlockByNumber', ['latest', false]);
const now = BigInt(block.timestamp);
if (chainId !== 196n) throw new Error('expected X Layer mainnet 196, got ' + chainId);

const daily1 = ml_dsa65.keygen(randomBytes(32));
const daily2 = ml_dsa65.keygen(randomBytes(32));
const clerk = ml_dsa65.keygen(randomBytes(32));
const paper = slh_dsa_sha2_128s.keygen(randomBytes(48));
const paperPk = paper.publicKey;
const signerId = keccak_256(encodeAbi(['bytes32', 'bytes32'], [keccak_256(daily1.publicKey), paperPk]));

const signML = (key, digest) => ml_dsa65.sign(digest, key.secretKey);
const signSLH = (digest) => slh_dsa_sha2_128s.sign(digest, paper.secretKey);

const docLeaf = (text) => leafHash(sha256(utf8Encode(text)));
const node = (a, b) => nodeHash(a, b);

// roots: 32-byte values, not document hashes (the leaf rule is exercised on the batch below)
const root0 = keccak_256(utf8Encode('letter to 2050'));
const rootClerk = keccak_256(utf8Encode('clerk document'));
const rootOld = keccak_256(utf8Encode('old key document'));
const rootNew = keccak_256(utf8Encode('new key document'));
const rootLife = keccak_256(utf8Encode('will for life'));
const rootReplay = keccak_256(utf8Encode('replay test'));
const revokeReason = keccak_256(utf8Encode('wrong name on the diploma'));
const leaf0 = docLeaf('batch document zero');
const leaf1 = docLeaf('batch document one');
const leaf2 = docLeaf('batch document two');
const rootBatch = node(node(leaf0, leaf1), node(leaf2, leaf2));
const clerkUntil = now + 30n * 86400n;
const bindTo = '0x00000000000000000000000000000000000000b0';

// Digests come from the library itself, so the proof also checks that library and contract agree.
const digestSeal = (forLife, addr, root, count, kind, validUntil, nonce, chain = chainId) =>
  digestSeal2({ chainId: chain, contract: addr, signerId, root, count, kind, validUntil, nonce, forLife });
const digestSeal2 = digestSealLib;
const dEnroll = digestEnroll({ chainId, contract: OVERRIDE, paperPk });
const dSeal0 = digestSeal(false, OVERRIDE, root0, 1, 0, 0, 0);
const dAppoint = digestAppoint({ chainId, contract: OVERRIDE, signerId, clerkPk: clerk.publicKey, until: clerkUntil, maxDocuments: 2, nonce: 1 });
const dClerkSeal = digestSeal(false, OVERRIDE, rootClerk, 1, 1, 0, 2);
const dDismiss = digestDismiss({ chainId, contract: OVERRIDE, signerId, clerkPk: clerk.publicKey, nonce: 3 });
const dClerkAfter = digestSeal(false, OVERRIDE, rootClerk, 1, 1, 0, 4);
const dRotate = digestRotate({ chainId, contract: OVERRIDE, signerId, newDailyPk: daily2.publicKey, epoch: 0 });
const dOldKey = digestSeal(false, OVERRIDE, rootOld, 1, 1, 0, 4);
const dNewKey = digestSeal(false, OVERRIDE, rootNew, 1, 1, 0, 4);
const dLife = digestSeal(true, OVERRIDE, rootLife, 1, 0, 0, 5);
const dRevoke = digestRevoke({ chainId, contract: OVERRIDE, sealId: 1, reasonHash: revokeReason, nonce: 6 });
const dBind = digestBind({ chainId, contract: OVERRIDE, signerId, to: bindTo, nonce: 7 });
const dBatch = digestSeal(false, OVERRIDE, rootBatch, 3, 2, 0, 8);
const dReplay = digestSeal(false, OVERRIDE, rootReplay, 1, 0, 0, 9);
const dNext = digestSeal(false, OVERRIDE, rootReplay, 1, 0, 0, 10);
const dWrongChain = digestSeal(false, OVERRIDE, rootReplay, 1, 0, 0, 10, 1n);
const dWrongContract = digestSeal(false, OTHER_ADDR, rootReplay, 1, 0, 0, 10);
const dClerkBatch = digestSeal(false, OVERRIDE, rootBatch, 3, 2, 0, 3);
const dLifeAlone = digestRevoke({ chainId, contract: OVERRIDE, sealId: 4, reasonHash: revokeReason, nonce: 10 });
const dLifeBoth = digestRevoke({ chainId, contract: OVERRIDE, sealId: 4, reasonHash: revokeReason, nonce: 10, forLife: true });
const forgedSig = signML(daily2, dNext);
forgedSig[100] ^= 1;

const types = [
  'bytes', 'bytes32', 'bytes', 'bytes32', 'bytes', 'bytes', 'uint64', 'uint32', 'bytes', 'bytes32', 'bytes', 'bytes',
  'bytes', 'bytes', 'bytes', 'bytes32', 'bytes', 'bytes32', 'bytes', 'bytes32', 'bytes', 'bytes', 'bytes32', 'bytes',
  'address', 'bytes', 'bytes32', 'bytes', 'bytes', 'bytes', 'bytes', 'bytes32', 'bytes', 'bytes32', 'bytes32', 'bytes32',
  'bytes', 'bytes', 'bytes', 'bytes',
];
const values = [
  daily1.publicKey, paperPk, signML(daily1, dEnroll), root0, signML(daily1, dSeal0),
  clerk.publicKey, clerkUntil, 2, signML(daily1, dAppoint), rootClerk, signML(clerk, dClerkSeal),
  signML(daily1, dDismiss), signML(clerk, dClerkAfter), daily2.publicKey, signSLH(dRotate),
  rootOld, signML(daily1, dOldKey), rootNew, signML(daily2, dNewKey),
  rootLife, signML(daily2, dLife), signSLH(dLife), revokeReason, signML(daily2, dRevoke),
  bindTo, signML(daily2, dBind), rootReplay, signML(daily2, dReplay), forgedSig,
  signML(daily2, dWrongChain), signML(daily2, dWrongContract), rootBatch, signML(daily2, dBatch),
  leaf0, leaf1, leaf2,
  signML(clerk, dClerkBatch), signML(daily2, dLifeAlone), signML(daily2, dLifeBoth), signSLH(dLifeBoth),
];
if (types.length !== values.length) throw new Error('type/value length');

const selector = keccak_256(utf8Encode(`prove((${types.join(',')}))`)).slice(0, 4);
// One struct argument that contains dynamic fields is itself dynamic: an outer offset word comes first.
const calldata = bytesToHex(concatBytes(selector, word(32), encodeAbi(types, values)));

const artifact = JSON.parse(readFileSync(new URL('../build/MainnetProof.sol/MainnetProof.json', import.meta.url)));
const code = artifact.deployedBytecode.object;

const t0 = Date.now();
let result;
try {
  const params = [{ to: OVERRIDE, data: calldata }, 'latest'];
  if (!process.env.UNTIL_NO_OVERRIDE) params.push({ [OVERRIDE]: { code } });
  if (process.env.UNTIL_ETCH_CODE) await rpc('anvil_setCode', [OVERRIDE, code]);
  result = await rpc('eth_call', params);
} catch (e) { console.error('revert data:', e.data); const { writeFileSync } = await import('node:fs'); writeFileSync('/tmp/cd.txt', calldata); throw e; }
console.log(`eth_call with state override: ${Date.now() - t0} ms, ${(result.length - 2) / 2} bytes back`);

const raw = hexToBytes(result);
const offset = Number(BigInt('0x' + Buffer.from(raw.slice(0, 32)).toString('hex')));
const len = Number(BigInt('0x' + Buffer.from(raw.slice(offset, offset + 32)).toString('hex')));
const words = [];
for (let i = 0; i < len; i++) {
  words.push('0x' + Buffer.from(raw.slice(offset + 32 + i * 32, offset + 64 + i * 32)).toString('hex'));
}
const names = [
  'signerId', 'sealId1', 'stateGood', 'stateWrongLeaf', 'stateUnknown', 'sealIdClerk',
  'clerkRefusedAfterDismiss', 'oldKeyRefusedAfterRotate', 'sealIdNewKey', 'lifeSealId', 'lifeState',
  'stateRevoked', 'doubleRevokeRefused', 'tokenOwner', 'transferRefused', 'batchSealId',
  'batchGood0', 'batchGood2', 'batchWrongLeaf', 'batchNodeAsLeafRefused', 'gasEnroll',
  'gasSealSingle', 'gasSealBatch', 'gasSealForLife', 'gasRevoke', 'gasRotate', 'gasCheck',
  'replayRefused', 'enrollReplayRefused', 'forgedRefused', 'wrongChainRefused',
  'wrongContractRefused', 'batchLongPathRefused', 'lifeByClerkRefused', 'tokenLocked',
  'tokenUriBytes', 'revokeReasonOnChain', 'revokedAt', 'replaySealId', 'totalSeals',
  'clerkBatchWhy', 'lifeRevokeAloneWhy', 'lifeStillGood', 'lifeRevokedByBoth',
];
const row = Object.fromEntries(names.map((n, i) => [n, words[i]]));
const hexOf = (w) => '0x' + w.slice(-40);
row.tokenOwner = hexOf(row.tokenOwner);
const dec = (w) => Number(BigInt(w));
const checks = {
  signerIdMatch: row.signerId === bytesToHex(signerId),
  good: dec(row.stateGood) === 1,
  wrongLeafIs4: dec(row.stateWrongLeaf) === 4,
  unknownIs0: dec(row.stateUnknown) === 0,
  clerkRefused: dec(row.clerkRefusedAfterDismiss) === 1,
  oldKeyRefused: dec(row.oldKeyRefusedAfterRotate) === 1,
  lifeGood: dec(row.lifeState) === 1,
  revokedIs2: dec(row.stateRevoked) === 2,
  doubleRevokeRefused: dec(row.doubleRevokeRefused) === 1,
  ownerBound: row.tokenOwner.toLowerCase() === bindTo.toLowerCase(),
  transferRefused: dec(row.transferRefused) === 1,
  batchPath0: dec(row.batchGood0) === 1,
  batchPath2: dec(row.batchGood2) === 1,
  batchWrong: dec(row.batchWrongLeaf) === 4,
  nodeAsLeafRefused: dec(row.batchNodeAsLeafRefused) === 4,
  longPathRefused: dec(row.batchLongPathRefused) === 4,
  replayRefused: dec(row.replayRefused) === 1,
  enrollReplayRefused: dec(row.enrollReplayRefused) === 1,
  forgedRefused: dec(row.forgedRefused) === 1,
  wrongChainRefused: dec(row.wrongChainRefused) === 1,
  wrongContractRefused: dec(row.wrongContractRefused) === 1,
  lifeByClerkRefused: dec(row.lifeByClerkRefused) === 1,
  tokenLocked: dec(row.tokenLocked) === 1,
  tokenUri: dec(row.tokenUriBytes) > 60,
  reasonStored: row.revokeReasonOnChain === bytesToHex(revokeReason),
  revokedAt: dec(row.revokedAt) > 0,
  totalSeals: dec(row.totalSeals) === 6,
  clerkBatchOverLimitRefused: row.clerkBatchWhy === bytesToHex(k('clerk limit')),
  lifeRevokeByDailyAloneRefused: row.lifeRevokeAloneWhy === bytesToHex(k('for life needs paper')) && dec(row.lifeStillGood) === 1,
  lifeRevokedByBothKeys: dec(row.lifeRevokedByBoth) === 2,
};
console.log('\nX Layer mainnet ' + chainId + ', block ' + Number(block.number) + ', timestamp ' + now);
console.log('override address ' + OVERRIDE + ', contract code ' + code.length / 2 + ' bytes, not deployed');
for (const [name, pass] of Object.entries(checks)) console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`);
console.log('\nGas (measured inside the call, real precompiles):');
const gas = {
  enroll: dec(row.gasEnroll),
  sealSingle: dec(row.gasSealSingle),
  sealBatch: dec(row.gasSealBatch),
  sealForLife: dec(row.gasSealForLife),
  revoke: dec(row.gasRevoke),
  rotate: dec(row.gasRotate),
  check: dec(row.gasCheck),
};
for (const [name, g] of Object.entries(gas)) console.log(String(g).padStart(9), name);
const failed = Object.entries(checks).filter(([, p]) => !p).map(([n]) => n);
if (failed.length) {
  console.error('\nFAILED: ' + failed.join(', '));
  process.exit(1);
}
console.log('\nAll ' + Object.keys(checks).length + ' checks passed against the real built-in checks.');
