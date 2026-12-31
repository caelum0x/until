// Files, keys, arguments, the chain and the relay for the command line.
import { readFileSync, writeFileSync, mkdirSync, statSync, readdirSync, existsSync, chmodSync } from 'node:fs';
import { join, relative, basename, dirname, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { importSigner, exportSigner, encodeCall, DEFAULT_RPC, TESTNET_RPC } from '../lib/src/index.mjs';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, hexToBytes } from '../lib/src/bytes.mjs';

export class CliError extends Error {}

export function homeDir() {
  return process.env.UNTIL_HOME || join(homedir(), '.until');
}

export function signerPath(flag) {
  return flag || process.env.UNTIL_SIGNER || join(homeDir(), 'signer.json');
}

// A full signer file has the 24 words; a clerk file has only a daily key and the office's paper key.
export function parseSignerText(text) {
  const data = JSON.parse(text);
  if (data.words) return importSigner(data);
  if (typeof data.dailySecretKey === 'string' && data.signerId) {
    const sk = hexToBytes(data.dailySecretKey);
    const publicKey = ml_dsa65.getPublicKey(sk);
    const signer = { daily: { publicKey, secretKey: sk }, paper: null, words: null, signerId: data.signerId, name: data.name || undefined };
    if (data.paperPk) signer.paper = { publicKey: hexToBytes(data.paperPk, 32) };
    if (data.clerkPk || data.publicKey) signer.clerkPk = data.publicKey || data.clerkPk;
    return signer;
  }
  throw new CliError('this key file has neither 24 words nor a daily secret key');
}

export function loadSigner(path) {
  if (!existsSync(path)) throw new CliError(`no signer file at ${path}; create one with: until keys`);
  return parseSignerText(readFileSync(path, 'utf8'));
}

export function saveSecure(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* windows */ }
}

export function writeSigner(path, signer) {
  saveSecure(path, exportSigner(signer));
}

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      let key = a.slice(2);
      let value;
      const eq = key.indexOf('=');
      if (eq >= 0) {
        value = key.slice(eq + 1);
        key = key.slice(0, eq);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        value = argv[++i];
      } else {
        value = true;
      }
      flags[key] = value;
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

export function requireFlag(flags, name, hint) {
  const v = flags[name];
  if (v === undefined || v === true || v === '') throw new CliError(`--${name} is required${hint ? ': ' + hint : ''}`);
  return String(v);
}

export function rpcFor(chainId, rpcFlag) {
  if (rpcFlag && rpcFlag !== true) return String(rpcFlag);
  if (process.env.UNTIL_RPC_URL) return process.env.UNTIL_RPC_URL;
  if (Number(chainId) === 1952) return TESTNET_RPC;
  return DEFAULT_RPC;
}

export async function rpcCall(rpcUrl, method, params) {
  let res;
  try {
    res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  } catch (err) {
    throw new CliError(`cannot reach ${rpcUrl}: ${err.message}`);
  }
  const json = await res.json();
  if (json.error) throw new CliError(`${method}: ${json.error.message || 'error'}`);
  return json.result;
}

export function wordsOf(hex) {
  const raw = hexToBytes(hex);
  const out = [];
  for (let i = 0; i + 32 <= raw.length; i += 32) out.push(BigInt('0x' + Buffer.from(raw.slice(i, i + 32)).toString('hex')));
  return out;
}

export async function readSignerState(rpcUrl, contract, signerId) {
  const data = encodeCall('signerInfo', { signerId });
  const hex = await rpcCall(rpcUrl, 'eth_call', [{ to: contract, data }, 'latest']);
  const w = wordsOf(hex);
  if (w.length < 6) throw new CliError('could not read signerInfo from the chain: is the contract address right?');
  return {
    dailyPkHash: '0x' + w[0].toString(16).padStart(64, '0'),
    paperPk: '0x' + w[1].toString(16).padStart(64, '0'),
    enrolledAt: Number(w[2]),
    nonce: w[3],
    sealsMade: Number(w[4]),
    epoch: Number(w[5]),
  };
}

export async function readBlockHash(rpcUrl, blockNumber) {
  const hex = await rpcCall(rpcUrl, 'eth_getBlockByNumber', ['0x' + Number(blockNumber).toString(16), false]);
  if (!hex || !hex.hash) throw new CliError(`block ${blockNumber} not found on ${rpcUrl}`);
  return hex.hash;
}

export async function waitForRelayTx(relay, call, timeoutMs = 60000) {
  const base = String(relay).replace(/\/$/, '');
  let body = null;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const res = await fetch(base + '/v1/send', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(call),
    }).catch((err) => { throw new CliError(`cannot reach relay ${base}: ${err.message}`); });
    body = await res.json();
    if (res.status !== 200) throw new CliError(`relay refused: ${body.error || res.status}`);
    if (body.tx) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!body || !body.tx) throw new CliError('relay queued the call but sent no transaction yet');
  while (Date.now() - t0 < timeoutMs) {
    const res = await fetch(`${base}/v1/tx/${body.tx}`);
    const tx = await res.json();
    if (tx.state === 'confirmed' || tx.state === 'failed') {
      if (tx.state === 'failed') throw new CliError(`transaction ${body.tx} failed: ${tx.error || 'reverted'}`);
      return { tx: body.tx, sealId: tx.sealId, block: tx.block, state: tx.state };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new CliError(`transaction ${body.tx} is still pending; check GET /v1/tx/${body.tx}`);
}

export async function relayStatus(relay) {
  const base = String(relay).replace(/\/$/, '');
  const res = await fetch(base + '/v1/health').catch((err) => { throw new CliError(`cannot reach relay ${base}: ${err.message}`); });
  return res.json();
}

// Every file in a folder, recursively, in one order that every machine agrees on.
export function listFiles(folder, skip = new Set()) {
  const root = resolve(folder);
  const out = [];
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        if (e.name.endsWith('.until')) continue;
        if (e.name === 'until.seal.json') continue;
        if (skip.has(e.name)) continue;
        out.push(full);
      }
    }
  };
  walk(root);
  return out;
}

export function relPath(root, file) {
  return relative(resolve(root), resolve(file)).split(sep).join('/');
}
