// until share split/recover/verify and until heal shard/restore/verify
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  splitPaper, combinePaperShares, verifyShareSet,
  createShardObjects, restoreFromShardObjects, verifyShardSet,
  checkWords, bytesToHex, utf8Decode,
} from '../lib/src/index.mjs';
import { CliError, parseArgs, signerPath, loadSigner, saveSecure } from './io.mjs';

function requireNumber(flags, name, fallback) {
  const v = flags[name];
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new CliError(`--${name} must be a positive integer`);
  return n;
}

function readJsonFile(path) {
  if (!existsSync(path)) throw new CliError(`not found: ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new CliError(`not a JSON file: ${path} (${err.message})`);
  }
}

function sha256File(path) {
  return bytesToHex(sha256(new Uint8Array(readFileSync(path))));
}

function expandInputs(inputs, pattern) {
  const out = [];
  for (const inp of inputs) {
    if (!existsSync(inp)) throw new CliError(`not found: ${inp}`);
    if (statSync(inp).isDirectory()) {
      const files = readdirSync(inp).filter((n) => pattern.test(n)).sort();
      for (const n of files) out.push(join(inp, n));
    } else {
      out.push(inp);
    }
  }
  if (out.length === 0) throw new CliError('no matching files found');
  return out;
}

function writeManifest(dir, name, value) {
  const full = join(dir, name);
  saveSecure(full, JSON.stringify(value, null, 2) + '\n');
  return full;
}

export async function cmdShare(argv) {
  const { positionals, flags } = parseArgs(argv);
  const sub = positionals[0];
  if (!sub) throw new CliError('until share split | recover | verify');

  if (sub === 'split') {
    let words;
    if (flags.words) {
      words = String(flags.words);
    } else if (flags.signer || flags.file) {
      const file = flags.signer || flags.file;
      const s = loadSigner(String(file));
      if (!s.words) throw new CliError(`signer file ${file} has no 24-word paper key (a clerk key cannot be split)`);
      words = s.words;
    } else {
      const file = signerPath(flags.signer);
      const s = loadSigner(file);
      if (!s.words) throw new CliError(`signer file ${file} has no 24-word paper key`);
      words = s.words;
    }
    if (!checkWords(words)) throw new CliError('the 24 words do not pass the BIP-39 checksum');
    const shares = requireNumber(flags, 'shares', 5);
    const threshold = requireNumber(flags, 'threshold', 3);
    if (threshold > shares) throw new CliError('--threshold may not exceed --shares');
    if (shares > 255) throw new CliError('--shares may not exceed 255');
    const names = flags.names ? String(flags.names).split(',').map((s) => s.trim()).filter(Boolean) : [];
    const list = splitPaper(words, { shares, threshold, names });
    const outDir = String(flags.out || 'shares');
    mkdirSync(outDir, { recursive: true });
    const manifestFiles = [];
    for (const item of list) {
      const name = `share-${item.index}.json`;
      const full = join(outDir, name);
      saveSecure(full, JSON.stringify(item, null, 2) + '\n');
      manifestFiles.push({ index: item.index, name: item.name, file: name, sha256: sha256File(full) });
    }
    const manifestPath = writeManifest(outDir, 'share-manifest.json', {
      v: 1, type: 'until-paper-shares', threshold, shares, commit: list[0].commit, files: manifestFiles,
    });
    console.log(`split the paper key into ${shares} shares, any ${threshold} restore it`);
    console.log(`commit   ${list[0].commit}`);
    console.log(`folder   ${outDir}`);
    for (const f of manifestFiles) console.log(`  ${join(outDir, f.file)}  (custodian ${f.name})`);
    console.log(`manifest ${manifestPath}`);
    console.log('Give each share to a different custodian. Never keep the threshold in one place.');
    return;
  }

  if (sub === 'recover') {
    const inputs = positionals.slice(1);
    if (inputs.length === 0) throw new CliError('until share recover <files or folder> [--out paper.json]');
    const files = expandInputs(inputs, /^share-\d+\.json$/);
    const objects = files.map((f) => readJsonFile(f));
    const res = combinePaperShares(objects, { paperPk: flags['paper-pk'] });
    const out = flags.out ? String(flags.out) : null;
    if (out) {
      saveSecure(out, JSON.stringify({
        v: 1,
        words: res.words,
        paperPk: bytesToHex(res.paper.publicKey),
        signerId: flags['signer-id'] ? String(flags['signer-id']) : null,
      }, null, 2) + '\n');
    }
    console.log('recovered the 24-word paper key');
    console.log('words    ' + res.words);
    console.log('paperPk  ' + bytesToHex(res.paper.publicKey));
    if (out) console.log('file     ' + out);
    return;
  }

  if (sub === 'verify') {
    const inputs = positionals.slice(1);
    if (inputs.length === 0) throw new CliError('until share verify <files or folder> [--manifest share-manifest.json]');
    const files = expandInputs(inputs, /^share-\d+\.json$/);
    const objects = files.map((f) => readJsonFile(f));
    const info = verifyShareSet(objects);
    console.log(`shares   ${info.count} of ${info.shares}, threshold ${info.threshold}`);
    console.log(`commit   ${info.commit}`);
    console.log(`indexes  ${info.indexes.join(', ')}`);
    console.log(`enough   ${info.enough ? 'yes' : 'no (need ' + (info.threshold - info.count) + ' more)'}`);
    if (flags.manifest) {
      const m = readJsonFile(String(flags.manifest));
      if (m.v !== 1 || m.type !== 'until-paper-shares') throw new CliError('not a share manifest');
      if (m.commit !== info.commit || m.threshold !== info.threshold || m.shares !== info.shares) {
        throw new CliError('shares do not match the manifest parameters');
      }
      for (const mf of m.files || []) {
        const match = files.find((f) => f === mf.file || f.endsWith('/' + mf.file));
        if (match && sha256File(match) !== mf.sha256) throw new CliError(`file ${mf.file} differs from the manifest`);
      }
      console.log('manifest ok');
    }
    if (!info.enough) process.exitCode = 1;
    return;
  }

  throw new CliError(`unknown share command: ${sub}`);
}

export async function cmdHeal(argv) {
  const { positionals, flags } = parseArgs(argv);
  const sub = positionals[0];
  if (!sub) throw new CliError('until heal shard | restore | verify');

  if (sub === 'shard') {
    const file = positionals[1];
    if (!file) throw new CliError('until heal shard <proof.until> [--data 4 --parity 2]');
    if (!existsSync(file)) throw new CliError(`not found: ${file}`);
    const bytes = new Uint8Array(readFileSync(file));
    const dataShards = requireNumber(flags, 'data', 4);
    const parityShards = requireNumber(flags, 'parity', 2);
    if (dataShards + parityShards > 255) throw new CliError('too many shards for GF(256)');
    const objects = createShardObjects(bytes, { dataShards, parityShards });
    const outDir = String(flags.out || (file + '.shards'));
    mkdirSync(outDir, { recursive: true });
    const manifestFiles = [];
    for (const obj of objects) {
      const name = `shard-${obj.index}.json`;
      const full = join(outDir, name);
      saveSecure(full, JSON.stringify(obj, null, 2) + '\n');
      manifestFiles.push({ index: obj.index, file: name, sha256: sha256File(full) });
    }
    const manifestPath = writeManifest(outDir, 'shard-manifest.json', {
      v: 1, type: 'until-shards', k: dataShards, m: parityShards,
      originalLength: bytes.length, sha256: objects[0].sha256, files: manifestFiles,
    });
    console.log(`sharded ${file} (${bytes.length} bytes) into ${dataShards} data + ${parityShards} parity shards`);
    console.log(`sha256   ${objects[0].sha256}`);
    console.log(`folder   ${outDir}`);
    console.log(`manifest ${manifestPath}`);
    for (const f of manifestFiles) console.log('  ' + join(outDir, f.file));
    return;
  }

  if (sub === 'restore') {
    const inputs = positionals.slice(1);
    if (inputs.length === 0) throw new CliError('until heal restore <files or folder> [--out recovered.until]');
    const files = expandInputs(inputs, /^shard-\d+\.json$/);
    const objects = files.map((f) => readJsonFile(f));
    const bytes = restoreFromShardObjects(objects);
    const out = String(flags.out || 'restored.until');
    writeFileSync(out, bytes);
    let isJson = false;
    try { JSON.parse(utf8Decode(bytes)); isJson = true; } catch { /* raw bytes are allowed */ }
    console.log(`restored ${bytes.length} bytes from ${files.length} shards`);
    console.log(`sha256   ${objects[0].sha256}`);
    console.log(`file     ${out}${isJson ? ' (valid JSON)' : ''}`);
    return;
  }

  if (sub === 'verify') {
    const inputs = positionals.slice(1);
    if (inputs.length === 0) throw new CliError('until heal verify <files or folder> [--manifest shard-manifest.json]');
    const files = expandInputs(inputs, /^shard-\d+\.json$/);
    const objects = files.map((f) => readJsonFile(f));
    const info = verifyShardSet(objects);
    console.log(`shards   ${info.count} of ${info.k + info.m} (k=${info.k}, m=${info.m})`);
    console.log(`original ${info.originalLength} bytes, sha256 ${info.sha256}`);
    console.log(`indexes  ${info.indexes.join(', ')}`);
    console.log(`enough   ${info.enough ? 'yes' : 'no (need ' + (info.k - info.count) + ' more)'}`);
    if (flags.manifest) {
      const m = readJsonFile(String(flags.manifest));
      if (m.v !== 1 || m.type !== 'until-shards') throw new CliError('not a shard manifest');
      if (m.sha256 !== info.sha256 || m.originalLength !== info.originalLength || m.k !== info.k || m.m !== info.m) {
        throw new CliError('shards do not match the manifest');
      }
      for (const mf of m.files || []) {
        const match = files.find((f) => f === mf.file || f.endsWith('/' + mf.file));
        if (match && sha256File(match) !== mf.sha256) throw new CliError(`file ${mf.file} differs from the manifest`);
      }
      console.log('manifest ok');
    }
    if (!info.enough) process.exitCode = 1;
    return;
  }

  throw new CliError(`unknown heal command: ${sub}`);
}
