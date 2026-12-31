// until keys, until sign <folder>, until check <file|folder>
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  newSigner, exportSigner, restoreFromWords, importSigner, sealMany, verify, verifyOnChain,
  applyReceipt, prepareEnroll, bytesToHex, utf8Encode,
  samplePlan, sampleSeed, sampleIndices, chanceSentence, DEFAULT_CHAIN_ID,
  SLH_PK_LEN, keyHash,
} from '../lib/src/index.mjs';
import {
  CliError, homeDir, signerPath, loadSigner, writeSigner, saveSecure, parseArgs,
  requireFlag, rpcFor, rpcCall, readSignerState, readBlockHash, waitForRelayTx, listFiles, relPath,
} from './io.mjs';

export function cmdKeys(argv) {
  const { flags } = parseArgs(argv);
  const file = signerPath(flags.file);
  if (flags.show) {
    const s = loadSigner(file);
    console.log(`signer   ${s.name || '(no name)'}`);
    console.log(`signerId ${s.signerId}`);
    console.log(`daily    ML-DSA-65 ${bytesToHex(s.daily.publicKey)}`);
    console.log(`paper    ${s.paper ? 'SLH-DSA-SHA2-128s ' + bytesToHex(s.paper.publicKey) : '(none: clerk key)'}`);
    console.log(`file     ${file}`);
    return;
  }
  if (flags.restore) {
    const words = String(flags.restore);
    if (flags['daily-key']) {
      const dailyHex = readMaybeFile(String(flags['daily-key']));
      const s = restoreFromWords(words, dailyHex.trim());
      if (flags.name) s.name = String(flags.name);
      writeSigner(file, s);
      console.log(`restored signer ${s.signerId}`);
      console.log(`file     ${file}`);
      return;
    }
    const paper = restoreFromWords(words);
    const paperFile = flags.file ? String(flags.file) : join(homeDir(), 'paper.json');
    saveSecure(paperFile, JSON.stringify({ v: 1, words, paperPk: bytesToHex(paper.paper.publicKey), signerId: flags['signer-id'] || null }, null, 2) + '\n');
    console.log('the 24 words are valid and restore the paper key');
    console.log(`paper    ${bytesToHex(paper.paper.publicKey)}`);
    console.log(`file     ${paperFile}`);
    console.log('use it with: until office rotate --paper ' + paperFile + (flags['signer-id'] ? '' : ' --signer-id <signerId>'));
    return;
  }
  if (existsSync(file) && !flags.force) {
    throw new CliError(`a signer file already exists at ${file}; use --show, --restore, or --force to replace it`);
  }
  const signer = newSigner(flags.name ? String(flags.name) : undefined);
  writeSigner(file, signer);
  console.log('A new UNTIL signer was made.');
  console.log(`signerId ${signer.signerId}`);
  console.log(`daily    ML-DSA-65 public key ${bytesToHex(signer.daily.publicKey)}`);
  console.log(`paper    SLH-DSA-SHA2-128s public key ${bytesToHex(signer.paper.publicKey)}`);
  console.log('');
  console.log('Your paper key, 24 words. Write them on paper and keep them apart from this computer.');
  console.log('They are the only way to replace a lost daily key, and they sign seals for life.');
  console.log('');
  console.log('  ' + signer.words);
  console.log('');
  console.log(`Daily key file (keep private): ${file}`);
}

function readMaybeFile(value) {
  if (/^0x[0-9a-fA-F]{64,}$/.test(value)) return value;
  if (existsSync(value)) return readFileSync(value, 'utf8');
  throw new CliError(`not a hex key or an existing file: ${value}`);
}

async function readFolderDocs(folder, quiet) {
  const files = listFiles(folder);
  if (files.length === 0) throw new CliError(`no files to sign in ${folder}`);
  let at = 0;
  const docs = [];
  for (const full of files) {
    docs.push({ full, rel: relPath(folder, full), bytes: new Uint8Array(readFileSync(full)) });
  }
  const iterable = (async function* () {
    for (const d of docs) {
      at++;
      if (!quiet && at % 500 === 0) process.stderr.write(`  hashed ${at} of ${docs.length} files\n`);
      yield { name: d.rel, bytes: d.bytes };
    }
  })();
  return { files, docs, iterable };
}

