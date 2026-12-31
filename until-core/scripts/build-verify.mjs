// Builds out/verify.html: one file, inlined, with its own sha256 written in the <html> tag.
// The hash is sha256 of the whole file with the value of data-self-sha256 replaced by 64 zeros.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '../lib/src/bytes.mjs';

const bundle = await build({
  entryPoints: ['scripts/verify-entry.mjs'],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  write: false,
  minify: false,
  legalComments: 'inline',
  logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script>/g, '<\\/script>');
const template = readFileSync('verify/template.html', 'utf8');
let html = template.replace('__BUNDLE__', () => js);
const ZERO = '0'.repeat(64);
const hash = bytesToHex(sha256(new TextEncoder().encode(html))).slice(2);
html = html.replace(`data-self-sha256="${ZERO}"`, `data-self-sha256="${hash}"`);
writeFileSync('out/verify.html', html);
const size = statSync('out/verify.html').size;
console.log(String(size).padStart(8), 'out/verify.html   sha256(zeros)=' + hash);
if (size > 300 * 1024) {
  console.error('verify.html is over 300 KB');
  process.exit(1);
}
