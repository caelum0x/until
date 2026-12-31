// Does the app say the same as the contract? node scripts/agree.mjs [how many random actions, 200] [seed]
// 1. every signed message, word for word against until-core (proven on the real chain by its prove-mainnet.mjs)
// 2. trees of documents, every root and every path
// 3. random lives: the same actions on our practice book and on the compiled SealBook on a local chain; each must be accepted or refused by both,
//    and afterwards both must hold the same numbers. Signatures are real here; the local chain cannot check them, so only rules are compared.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { digestOf, CALL_NAMES, SIGNED_FIELDS } from "../src/lib/until/abi.ts";
import { merkleLevels, pathIn, keccakHex, leafOfBytes } from "../src/lib/until/hash.ts";
import { SealBook, emptyState, ChainError } from "../src/lib/until/sealbook.ts";
import { newSigner, signDaily, signPaper } from "../src/lib/until/signer.ts";
import { toHex, utf8 } from "../src/lib/until/bytes.ts";
const CORE = new URL("../../until-core/", import.meta.url);
const core = await import(new URL("lib/src/digest.mjs", CORE)), tree = await import(new URL("lib/src/merkle.mjs", CORE)), { encodeCall } = await import(new URL("lib/src/calls.mjs", CORE));

const COUNT = Number(process.argv[2] ?? 200);
let seed = Number(process.argv[3] ?? Date.now() % 1e6);
console.log("seed", seed);
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const pick = (l) => l[Math.floor(random() * l.length)], upTo = (n) => Math.floor(random() * (n + 1));
const hex = (n) => "0x" + Array.from({ length: n }, () => upTo(255).toString(16).padStart(2, "0")).join("");
const fault = (...m) => { console.error("FAULT", ...m); process.exitCode = 1; stop(); process.exit(1); };
let node; const stop = () => node?.kill();

// 1
const where = { chainId: 196, contract: hex(20) };
const sample = { bytes32: () => hex(32), bytes: () => hex(1952), address: () => hex(20), uint8: () => upTo(2), uint32: () => upTo(4_000_000_000), uint64: () => upTo(4_000_000_000), uint256: () => String(upTo(2 ** 40)) };
let messages = 0;
for (const call of CALL_NAMES) for (let i = 0; i < 25; i++) {
  const args = Object.fromEntries(SIGNED_FIELDS[call].map(([k, t]) => [k, sample[t]()]));
  if (toHex(digestOf(call, where, args)) !== toHex(core.digestFor(call, { ...where, ...args }))) fault("message", call, args);
  messages++;
}
console.log("ok  ", messages, "messages of", CALL_NAMES.length, "kinds are the same");

// 2
let paths = 0;
for (const n of [...Array(34).keys()].slice(1).concat([63, 64, 65, 100, 1000])) {
  const leaves = Array.from({ length: n }, (_, i) => leafOfBytes(utf8(`${n}/${i}`))), levels = merkleLevels(leaves), other = new tree.MerkleBuilder();
  leaves.forEach((l) => other.add(l));
  if (toHex(levels.at(-1)[0]) !== toHex(other.root())) fault("root of", n);
  for (let i = 0; i < n; i++, paths++) if (JSON.stringify(pathIn(levels, i, n).map(toHex)) !== JSON.stringify(other.pathFor(i))) fault("path", i, "of", n);
}
console.log("ok  ", paths, "paths are the same");

