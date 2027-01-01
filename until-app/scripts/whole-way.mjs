// The whole way, once: browser -> our server -> relay of until-core -> compiled SealBook on a local chain -> back.
// node scripts/whole-way.mjs   (needs anvil, Chrome, `vite build` and until-core beside it; opens no window)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RelayChain } from "../src/lib/until/relay-chain.ts";
import { newSigner } from "../src/lib/until/signer.ts";
import { appointClerk, checkProofOnChain, clerkOf, replaceDailyKey, revokeSeal, sealManyWithChain, sealWithChain } from "../src/lib/until/chain-ops.ts";
import { verify } from "../src/lib/until/proof.ts";
import { toHex, utf8 } from "../src/lib/until/bytes.ts";
import { letterBytes } from "../src/lib/until/letter.ts";
import { walkClerks } from "./walk-clerks.mjs";
import { walkPublic } from "./walk-public.mjs";
import { walkTruth } from "./walk-truth.mjs";
import { walkWork } from "./walk-work.mjs";
const APP = fileURLToPath(new URL("..", import.meta.url)), CORE = fileURLToPath(new URL("../../until-core", import.meta.url));
const NODE = 8661, RELAY = 8662, WEB = 8663, PRACTICE = 8664, home = mkdtempSync(join(tmpdir(), "until-way-"));
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", FROM = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"; // anvil's first public test account
const running = []; const start = (cmd, args, cwd, env = {}) => { const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }); c.said = ""; for (const s of [c.stdout, c.stderr]) s.on("data", (d) => (c.said += d)); running.push(c); return c; };
const stop = () => { running.forEach((c) => c.kill()); rmSync(home, { recursive: true, force: true }); }; process.on("exit", stop);
let good = 0; const ok = (yes, what) => { if (!yes) { console.error("FAULT", what); process.exitCode = 1; } else { good++; console.log("ok  ", what); } };
const rest = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (f, what, ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; await rest(120)) { const v = await f().catch(() => null); if (v) return v; } throw new Error(`waited too long for ${what}`); };
const rpc = async (method, params = []) => { const j = await (await fetch(`http://127.0.0.1:${NODE}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const built = (f, n) => JSON.parse(readFileSync(join(CORE, `build/${f}.sol/${n}.json`)));
// what runs here without a browser asks X Layer by its real address too: the same detour
const out = globalThis.fetch; globalThis.fetch = (where, how) => out(String(where).startsWith("https://rpc.xlayer.tech") ? `http://127.0.0.1:${NODE}` : where, how);
let relay, web;
try {
  start("anvil", ["--port", String(NODE), "--chain-id", "196", "--silent", "--block-time", "1"], home);
  await until(() => rpc("eth_chainId"), "the chain");
  for (const [at, name] of [["0x786C617965720000000000000000000000000100", "MockML"], ["0x786C617965720000000000000000000000000101", "MockSLH"]]) { await rpc("anvil_setCode", [at, built("Mocks", name).deployedBytecode.object]); await rpc("anvil_setStorageAt", [at, "0x0", "0x" + "1".padStart(64, "0")]); }
  const hash = await rpc("eth_sendTransaction", [{ from: FROM, data: built("SealBook", "SealBook").bytecode.object, gas: "0x1c9c380" }]);
  const contract = (await until(() => rpc("eth_getTransactionReceipt", [hash]), "the contract")).contractAddress;
  relay = start(process.execPath, ["relay/relay.mjs"], CORE, { UNTIL_RPC_URL: `http://127.0.0.1:${NODE}`, UNTIL_RELAY_KEY: KEY, UNTIL_CONTRACT: contract, UNTIL_PORT: String(RELAY), UNTIL_RELAY_DATA: join(home, "relay"), UNTIL_TICK_MS: "300", UNTIL_TRUST_PROXY: "1", UNTIL_MAX_PER_IP_HOUR: "200" });
  web = start(process.execPath, ["server/relay.mjs"], APP, { PORT: String(WEB), HOST: "127.0.0.1", UNTIL_DATA: join(home, "web"), UNTIL_RELAY_URL: `http://127.0.0.1:${RELAY}`, UNTIL_RPC_URL: `http://127.0.0.1:${NODE}`, UNTIL_CONTRACT: contract, UNTIL_PER_IP_HOUR: "200" });
  const at = `http://127.0.0.1:${WEB}`, health = await until(async () => { const r = await fetch(`${at}/v1/health`); return r.ok && r.json(); }, "our server");
  // the browser asks X Layer by its real address; here that address leads to the chain on this machine, and every question is counted
  const pw = await import("playwright"), engine = (pw.default ?? pw).chromium, launch = engine.launch.bind(engine), asked = { direct: 0, cut: false };
  engine.launch = async (...how) => {
    const browser = await launch(...how), open = browser.newContext.bind(browser);
    browser.newContext = async (...x) => { const c = await open(...x); await c.route("https://rpc.xlayer.tech/**", async (r) => { asked.direct++; if (asked.cut) return r.abort(); r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: await (await fetch(`http://127.0.0.1:${NODE}`, { method: "POST", headers: { "content-type": "application/json" }, body: r.request().postData() })).text() }); }); return c; };
    return browser;
  };
  ok(health.standin === false && health.contract === contract && health.balance_ok, "the server says: real chain, this contract, the relay can pay");

  if (process.env.ONLY === "work") { await walkWork({ chromium: engine, at, contract, ok, shots: process.env.SHOTS, label: "chain" }); console.log(`${good} good`); stop(); process.exit(); }

  // a person
  const b = await engine.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  const page = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "en-GB" })).newPage(), faults = []; page.setDefaultTimeout(20000);
  page.on("console", (m) => m.type() === "error" && faults.push(m.text())); page.on("pageerror", (e) => faults.push(String(e)));
  await page.addInitScript(() => { window.__long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([e.startTime, e.duration]))).observe({ type: "longtask" }); });
  const longest = (from) => page.evaluate((f) => Math.round(Math.max(0, ...window.__long.filter(([s]) => s >= f).map(([, d]) => d))), from);
  await page.goto(at); await page.locator("textarea").waitFor(); await rest(600); const loaded = await page.evaluate(() => performance.now()); await page.locator("textarea").fill("Tonight the sea was quiet.\nI hope you still ask."); const t = Date.now(); await page.locator(".seal-button").click(); await page.locator(".settled").waitFor({ timeout: 60000 });
  ok(true, `a letter from the browser stands on the chain ${((Date.now() - t) / 1000).toFixed(1)} s after the press`);
  const blocked = await longest(loaded); ok(blocked < 50, `from the first letter typed to the sealed envelope the page is never held 50 ms (longest ${blocked} ms)`);
  await page.locator(".more summary").first().click(); const what = await page.locator(".more").first().innerText();
  ok(/0x[0-9a-f]{64}/.test(what) && !/stand-in|practice/i.test(what), "the letter shows its transaction and no word of practice");
  await page.locator(".more summary").nth(1).click(); await page.locator(".more .btn").last().click(); await page.locator(".more .said").waitFor(); ok(true, "put on the wall by hand");
  ok(page.workers().length === 1, "the key was made and the letter signed in a worker");
  const wall = await (await fetch(`${at}/v1/wall`)).json(), letter = await (await fetch(`${at}/v1/wall/${wall.items[0].id}`)).json();
  ok((await import(new URL("../../until-core/lib/src/verify.mjs", import.meta.url))).verify(letter.proof, letterBytes(letter)).ok, "what the worker signed holds in until-core too");
  await page.goto(`${at}/#/kept`); await page.locator(".slip").first().click(); await page.locator(".read-tools button").first().click(); ok(/seal holds/.test(await page.locator(".answer").innerText()), "the kept letter still holds");
  ok(faults.length === 0, `no fault in the browser ${faults.slice(0, 2).join(" | ")}`); await b.close();

  // who is believed when our server lies
  await walkTruth({ chromium: engine, at, home, ok, letter, bytes: letterBytes(letter), asked });

  // an office and its clerk, each on a phone of its own
  await walkClerks({ chromium: (pw.default ?? pw).chromium, at, home, ok, shots: process.env.SHOTS });

  // the wall and the page for judges: on the chain, then on a practice server that starts empty
  const chromium = (pw.default ?? pw).chromium;
  await walkPublic({ chromium, at, home, ok, shots: process.env.SHOTS, letter: letter.text, label: "chain" });
  await walkWork({ chromium: engine, at, contract, ok, shots: process.env.SHOTS, label: "chain" });
  start(process.execPath, ["server/relay.mjs"], APP, { PORT: String(PRACTICE), HOST: "127.0.0.1", UNTIL_DATA: join(home, "practice"), UNTIL_RELAY_URL: "", UNTIL_RPC_URL: "", UNTIL_CONTRACT: "", UNTIL_PER_IP_HOUR: "200" });
  await until(async () => (await fetch(`http://127.0.0.1:${PRACTICE}/v1/health`)).ok, "the practice server");
  await walkPublic({ chromium, at: `http://127.0.0.1:${PRACTICE}`, home, ok, shots: process.env.SHOTS, letter: null, label: "practice" });

  // an office
  const chain = new RelayChain(at), office = newSigner(), clerkKey = newSigner().daily;
  const doc = utf8("Diploma of the Faculty of Engineering"), one = await sealWithChain(chain, office, doc, { name: "diploma.pdf", kind: 1, signerName: "Registrar" });
  ok(verify(one, doc).ok && (await checkProofOnChain(chain, one, doc)).state === 1, `one document, seal ${one.seal.id}, holds here and on the chain`);
  async function* folder(n) { for (let i = 0; i < n; i++) yield { name: `deed-${i}.pdf`, bytes: utf8(`deed number ${i}`) }; }
  const eleven = await sealManyWithChain(chain, office, folder(11), { signerName: "Registrar" });
  ok((await Promise.all(eleven.map(async (o, i) => verify(o.proof, utf8(`deed number ${i}`)).ok && (await checkProofOnChain(chain, o.proof, utf8(`deed number ${i}`))).state === 1))).every(Boolean), "a folder of eleven under one signature, every file holds on the chain");
  ok((await checkProofOnChain(chain, eleven[3].proof, utf8("deed number 4"))).state === 4, "another file does not");
  const clerk = clerkOf(JSON.parse(JSON.stringify(await appointClerk(chain, office, toHex(clerkKey.publicKey), Math.floor(Date.now() / 1000) + 3600, 3, "Registrar"))), clerkKey);
  const byClerk = await sealManyWithChain(chain, clerk, folder(2)); ok(byClerk.every((o, i) => verify(o.proof, utf8(`deed number ${i}`)).ok), "a clerk seals two of three, and the files say offline who allowed it");
  const forged = structuredClone(byClerk[0].proof); forged.signer.because[0].maxDocuments = 900; ok(verify(forged, utf8("deed number 0")).reasons.includes("key-not-allowed"), "an appointment that was changed afterwards is refused");
  const nobody = structuredClone(byClerk[0].proof); delete nobody.signer.because; ok(!verify(nobody, utf8("deed number 0")).ok, "a clerk without an appointment is nobody");
  ok(await sealManyWithChain(chain, clerk, folder(2)).then(() => false, (e) => e.code === "clerk-limit"), "two more are refused: clerk-limit");
  await revokeSeal(chain, office, one, "0x" + "42".repeat(32)); ok((await checkProofOnChain(chain, one, doc)).state === 2, "taken back by the office");
  const will = await sealWithChain(chain, office, doc, { forLife: true, kind: 1 }); await revokeSeal(chain, office, will, "0x" + "43".repeat(32)); ok((await checkProofOnChain(chain, will, doc)).state === 2, "for life: sealed and taken back with both keys");
  const renewed = await replaceDailyKey(chain, office, newSigner().daily);
  ok(await sealWithChain(chain, office, doc, { kind: 1 }).then(() => false, (e) => ["unauthorized-key", "invalid-signature"].includes(e.code)), "the old key is worth nothing after it was replaced");
  const after = await sealWithChain(chain, renewed, doc, { kind: 1, signerName: "Registrar" }); ok(after.signer.id === office.signerId && verify(after, doc).ok && verify(one, doc).ok, "the new one seals under the same name; old and new files both hold offline");
  const thief = structuredClone(after); thief.signer.because[0].newDailyPk = toHex(newSigner().daily.publicKey); ok(!verify(thief, doc).ok, "a key the paper key never named is refused");
} catch (e) { console.error("FAULT", e.stack ?? e); if (relay) console.error("relay:", relay.said.slice(-700)); if (web) console.error("server:", web.said.slice(-700)); process.exitCode = 1; }
console.log(good, "good"); stop(); process.exit(process.exitCode ?? 0);
