// The same proof files, good and spoiled, judged by the app and by until-core (whose code is inside verify.html). node scripts/judges.mjs
const A = new URL("../src/lib/until/", import.meta.url).href, C = new URL("../../until-core/lib/src/", import.meta.url).href;
const { LocalChain } = await import(A + "local-chain.ts"), { MemoryStore } = await import(A + "adapter.ts"), o = await import(A + "chain-ops.ts"), { newSigner } = await import(A + "signer.ts"), app = await import(A + "proof.ts"), { toHex, utf8 } = await import(A + "bytes.ts"), core = await import(C + "verify.mjs");
const chain = new LocalChain(new MemoryStore()), office = newSigner(), doc = utf8("deed"), now = Math.floor(Date.now() / 1000), key = newSigner().daily;
const proofs = { first: await o.sealWithChain(chain, office, doc) }; const a = await o.appointClerk(chain, office, toHex(key.publicKey), now + 99, 5); proofs.clerk = await o.sealWithChain(chain, o.clerkOf(a, key), doc);
const later = await o.replaceDailyKey(chain, office, newSigner().daily); proofs.changed = await o.sealWithChain(chain, later, doc); proofs["for life, changed"] = await o.sealWithChain(chain, later, doc, { forLife: true });
const key2 = newSigner().daily, a2 = await o.appointClerk(chain, later, toHex(key2.publicKey), now + 99, 5); proofs["clerk after the change"] = await o.sealWithChain(chain, o.clerkOf(a2, key2), doc);
async function* f() { for (let i = 0; i < 5; i++) yield { name: `${i}`, bytes: utf8(`f${i}`) }; } const many = await o.sealManyWithChain(chain, later, f());
let n = 0, bad = 0; const same = (name, p, bytes, want) => { const x = app.verify(p, bytes).ok, y = core.verify(p, bytes).ok; n++; if (x !== want || y !== want) { bad++; console.log("DIFFERENT", name, "app", x, app.verify(p, bytes).reasons, "core", y, core.verify(p, bytes).reasons); } };
for (const [name, p] of Object.entries(proofs)) { same(name, p, doc, true); same(name + ", other text", p, utf8("dee"), false);
  if (p.signer.because) { const q = structuredClone(p); q.signer.because = []; same(name + ", no reason", q, doc, false); const r = structuredClone(p); r.signer.because.forEach((b) => { if (b.epoch !== undefined) b.epoch++; else b.until++; }); same(name + ", reason changed", r, doc, false); const s = structuredClone(p); delete s.signer.first; same(name + ", no first", s, doc, false); } }