// 3
// a port nobody has: a drawn one was once the port of another program on this machine
const PORT = await new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); }), FROM = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const rpc = async (method, params = []) => { const j = await (await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json(); if (j.error) throw Object.assign(new Error(j.error.message), { data: j.error.data }); return j.result; };
node = spawn("anvil", ["--port", String(PORT), "--chain-id", "196", "--silent", "--gas-limit", "300000000"], { stdio: "ignore" });
process.on("exit", stop);
for (let i = 0; i < 60; i++) { if (await rpc("eth_chainId").catch(() => 0)) break; await new Promise((r) => setTimeout(r, 100)); }
const built = (f, n) => JSON.parse(readFileSync(new URL(`build/${f}.sol/${n}.json`, CORE)));
for (const [at, name] of [["0x786C617965720000000000000000000000000100", "MockML"], ["0x786C617965720000000000000000000000000101", "MockSLH"]]) {
  await rpc("anvil_setCode", [at, built("Mocks", name).deployedBytecode.object]);
  await rpc("anvil_setStorageAt", [at, "0x0", "0x" + "1".padStart(64, "0")]);
}
const tx = async (data, to) => { const h = await rpc("eth_sendTransaction", [{ from: FROM, data, ...(to ? { to } : {}), gas: "0x5f5e100" }]); for (let i = 0; i < 400; i++) { const r = await rpc("eth_getTransactionReceipt", [h]); if (r) return r; await new Promise((ok) => setTimeout(ok, 5)); } throw new Error(`no receipt for ${h}`); };
const contract = (await tx(built("SealBook", "SealBook").bytecode.object)).contractAddress;
let clock = Number(BigInt((await rpc("eth_getBlockByNumber", ["latest", false])).timestamp)) + 100;
const config = { chainId: 196, contract, standin: true, name: "side by side" };
const book = new SealBook(emptyState(config), () => clock);
const words = (h) => (h.slice(2).match(/.{64}/g) ?? []).map((x) => BigInt("0x" + x));
const ask = async (name, args) => words(await rpc("eth_call", [{ to: contract, data: encodeCall(name, args) }, "latest"]));

const people = Array.from({ length: 3 }, () => ({ ...newSigner(), enrolled: false })), keys = people.flatMap((p) => [p.daily]).concat(Array.from({ length: 3 }, () => newSigner().daily));
const seals = [], tally = {}, reasons = {};
const near = (n) => pick([n, n, n, n, n + 1, Math.max(0, n - 1)]);
function invent() {
  const p = pick(people), s = book.getSigner(p.signerId), nonce = String(near(Number(s?.nonce ?? 0))), key = random() < 0.8 ? p.daily : pick(keys);
  const call = !s && random() < 0.8 ? "enroll" : pick(["seal", "seal", "seal", "sealForLife", "rotate", "appoint", "appoint", "dismiss", "revoke", "revokeForLife", "bind", "enroll"]);
  const alike = seals.filter((x) => x.forLife === (call === "revokeForLife")), some = alike.length && random() < 0.8 ? pick(alike) : seals.length ? pick(seals) : { id: "1", owner: p };
  let args;
  if (call === "enroll") args = { paperPk: toHex(p.paper.publicKey) };
  else if (call === "seal" || call === "sealForLife") args = { signerId: p.signerId, root: random() < 0.03 ? "0x" + "0".repeat(64) : hex(32), ...pick([{ count: 1, kind: 0 }, { count: 1, kind: 1 }, { count: 3, kind: 2 }, { count: 5, kind: 2 }, { count: 2, kind: 1 }]), validUntil: call === "sealForLife" ? pick([0, 0, 0, 0, 0, clock + 50]) : pick([0, 0, 0, clock + 50, clock - 5]), nonce };
  else if (call === "rotate") args = { signerId: p.signerId, newDailyPk: toHex(pick(keys).publicKey), epoch: near(s?.epoch ?? 0) };
  else if (call === "appoint") args = { signerId: p.signerId, clerkPk: toHex(pick(keys).publicKey), until: clock + pick([40, 400, 4000, -1]), maxDocuments: pick([1, 2, 4, 8, 0]), nonce };
  else if (call === "dismiss") args = { signerId: p.signerId, clerkPk: toHex(pick(keys).publicKey), nonce };
  else if (call === "bind") args = { signerId: p.signerId, to: pick(["0x" + "0".repeat(40), hex(20), hex(20), s?.boundAddress ?? hex(20)]), nonce };
  else args = { sealId: pick([some.id, some.id, some.id, some.id, some.id, some.id, "999"]), reasonHash: hex(32), nonce: String(near(Number(book.getSigner(some.owner.signerId)?.nonce ?? 0))) };
  const who = call.startsWith("revoke") ? some.owner : p, daily = call.startsWith("revoke") && key === p.daily ? who.daily : key;
  const digest = digestOf(call, config, args);
  if (call !== "rotate") Object.assign(args, { dailyPk: toHex((call === "enroll" ? p.first ?? p.daily : daily).publicKey), dailySig: toHex(signDaily({ daily: call === "enroll" ? p.first ?? p.daily : daily }, digest)) });
  if (["rotate", "sealForLife", "revokeForLife"].includes(call)) args.paperSig = toHex(signPaper(who, digest));
  return { call, args, person: p };
}
for (let i = 0; i < COUNT; i++) {
  clock += pick([1, 1, 2, 30]);
  const { call, args, person } = invent();
  let ours = "", id = null;
  try { id = book.execute(call, args).sealId; } catch (e) { if (!(e instanceof ChainError)) fault("our book broke", e); ours = e.message; reasons[e.code] = (reasons[e.code] ?? 0) + 1; }
  await rpc("evm_setNextBlockTimestamp", [clock]);
  const receipt = await tx(encodeCall(call, args), contract), theirs = receipt.status === "0x1";
  if (theirs === Boolean(ours)) fault(`action ${i}, ${call}: the contract says ${theirs ? "yes" : "no"}, we say ${ours || "yes"}`, JSON.stringify(args, (k, v) => (typeof v === "string" && v.length > 80 ? v.slice(0, 12) + "..." : v)));
  tally[call] ??= [0, 0]; tally[call][theirs ? 0 : 1]++;
  if (theirs) {
    if (call === "enroll") person.first = person.daily;
    if (call === "rotate") person.daily = keys.find((k) => toHex(k.publicKey) === args.newDailyPk);
    if (id && call.startsWith("seal")) seals.push({ id, owner: person, root: args.root, count: args.count, forLife: call === "sealForLife" });
  }
}
for (const p of people) {
  const s = book.getSigner(p.signerId), w = await ask("signerInfo", { signerId: p.signerId });
  if (!s) { if (w[2] !== 0n) fault("they know a signer we do not"); continue; }
  const mine = [BigInt(keccakHex(Buffer.from(s.dailyPk.slice(2), "hex"))), BigInt(s.paperPk), BigInt(s.enrolledAt), BigInt(s.nonce), BigInt(s.sealCount), BigInt(s.epoch)];
  if (mine.some((v, i) => v !== w[i])) fault("signer", p.signerId, mine, w);
}
let checks = 0;
for (const later of [0, 100]) {
  if (later) { clock += later; await rpc("evm_setNextBlockTimestamp", [clock]); await rpc("evm_mine"); }
  for (const s of seals) for (const [leaf, path] of [[s.root, []], [hex(32), []], [s.root, [hex(32)]]]) {
    const [state] = await ask("check", { sealId: s.id, leaf, path });
    if (Number(state) !== book.check(s.id, leaf, path)) fault("check", s.id, path.length, Number(state), book.check(s.id, leaf, path));
    checks++;
  }
}
console.log("ok  ", COUNT, "actions: accepted / refused by both", JSON.stringify(tally));
console.log("ok  ", "why we refused", JSON.stringify(reasons));
console.log("ok  ", checks, "answers of check() are the same,", seals.length, "seals");
stop();