export async function cmdSign(argv) {
  const { positionals, flags } = parseArgs(argv);
  const folder = positionals[0];
  if (!folder) throw new CliError('until sign <folder>');
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new CliError(`not a folder: ${folder}`);
  const contract = String(flags.contract || process.env.UNTIL_CONTRACT || '');
  if (!/^0x[0-9a-fA-F]{40}$/.test(contract)) throw new CliError('--contract 0x... is required (or set UNTIL_CONTRACT)');
  const chainId = Number(flags['chain-id'] || DEFAULT_CHAIN_ID);
  const rpcUrl = rpcFor(chainId, flags.rpc);
  const relay = flags.relay || process.env.UNTIL_RELAY;
  const signer = loadSigner(signerPath(flags.signer));
  const forLife = !!flags['for-life'];
  const validUntil = flags['valid-until'] ? Number(flags['valid-until']) : 0;
  if (flags.kind !== undefined && Number(flags.kind) > 2) throw new CliError('--kind is 0 letter, 1 document, 2 batch');

  let effectiveSigner = signer;
  let becauseClause = undefined;

  if (flags.appointment) {
    const appt = JSON.parse(readFileSync(String(flags.appointment), 'utf8'));
    if (appt.v !== 1) throw new CliError('invalid appointment file version');
    effectiveSigner = {
      signerId: appt.signerId,
      daily: signer.daily,
      paper: signer.paper ? { ...signer.paper, publicKey: hexToBytes(appt.officePaperPk, SLH_PK_LEN) } : undefined,
      name: signer.name,
      first: appt.first,
    };
    becauseClause = [{
      is: 'appointed',
      clerkPk: appt.clerkPk,
      until: appt.until,
      maxDocuments: appt.maxDocuments,
      nonce: appt.nonce,
      dailyPk: appt.officeDailyPk,
      dailySig: appt.officeDailySig,
    }];
  }

  // Enroll first if the chain says this signer is not there yet.
  let state = null;
  try {
    state = await readSignerState(rpcUrl, contract, effectiveSigner.signerId);
  } catch (err) {
    if (!flags.nonce) throw new CliError(`cannot read the signer from the chain (${err.message}); pass --nonce to sign offline`);
  }
  if (state && state.enrolledAt === 0) {
    if (!relay) throw new CliError('this signer is not enrolled yet; pass --relay <url> so it can be enrolled first, or enroll it with the relay');
    process.stderr.write('enrolling signer...\n');
    const enr = prepareEnroll(effectiveSigner, { chainId, contract });
    await waitForRelayTx(relay, enr.call);
    state = await readSignerState(rpcUrl, contract, effectiveSigner.signerId);
    if (state.enrolledAt === 0) throw new CliError('enroll transaction confirmed but the signer is still not on chain');
  }
  const nonce = flags.nonce !== undefined ? BigInt(String(flags.nonce)) : state ? state.nonce : 0n;
  if (!relay && flags.nonce === undefined && !state) throw new CliError('--nonce is required offline');

  const { files, docs, iterable } = await readFolderDocs(folder, flags.quiet);
  process.stderr.write(`signing ${files.length} file${files.length === 1 ? '' : 's'} from ${folder}\n`);
  const batch = await sealMany(effectiveSigner, iterable, {
    contract, chainId, nonce, validUntil, forLife,
    kind: flags.kind !== undefined ? Number(flags.kind) : undefined,
    name: effectiveSigner.name, signerName: effectiveSigner.name,
    because: becauseClause,
  });
  // ...

  let receiptInfo = null;
  if (relay) {
    process.stderr.write('sending the seal to the relay...\n');
    const got = await waitForRelayTx(relay, batch.call);
    let time = Math.floor(Date.now() / 1000);
    try {
      const block = await rpcCall(rpcUrl, 'eth_getBlockByNumber', ['0x' + Number(got.block).toString(16), false]);
      if (block && block.timestamp) time = Number(BigInt(block.timestamp));
    } catch { /* keep wall clock */ }
    receiptInfo = { id: got.sealId, tx: got.tx, block: got.block, time };
    process.stderr.write(`sealed on chain: id ${got.sealId}, block ${got.block}, tx ${got.tx}\n`);
  }

  let written = 0;
  for (let i = 0; i < docs.length; i++) {
    let proof = batch.proofFor(i);
    if (receiptInfo) proof = applyReceipt(proof, receiptInfo);
    writeFileSync(docs[i].full + '.until', JSON.stringify(proof, null, 2) + '\n');
    written++;
  }
  const manifest = {
    v: 1,
    root: batch.root,
    count: batch.count,
    kind: batch.kind,
    forLife: batch.seal.forLife,
    validUntil: batch.seal.validUntil,
    nonce: batch.seal.nonce,
    signature: batch.signature,
    signer: { id: signer.signerId, dailyPk: bytesToHex(signer.daily.publicKey), paperPk: bytesToHex(signer.paper.publicKey), name: signer.name || '' },
    chain: { id: chainId, contract, tx: receiptInfo ? receiptInfo.tx : null, block: receiptInfo ? receiptInfo.block : null, time: receiptInfo ? receiptInfo.time : null },
    call: batch.call,
  };
  writeFileSync(join(folder, 'until.seal.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`sealed ${batch.count} file${batch.count === 1 ? '' : 's'}`);
  console.log(`root     ${batch.root}`);
  console.log(`kind     ${['letter', 'document', 'batch'][batch.kind]}${batch.seal.forLife ? ', for life' : ''}`);
  console.log(`proofs   ${written} .until files beside the documents, and until.seal.json`);
  console.log(`chain    ${receiptInfo ? 'seal ' + receiptInfo.id + ' in block ' + receiptInfo.block + ', tx ' + receiptInfo.tx : 'signed offline, not on chain yet'}`);
}

function walkProofs(folder) {
  const out = [];
  const root = resolve(folder);
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith('.')) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && e.name.endsWith('.until')) out.push(full);
    }
  };
  walk(root);
  return out;
}

