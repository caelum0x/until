// public/card.png, 1200 x 630: what a messenger shows of the page. node scripts/card.mjs (needs Chrome on this Mac)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), wax = readFileSync(join(root, 'src/components/letter/Wax.tsx'), 'utf8');
const WAX_SVG = new Function(`${wax.slice(wax.indexOf('export const WAX_SVG'), wax.indexOf('export function Wax')).replace('export const', 'const').replace('(size: number, year = true)', '(size, year = true)')}; return WAX_SVG;`)();
const page = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="file://${root}brand/fonts/fonts.css"><style>
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;overflow:hidden;background:radial-gradient(1100px 800px at 50% 10%,#f1ece2,#e9e3d8 55%,#dcd4c6);font-family:Newsreader,Georgia,serif;color:#1d1b18;position:relative}
h1{position:absolute;left:74px;top:176px;font-weight:500;font-size:92px;line-height:.98;letter-spacing:-.02em}p{position:absolute;left:78px;top:398px;width:430px;font-size:31px;line-height:1.3;color:#4d473e}b{position:absolute;left:78px;bottom:52px;font-weight:500;font-size:32px}
.e{position:absolute;left:604px;top:138px;width:524px;height:352px;background:#fdfaf3;box-shadow:0 26px 60px #5a4a3055}.e svg.f{position:absolute;inset:0;overflow:visible}.w{position:absolute;left:187px;top:120px;filter:drop-shadow(0 9px 12px #4a0d0a66)}</style>
<h1>Write<br>to 2050.</h1><p>Press the seal. In 2050 anyone can still check that it was you, and when.</p><b>until</b>
<div class="e"><svg class="f" viewBox="0 0 524 352" width="524" height="352"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset=".34" stop-color="#f3ecdf"/><stop offset="1" stop-color="#faf6ec"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fffdf8"/><stop offset="1" stop-color="#f6f0e4"/></linearGradient><filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#5a4a30" flood-opacity=".33"/></filter></defs><path d="M0 352V120L262 253 524 120V352Z" fill="url(#a)"/><path d="M0 120L262 253 524 120" fill="none" stroke="#d5c9b2" stroke-width="1.5"/><path d="M0 0H524L283 211Q262 224 241 211Z" fill="url(#b)" filter="url(#s)"/></svg><div class="w">${WAX_SVG(150)}</div></div>`;
const file = join(mkdtempSync(join(tmpdir(), 'card-')), 'card.html');
writeFileSync(file, page);
execFileSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1200,630', '--virtual-time-budget=3000', `--screenshot=${join(root, 'public/card.png')}`, `file://${file}`], { stdio: 'ignore' });
console.log('public/card.png');