// the forgery that matters most: a stranger seals with a key of their own and writes somebody else's name on it (it passed for one evening, 30 December)
const { digestOf } = await import(A + "abi.ts"), { signDaily } = await import(A + "signer.ts"), stranger = newSigner();
for (const [name, p] of Object.entries(proofs)) for (const keep of [false, true]) {
  const q = structuredClone(p); q.seal.forLife = false; q.signature.paper = null; q.signer.dailyPk = toHex(stranger.daily.publicKey); if (!keep) { delete q.signer.first; delete q.signer.because; }
  q.signature.daily = toHex(signDaily(stranger, digestOf("seal", { chainId: q.chain.id, contract: q.chain.contract }, { ...q.seal, signerId: q.signer.id })));
  same(`${name}, sealed by a stranger under this name${keep ? ", with the old reasons" : ""}`, q, doc, false);
}
many.forEach((m, i) => { same(`file ${i}`, m.proof, utf8(`f${i}`), true); const q = structuredClone(m.proof); q.seal.count = 9; same(`file ${i}, other count`, q, utf8(`f${i}`), false); });
// a clerk beyond the permit, a sentence that lies beside a true one, and what the chain knows
const { judge } = await import(A + "authority.ts"), { leafOfBytes } = await import(A + "hash.ts"), { plainName } = await import(A + "names.ts"), leaf = toHex(leafOfBytes(doc)), ref = await chain.config();
const says = (name, got, want) => { n++; if (got !== want) { bad++; console.log("WRONG", name, got, "instead of", want); } };
const thrown = (p) => { try { app.parseProof(JSON.stringify(p)); return "read"; } catch { return "refused"; } }, edit = (p, f) => { const q = structuredClone(p); f(q); return q; };
async function* six() { for (let i = 0; i < 6; i++) yield { name: `${i}`, bytes: i ? utf8(`f${i}`) : doc }; }
for await (const o2 of app.sealMany(o.clerkOf(a, key), six(), { nonce: "9", chain: ref })) { says("six papers under a clerk who may seal five", app.verify(o2.proof, doc).reasons.join(), "clerk-limit"); same("the same six papers", o2.proof, doc, false); break; }
same("a clerk after the last day", edit(proofs.clerk, (q) => { q.chain.time = now + 100; }), doc, false); same("a clerk on the last day", edit(proofs.clerk, (q) => { q.chain.time = now + 99; }), doc, true);
{ // the permit was renewed: a wide one that has ended stands beside a narrow one that runs
  const { digestOf: d } = await import(A + "abi.ts"), { signDaily: sign } = await import(A + "signer.ts"), permit = (until, maxDocuments, nonce) => ({ is: "appointed", clerkPk: toHex(key.publicKey), until, maxDocuments, nonce, dailyPk: toHex(office.daily.publicKey), dailySig: toHex(sign(office, d("appoint", { chainId: ref.chainId, contract: ref.contract }, { signerId: office.signerId, clerkPk: toHex(key.publicKey), until, maxDocuments, nonce }))) });
  same("a renewed permit", edit(proofs.clerk, (q) => { q.signer.because = [permit(now + 9, 500, "41"), permit(now + 9e6, 5, "42")]; q.chain.time = now + 5e6; }), doc, true);
  same("only the ended permit", edit(proofs.clerk, (q) => { q.signer.because = [permit(now + 9, 500, "41")]; q.chain.time = now + 5e6; }), doc, false);
}
const lied = edit(proofs.clerk, (q) => q.signer.because.unshift({ ...q.signer.because.at(-1), maxDocuments: 1e6, until: now + 1e8 })); says("a false sentence before the true one", judge(app.parseProof(lied).signer, { chainId: ref.chainId, contract: ref.contract }).clerk?.maxDocuments, 5);
const own = await app.sealOne(stranger, doc, { nonce: "0", signerName: "Office", chain: { ...ref, time: 978307200 }, id: "999" });
for (const [name, p, want] of [["the honest one", proofs.first, "stands"], ["never sealed, dated 2001", own, "unknown"], ["pointing at the seal of another signer", edit(own, (q) => { q.seal.id = proofs.first.seal.id; }), "other"], ["another contract", edit(own, (q) => { q.chain.contract = "0x" + "77".repeat(20); }), "elsewhere"]]) says(name, (await o.askChain(chain, p, leaf)).is, want);
for (const [name, f] of Object.entries({ "reasons that are no list": (q) => { q.signer.because = {}; }, "an empty reason": (q) => { q.signer.because = [null]; }, "a day after the end of days": (q) => { q.chain.time = 1e20; }, "a count of words": (q) => { q.seal.count = "<b>"; }, "no contract": (q) => { delete q.chain.contract; } })) says(name, thrown(edit(proofs.first, f)), "refused");
for (const [said, want] of [["\u202Erartsige\u202C", "rartsige"], ["R\u0435gistrar", ""], ["Ayşe  Yılmaz\u200B", "Ayşe Yılmaz"], ["ООО Alpha", "ООО Alpha"], [{}, ""]]) says(`the name ${JSON.stringify(said)}`, plainName(said), want);
console.log(n, "judgements,", bad, "different");
process.exit(bad ? 1 : 0);