export async function cmdCheck(argv) {
  const { positionals, flags } = parseArgs(argv);
  const target = positionals[0];
  const proofArg = positionals[1];
  if (!target) throw new CliError('until check <file> <proof>  or  until check <folder> [--sure 99 --share 0.1]');
  if (proofArg) return checkOne(target, proofArg, flags);
  if (!existsSync(target)) throw new CliError(`not found: ${target}`);
  if (statSync(target).isFile()) throw new CliError('give the proof file too: until check <file> <proof>');
  return checkFolder(target, flags);
}

async function checkOne(file, proofPath, flags) {
  if (!existsSync(file)) throw new CliError(`not found: ${file}`);
  if (!existsSync(proofPath)) throw new CliError(`not found: ${proofPath}`);
  const proof = JSON.parse(readFileSync(proofPath, 'utf8'));
  const bytes = new Uint8Array(readFileSync(file));
  const res = verify(proof, bytes);
  printVerdict(res, proof);
  if (flags['on-chain'] || (flags.rpc && proof.seal && proof.seal.id !== null && proof.seal.id !== undefined)) {
    const rpcUrl = rpcFor(proof.chain.id, flags.rpc);
    const chain = await verifyOnChain(proof, rpcUrl);
    console.log(`chain    ${chain.stateName}${chain.reasons.length ? ' - ' + chain.reasons.join('; ') : ''}`);
    if (!chain.ok) process.exitCode = 1;
  }
  if (!res.ok) process.exitCode = 1;
}

function printVerdict(res, proof) {
  if (res.ok) {
    console.log('GOOD     this document matches this proof');
  } else {
    console.log('NOT GOOD');
    for (const r of res.reasons) console.log('  - ' + r);
  }
  if (proof) {
    const s = proof.seal || {};
    console.log(`document ${proof.document && proof.document.name} ${proof.document && proof.document.bytes} bytes`);
    console.log(`sha256   ${proof.document && proof.document.sha256}`);
    console.log(`seal     ${s.id === null || s.id === undefined ? 'not on chain yet' : 'id ' + s.id}, ${s.count} document(s), ${s.forLife ? 'for life' : s.validUntil ? 'until ' + new Date(s.validUntil * 1000).toISOString().slice(0, 10) : 'no expiry'}`);
    console.log(`signer   ${proof.signer && proof.signer.name ? proof.signer.name + ' ' : ''}${proof.signer && proof.signer.id}`);
    console.log(`chain    ${proof.chain && proof.chain.id} ${proof.chain && proof.chain.contract}`);
  }
}

