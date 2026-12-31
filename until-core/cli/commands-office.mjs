// until office add-clerk | dismiss-clerk | rotate | revoke | bind
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  importSigner, restoreFromWords, prepareAppoint, prepareDismiss, prepareRotate, prepareRevoke, prepareBind,
  newDailyKey, bytesToHex, utf8Encode, DEFAULT_CHAIN_ID, keyHash,
} from '../lib/src/index.mjs';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  CliError, homeDir, signerPath, loadSigner, parseSignerText, writeSigner, saveSecure, parseArgs,
  rpcFor, readSignerState, waitForRelayTx,
} from './io.mjs';

function common(flags, required = ['contract', 'relay']) {
  for (const name of required) {
    if (!flags[name] && !process.env[name === 'relay' ? 'UNTIL_RELAY' : 'UNTIL_' + name.toUpperCase()]) {
      throw new CliError(`--${name} is required (or set UNTIL_${name.toUpperCase()})`);
    }
  }
  const contract = String(flags.contract || process.env.UNTIL_CONTRACT);
  if (!/^0x[0-9a-fA-F]{40}$/.test(contract)) throw new CliError('--contract must be a 0x address');
  const chainId = Number(flags['chain-id'] || DEFAULT_CHAIN_ID);
  const rpcUrl = rpcFor(chainId, flags.rpc);
  const relay = flags.relay || process.env.UNTIL_RELAY;
  return { contract, chainId, rpcUrl, relay };
}

function loadOffice(flags) {
  const file = signerPath(flags.signer);
  const signer = loadSigner(file);
  return { file, signer };
}

function clerkPublicKey(value) {
  if (!value) throw new CliError('give a clerk public key (0x...) or --clerk <name> or --clerk-file <file>');
  if (/^0x[0-9a-fA-F]+$/.test(value) && value.length > 100) return value;
  if (existsSync(value)) {
    const data = JSON.parse(readFileSync(value, 'utf8'));
    if (data.publicKey) return data.publicKey;
    if (data.clerkPk) return data.clerkPk;
    if (data.dailySecretKey) return bytesToHex(parseSignerText(readFileSync(value, 'utf8')).daily.publicKey);
  }
  const byName = join(homeDir(), `clerk-${value}.json`);
  if (existsSync(byName)) {
    const data = JSON.parse(readFileSync(byName, 'utf8'));
    if (data.publicKey) return data.publicKey;
  }
  throw new CliError(`no clerk key found for: ${value}`);
}

async function currentNonce(flags, ctx, signer) {
  if (flags.nonce !== undefined) return BigInt(String(flags.nonce));
  const state = await readSignerState(ctx.rpcUrl, ctx.contract, signer.signerId);
  if (state.enrolledAt === 0) throw new CliError('this signer is not enrolled on chain');
  return state.nonce;
}

