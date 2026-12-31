// Builds the hand-over files into out/: until.mjs, abi.json (verify.html is built by build-verify.mjs).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';

mkdirSync('out', { recursive: true });
const result = await build({
  entryPoints: ['scripts/until-entry.mjs'],
  bundle: true,
  format: 'esm',
  target: ['es2022', 'node20'],
  outfile: 'out/until.mjs',
  legalComments: 'inline',
  logLevel: 'warning',
  metafile: true,
});
const abi = JSON.parse(readFileSync('build/SealBook.sol/SealBook.json', 'utf8')).abi;
writeFileSync('out/abi.json', JSON.stringify(abi, null, 2) + '\n');
const sizes = [
  ['out/until.mjs', statSync('out/until.mjs').size],
  ['out/abi.json', statSync('out/abi.json').size],
];
for (const [name, size] of sizes) console.log(String(size).padStart(8), name);