async function checkFolder(folder, flags) {
  const proofPaths = walkProofs(folder);
  if (proofPaths.length === 0) throw new CliError(`no .until proofs in ${folder}`);
  const entries = proofPaths.map((pp) => ({
    proofPath: pp,
    docPath: pp.slice(0, -'.until'.length),
    rel: relPath(folder, pp.slice(0, -'.until'.length)),
  })).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const sampling = flags.sure !== undefined || flags.share !== undefined;
  if (!sampling) {
    let ok = 0;
    const failures = [];
    for (const e of entries) {
      if (!existsSync(e.docPath)) { failures.push(`${e.rel}: document missing`); continue; }
      const proof = JSON.parse(readFileSync(e.proofPath, 'utf8'));
      const res = verify(proof, new Uint8Array(readFileSync(e.docPath)));
      if (res.ok) ok++;
      else failures.push(`${e.rel}: ${res.reasons.join('; ')}`);
    }
    console.log(`checked all ${entries.length} files: ${ok} good, ${failures.length} failed`);
    for (const f of failures) console.log('  - ' + f);
    if (failures.length) process.exitCode = 1;
    return;
  }

  const surePct = Number(flags.sure !== undefined ? flags.sure : 99);
  const sharePct = Number(flags.share !== undefined ? flags.share : 0.1);
  const proofs = entries.map((e) => JSON.parse(readFileSync(e.proofPath, 'utf8')));
  const first = proofs[0];
  for (let i = 1; i < proofs.length; i++) {
    const p = proofs[i];
    if (p.seal.root !== first.seal.root || p.signer.id !== first.signer.id || p.seal.count !== first.seal.count) {
      throw new CliError(`the proofs in ${folder} are not one batch seal (${entries[i].rel} differs)`);
    }
  }
  const total = Number(first.seal.count);
  if (entries.length !== total) {
    throw new CliError(`the seal holds ${total} files but the folder has ${entries.length} proofs; sampling needs the whole folder`);
  }
  let blockHash = flags['block-hash'] ? String(flags['block-hash']) : null;
  if (!blockHash) {
    if (first.chain.block === null || first.chain.block === undefined) {
      throw new CliError('the seal is not on chain yet, so there is no block hash; pass --block-hash 0x... or submit it first');
    }
    blockHash = await readBlockHash(rpcFor(first.chain.id, flags.rpc), first.chain.block);
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(blockHash)) throw new CliError('--block-hash must be 0x followed by 64 hex characters');
  const plan = samplePlan({ files: total, surePct, sharePct });
  const seed = sampleSeed(first.seal.root, blockHash);
  const indices = sampleIndices(total, plan.n, seed);
  let ok = 0;
  const failures = [];
  for (const idx of indices) {
    const e = entries[idx];
    if (!existsSync(e.docPath)) { failures.push(`${e.rel}: document missing`); continue; }
    const res = verify(proofs[idx], new Uint8Array(readFileSync(e.docPath)));
    if (res.ok) ok++;
    else failures.push(`${e.rel}: ${res.reasons.join('; ')}`);
    if (flags['on-chain']) {
      const chain = await verifyOnChain(proofs[idx], rpcFor(first.chain.id, flags.rpc));
      if (!chain.ok) failures.push(`${e.rel}: chain says ${chain.stateName} (${chain.reasons.join('; ')})`);
    }
  }
  console.log(`sampled ${plan.n} of ${total} files (${plan.method === 'exact' ? 'exact hypergeometric' : 'closed form'})`);
  console.log(chanceSentence(sharePct, surePct));
  console.log(`seed     ${seed}`);
  console.log(`block    ${blockHash}`);
  console.log(`result   ${ok}/${indices.length} good, ${failures.length} failed`);
  for (const f of failures) console.log('  - ' + f);
  if (failures.length) process.exitCode = 1;
}
