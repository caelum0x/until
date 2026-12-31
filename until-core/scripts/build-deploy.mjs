// Builds deploy/index.html: one button, real bytecode, no external network dependencies.
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '../lib/src/bytes.mjs';

const artifact = JSON.parse(readFileSync('build/SealBook.sol/SealBook.json', 'utf8'));
const bytecode = artifact.bytecode.object;
if (!bytecode || !bytecode.startsWith('0x')) throw new Error('SealBook bytecode is missing');
const size = (bytecode.length - 2) / 2;
const hash = bytesToHex(sha256(hexToBytes(bytecode)));
const runtime = artifact.deployedBytecode.object;

// The contract that was attacked, repaired and proven against the real chain (commit 04080cb). Another one is
// never put behind the button by accident: whoever changes the contract proves it anew and changes this line.
const PROVEN = '0x550571db511607ca53ac0bc1e18d252e083dc80fccebf5068803da5a60869a6b';
if (hash !== PROVEN) throw new Error(`this is not the proven contract: ${hash}`);

let html = readFileSync('deploy/template.html', 'utf8');
const font = (name) => readFileSync(`deploy/fonts/${name}`).toString('base64');
html = html
  .replaceAll('__SERIF__', font('newsreader-normal-latin.woff2'))
  .replaceAll('__SANS__', font('inter-normal-latin.woff2'))
  .replaceAll('__BYTECODE__', bytecode)
  .replaceAll('__RUNTIME__', runtime)
  .replaceAll('__BYTECODE_SIZE__', String(size))
  .replaceAll('__BYTECODE_HASH__', hash);

writeFileSync('deploy/index.html', html);
console.log(String(statSync('deploy/index.html').size).padStart(8), 'deploy/index.html');
console.log('bytecode', size, 'bytes, sha256', hash);
