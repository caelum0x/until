// The button page under everything that can go wrong, with a pretended wallet and a local chain that calls itself 196.
// Nothing here touches the real chain. Run: node scripts/try-deploy.mjs
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const PORT = 8599, WEB = 8598, CHAIN = `http://127.0.0.1:${PORT}`;
// The visits run at the same time, so each has an account of its own: two that share one take each other's place in the row.
let ACCOUNTS = [], next = 0;
const pw = await import(process.env.PLAYWRIGHT || 'playwright');
const { chromium } = pw.default ?? pw;
let good = 0, bad = 0;
const ok = (c, name, more = '') => { c ? good++ : bad++; console.log(c ? 'ok   ' : 'FAIL ', name, c ? '' : more); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rpc = async (method, params = []) => (await (await fetch(CHAIN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());

const anvil = spawn('anvil', ['--port', String(PORT), '--chain-id', '196', '--silent'], { stdio: 'ignore' });
const web = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('deploy/index.html')); }).listen(WEB);
for (let i = 0; i < 40; i++) { try { await rpc('eth_chainId'); break; } catch { await sleep(150); } }
ACCOUNTS = (await rpc('eth_accounts')).result;
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });

/** One visit. `net` may answer a call itself; `wallet` changes the pretended wallet. */
async function visit(run, { net = () => null, wallet = {} } = {}) {
  const from = ACCOUNTS[next++];
  const context = await browser.newContext();
  const page = await context.newPage();
  const seen = { sent: 0, hosts: new Set(), asked: [] };
  await context.exposeFunction('__wallet', async (method, params) => {
    seen.asked.push([method, params]);
    if (wallet[method]) return wallet[method](params, seen);
    if (method === 'eth_requestAccounts') return { result: [from] };
    if (method === 'eth_sendTransaction') seen.sent++;
    return rpc(method, params);
  });
  await context.addInitScript(() => {
    window.ethereum = { request: async ({ method, params }) => {
      const a = await window.__wallet(method, params || []);
      if (a.error) throw Object.assign(new Error(a.error.message), { code: a.error.code });
      return a.result;
    } };
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:8598)/, async (route) => {
    const host = new URL(route.request().url()).host; seen.hosts.add(host);
    const body = JSON.parse(route.request().postData() || '{}');
    const own = net(body.method, body.params, seen);
    if (own === 'cut') return route.abort();
    route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(own ?? await rpc(body.method, body.params)) });
  });
  await page.goto(`http://127.0.0.1:${WEB}/`);
  const text = () => page.locator('#status').innerText();
  const until = async (part, ms = 15000) => { for (let t = 0; t < ms; t += 100) { if ((await text()).includes(part)) return true; await sleep(100); } return false; };
  try { await run({ page, from, seen, text, until, press: () => page.click('#deploy'), off: () => page.locator('#deploy').isDisabled() }); } finally { await context.close(); }
}

await Promise.all([
  visit(async ({ seen, until, press, off, page, text }) => {
    await press();
    ok(await until('On the chain and checked.'), 'one press puts it on the chain and checks it', await text());
    ok(seen.sent === 1 && await off(), 'sent once, and the button stays off');
    const tx = seen.asked.find(([m]) => m === 'eth_sendTransaction')[1][0];
    ok(tx.chainId === '0xc4' && !tx.value && !tx.to, 'the request names chain 196, no value, no receiver');
    ok([...seen.hosts].join() === 'rpc.xlayer.tech', 'speaks only to the chain', [...seen.hosts].join());
    ok(new Set(seen.asked.map(([m]) => m)).size === 3, 'asks the wallet for account, chain and this one transaction', [...new Set(seen.asked.map(([m]) => m))].join());
    ok((await page.locator('#contract-address').innerText()).length === 42, 'shows the address');
  }),
  (() => { let cuts = 0; return visit(async ({ seen, until, press, off, text }) => {
    await press();
    ok(await until('still asking', 20000), 'the connection breaks after sending: it goes on asking', await text());
    ok(await off(), 'and offers no second deployment');
    ok(await until('On the chain and checked.', 25000) && seen.sent === 1, 'and finds the contract when the connection is back', await text());
  }, { net: (m) => (m === 'eth_getTransactionReceipt' && cuts++ < 4 ? 'cut' : null) }); })(),
  (() => { let block = true; return visit(async ({ page, seen, until, press, off, text }) => {
    await press(); await until('Waiting for the chain');
    await page.reload(); await sleep(300);
    ok(await off() && (await text()).includes('0x'), 'closed and opened again: the same transaction is still watched', await text());
    block = false;
    ok(await until('On the chain and checked.') && seen.sent === 1, 'and finished, sent once', await text());
  }, { net: (m) => (block && m === 'eth_getTransactionReceipt' ? { result: null } : null) }); })(),
  visit(async ({ until, press, off, text }) => {
    await press();
    ok(await until('is not the code on this page') && await off(), 'other code at the address is not called a success', await text());
  }, { net: (m) => (m === 'eth_getCode' ? { result: '0x6001600155' } : null) }),
  visit(async ({ page, seen, until, press, off, text }) => {
    await press();
    ok(await until('Nothing was sent.') && !(await off()) && seen.sent === 0, 'cancelled in the wallet: nothing sent, may be pressed again', await text());
    ok(await page.locator('#status img').count() === 0 && (await text()).includes('<img'), 'words of a wallet are shown as words, not run', await text());
  }, { wallet: { eth_sendTransaction: () => ({ error: { code: -32000, message: '<img src=x onerror=alert(1)> no' } }) } }),
  visit(async ({ seen, until, press, text }) => {
    await press();
    ok(await until('still not on X Layer') && seen.sent === 0, 'a wallet that stays on another chain sends nothing', await text());
  }, { wallet: { eth_chainId: () => ({ result: '0x1' }), wallet_switchEthereumChain: () => ({ result: null }) } }),
  visit(async ({ until, press, off, text }) => {
    await press();
    ok(await until('Not on the chain.') && !(await off()), 'refused by the chain: said so, may be tried again', await text());
  }, { net: (m) => (m === 'eth_getTransactionReceipt' ? { result: { status: '0x0', blockNumber: '0x5', gasUsed: '0x1' } } : null) }),
  (() => { let full = false; return visit(async ({ page, from, seen, until, press, off, text }) => {
    await press();
    ok(await until('Nothing was sent.') && seen.sent === 0 && !(await off()) && !seen.asked.some(([m]) => m === 'eth_sendTransaction'), 'an empty wallet: said here, the wallet is not even asked', await text());
    const purse = await page.locator('#purse').innerText();
    ok(purse.includes(from) && /empty on X Layer/.test(purse) && /0 OKB/.test(purse) && /about 0\.\d+ OKB/.test(purse), 'shows the address, what is there and what it costs', purse);
    if (process.env.SHOT) for (const colorScheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: `${process.env.SHOT}-${colorScheme}.png` }); }
    full = true;
    ok(await until('It has arrived.', 15000), 'the money arrives: the page sees it by itself', await text());
    await press();
    ok(await until('On the chain and checked.') && seen.sent === 1, 'and the next press puts it on the chain', await text());
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-done.png`, fullPage: true });
  }, { net: (m) => (m === 'eth_getBalance' && !full ? { result: '0x0' } : null) }); })(),
]);
await browser.close(); web.close(); anvil.kill();
console.log(`\n${good} good, ${bad} bad`);
process.exit(bad ? 1 : 0);