export async function cmdOffice(argv) {
  const { positionals, flags } = parseArgs(argv);
  const sub = positionals[0];
  if (!sub) throw new CliError('until office add-clerk | dismiss-clerk | rotate | revoke | bind');

  if (sub === 'add-clerk') {
    const ctx = common(flags);
    const { signer } = loadOffice(flags);
    let clerkFile = null;
    let clerkPkHex;
    let clerkName = flags.name ? String(flags.name) : 'clerk';
    let clerkSigner = null;
    if (flags['clerk-file']) {
      const raw = readFileSync(String(flags['clerk-file']), 'utf8');
      clerkSigner = parseSignerText(raw);
      clerkFile = String(flags['clerk-file']);
      clerkPkHex = bytesToHex(clerkSigner.daily.publicKey);
      clerkName = clerkSigner.name || clerkName;
    } else if (flags['clerk-key']) {
      clerkPkHex = clerkPublicKey(String(flags['clerk-key']));
    } else {
      const daily = newDailyKey();
      clerkSigner = { daily, signerId: signer.signerId };
      clerkFile = join(homeDir(), `clerk-${clerkName}.json`);
      saveSecure(clerkFile, JSON.stringify({ v: 1, name: clerkName, signerId: signer.signerId, dailySecretKey: bytesToHex(daily.secretKey), publicKey: bytesToHex(daily.publicKey), paperPk: bytesToHex(signer.paper.publicKey) }, null, 2) + '\n');
      clerkPkHex = bytesToHex(daily.publicKey);
    }
    const days = flags['until-days'] !== undefined ? Number(flags['until-days']) : 30;
    const hours = flags['until-hours'] !== undefined ? Number(flags['until-hours']) : 0;
    const until = Math.floor(Date.now() / 1000) + Math.round(days * 86400 + hours * 3600);
    const maxDocuments = Number(flags['max-documents'] || 1000);
    if (!(until > Math.floor(Date.now() / 1000))) throw new CliError('--until-days must be positive');
    if (!(maxDocuments >= 1)) throw new CliError('--max-documents must be at least 1');
    const nonce = await currentNonce(flags, ctx, signer);
    const prep = prepareAppoint(signer, { clerkPk: clerkPkHex, until, maxDocuments, nonce, chainId: ctx.chainId, contract: ctx.contract });
    const got = await waitForRelayTx(ctx.relay, prep.call);
    console.log(`clerk appointed for ${signer.name || signer.signerId}`);
    console.log(`clerk    ${clerkName} ${clerkPkHex.slice(0, 30)}...`);
    console.log(`keys     ${clerkFile || '(external key)'}`);
    console.log(`until    ${new Date(until * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    console.log(`limit    ${maxDocuments} documents (a batch of n uses n)`);
    console.log(`tx       ${got.tx} block ${got.block}`);

    // IMPORTANT: write appointment for sign --appointment usage
    const appointmentFileName = `appointment-${clerkName.replace(/[^a-z0-9]/gi, '-')}-${signer.signerId.slice(2, 10)}.json`;
    const appointmentFile = join(homeDir(), appointmentFileName);
    writeFileSync(appointmentFile, JSON.stringify({
      v: 1,
      signerId: signer.signerId,
      clerkPk: clerkPkHex,
      until,
      maxDocuments,
      nonce,
      officeDailyPk: bytesToHex(signer.daily.publicKey),
      officeDailySig: prep.dailySig,
      officePaperPk: bytesToHex(signer.paper.publicKey),
      first: keyHash(signer.daily.publicKey),
      chainId: ctx.chainId,
      contract: ctx.contract
    }, null, 2) + '\n');

    console.log(`appointment ${appointmentFile}`);
    if (clerkFile) console.log(`sign with it: until sign <folder> --signer ${clerkFile} --contract ${ctx.contract} --relay ${ctx.relay}`);
    return;
  }

  if (sub === 'dismiss-clerk') {
    const ctx = common(flags);
    const { signer } = loadOffice(flags);
    const clerkPkHex = clerkPublicKey(positionals[1] || flags.clerk);
    const nonce = await currentNonce(flags, ctx, signer);
    const prep = prepareDismiss(signer, { clerkPk: clerkPkHex, nonce, chainId: ctx.chainId, contract: ctx.contract });
    const got = await waitForRelayTx(ctx.relay, prep.call);
    console.log('clerk dismissed; its signatures are refused from the next block on');
    console.log(`tx       ${got.tx} block ${got.block}`);
    return;
  }

  if (sub === 'rotate') {
    const ctx = common(flags);
    let holder;
    let signerFile = null;
    let signerId = flags['signer-id'] ? String(flags['signer-id']) : null;
    if (flags.paper) {
      const data = JSON.parse(readFileSync(String(flags.paper), 'utf8'));
      holder = restoreFromWords(data.words);
      signerId = signerId || data.signerId;
    } else if (flags.words) {
      holder = restoreFromWords(String(flags.words));
    } else {
      signerFile = signerPath(flags.signer);
      const signer = loadSigner(signerFile);
      holder = signer;
      signerId = signerId || signer.signerId;
    }
    if (!signerId) throw new CliError('--signer-id is required when rotating from the 24 words');
    const state = await readSignerState(ctx.rpcUrl, ctx.contract, signerId);
    if (state.enrolledAt === 0) throw new CliError('unknown signer on this contract');
    const prep = prepareRotate(holder, { signerId, epoch: state.epoch, chainId: ctx.chainId, contract: ctx.contract });
    const got = await waitForRelayTx(ctx.relay, prep.call);
    if (signerFile) {
      const updated = { ...loadSigner(signerFile), daily: prep.newDaily };
      updated.signerId = signerId;
      writeSigner(signerFile, updated);
      console.log(`signer file updated with the new daily key: ${signerFile}`);
    } else if (prep.newDaily) {
      console.log('new daily secret key (save it somewhere safe):');
      console.log('  ' + bytesToHex(prep.newDaily.secretKey));
    }
    console.log(`daily key replaced; epoch is now ${state.epoch + 1}`);
    console.log(`new daily public key ${prep.newDailyPk}`);
    console.log(`tx       ${got.tx} block ${got.block}`);
    return;
  }

  if (sub === 'revoke') {
    const ctx = common(flags);
    const sealId = positionals[1];
    if (!sealId) throw new CliError('until office revoke <sealId> --reason "..." [--for-life]');
    const { signer } = loadOffice(flags);
    const forLife = !!flags['for-life'];
    let reasonHash;
    if (flags['reason-hash']) {
      if (!/^0x[0-9a-fA-F]{64}$/.test(String(flags['reason-hash']))) throw new CliError('--reason-hash must be 0x + 64 hex');
      reasonHash = String(flags['reason-hash']);
    } else {
      const reason = flags.reason ? String(flags.reason) : '';
      if (!reason) throw new CliError('give --reason "why" or --reason-hash 0x...');
      reasonHash = bytesToHex(keccak_256(utf8Encode(reason)));
    }
    if (forLife && !(signer.paper && signer.paper.secretKey)) {
      throw new CliError('a seal for life is taken back by both keys; the signer file must carry the paper key');
    }
    const nonce = await currentNonce(flags, ctx, signer);
    const prep = prepareRevoke(signer, { sealId, reasonHash, nonce, forLife, chainId: ctx.chainId, contract: ctx.contract });
    const got = await waitForRelayTx(ctx.relay, prep.call);
    console.log(`${forLife ? 'seal for life' : 'seal'} ${sealId} revoked${forLife ? ' by daily and paper keys' : ''}`);
    console.log(`reason   ${flags.reason ? flags.reason : reasonHash}`);
    console.log(`tx       ${got.tx} block ${got.block}`);
    return;
  }

  if (sub === 'bind') {
    const ctx = common(flags);
    const to = positionals[1];
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(to || ''))) throw new CliError('until office bind <address>');
    const { signer } = loadOffice(flags);
    const nonce = await currentNonce(flags, ctx, signer);
    const prep = prepareBind(signer, { to, nonce, chainId: ctx.chainId, contract: ctx.contract });
    const got = await waitForRelayTx(ctx.relay, prep.call);
    console.log(`soulbound token bound to ${to}`);
    console.log(`tx       ${got.tx} block ${got.block}`);
    return;
  }

  throw new CliError(`unknown office command: ${sub}`);
}
