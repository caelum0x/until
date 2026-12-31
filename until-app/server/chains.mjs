// Two chains with one face: the practice book on this server, and SealBook on X Layer behind the relay of until-core.
// Which one it is, the environment says: with UNTIL_RELAY_URL, UNTIL_CONTRACT and UNTIL_RPC_URL it is the real one.
import { SealBook, ChainError } from '../src/lib/until/sealbook.ts';
import { ChainReader } from '../src/lib/until/reader.ts';
import { keccak, keccakHex } from '../src/lib/until/hash.ts';
import { plainName } from '../src/lib/until/names.ts';
import { concatBytes, fromHex0x, parseUint, toHex } from '../src/lib/until/bytes.ts';

const DAY = 86_400_000;

/** @param {{ book: object, usage: object }} mem the server's memory, whose book is replaced when the state is loaded */
export function practiceChain(mem, config, { ceiling, costs }) {
  const book = () => new SealBook(mem.book);
  const today = () => new Date().toISOString().slice(0, 10);
  return {
    config,
    async health() {
      if (mem.usage.day !== today()) { mem.usage.day = today(); mem.usage.gas = 0; }
      return { left_today: Math.max(0, ceiling - mem.usage.gas), balance_ok: true, seals: Object.keys(mem.book.seals).length };
    },
    async send(call, args) {
      const cost = costs[call] ?? 300_000;
      if (mem.usage.gas + cost > ceiling) throw new ChainError('limit', 'the relay has spent its gas for today', 'try again tomorrow');
      const tx = book().execute(call, args);
      mem.usage.gas += cost;
      return { tx: tx.hash, state: 'done', sealId: tx.sealId, signerId: tx.signerId, block: tx.block, at: tx.at };
    },
    async tx(hash) {
      const rec = mem.book.txs[hash];
      return rec ? { state: rec.status, sealId: rec.sealId, block: rec.block, at: rec.at, call: rec.call } : null;
    },
    async signer(id) {
      const s = book().getSigner(id);
      return s && { signerId: s.signerId, nonce: s.nonce, epoch: s.epoch, dailyPkHash: keccakHex(fromHex0x(s.dailyPk)), dailyPk: s.dailyPk, paperPk: s.paperPk, name: s.name, classYear: s.classYear, tokenId: s.tokenId };
    },
    async seal(id) { return book().getSeal(id); },
    async list(before, limit) {
      const all = Object.values(mem.book.seals).sort((a, b) => Number(b.id) - Number(a.id));
      const items = all.filter((s) => !before || Number(s.id) < before).slice(0, limit)
        .map((s) => ({ ...shown(s), name: mem.book.signers[s.signerId]?.name ?? '' }));
      return { items, total: all.length };
    },
    async check(id, leaf, path) { return book().check(id, leaf, path); },
    async clerk(signerId, pkHash) { return book().getClerk(signerId, pkHash); },
  };
}

/** What anybody may see of a seal: no text, no key, no signature. */
const shown = ({ id, signerId, root, sealedAt, validUntil, count, kind, forLife, revoked }) =>
  ({ id: String(id), signerId, root, sealedAt, validUntil, count, kind, forLife, revoked });

/** The words of SealBook as our own answers. What only the calldata holds (signatures, names) is kept when it passes through here. */
export function realChain(mem, { relay, rpc, contract, chainId }) {
  mem.passed ??= {}; // digest-free: transaction hash -> { call, args }
  mem.names ??= {};
  const blocks = new Map();

  const reader = new ChainReader(rpc, contract);

  async function pass(path, body, ip) {
    let res;
    try {
      res = await fetch(relay + path, {
        method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new ChainError('limit', 'the relay does not answer', 'try again in a minute; nothing is lost');
    }
    const said = await res.json().catch(() => ({}));
    if (!res.ok) throw refusal(res.status, String(said.error ?? `the relay said ${res.status}`));
    return said;
  }

  async function timeOf(block) {
    if (block == null) return null;
    if (!blocks.has(block)) blocks.set(block, await reader.timeOf(block));
    if (blocks.size > 5000) blocks.delete(blocks.keys().next().value);
    return blocks.get(block);
  }

  async function finished(said) {
    const at = said.state === 'confirmed' ? await timeOf(said.block) : null;
    return { state: said.state, sealId: said.sealId == null ? null : String(said.sealId), block: said.block ?? null, at, ...(said.error ? { error: refusal(0, said.error).code, message: said.error } : {}) };
  }

  /** The relay took the message, then the chain did not: mostly because another one of this signer was faster. Its number tells. */
  async function whyFailed(args, message = 'the chain refused it') {
    for (let left = 5; args.signerId && args.nonce !== undefined && left > 0; left--) {
      const now = await chain.signer(args.signerId);
      if (now && BigInt(now.nonce) !== parseUint(args.nonce, 'nonce')) return new ChainError('nonce', `the next number of this signer is ${now.nonce}, not ${args.nonce}`, 'read the number again and sign once more');
      await new Promise((r) => setTimeout(r, 600));
    }
    return refusal(0, message);
  }

  const chain = {
    config: { chainId, contract, standin: false, name: 'X Layer' },
    async health() {
      const [h, count] = await Promise.all([pass('/v1/health'), reader.sealCount()]);
      return { left_today: h.left_today, balance_ok: h.balance_ok, seals: count };
    },
    async send(call, args, ip) {
      const { name, ...signed } = args; // the name is ours to show, the chain does not know it
      const said = await pass('/v1/send', { call, args: signed }, ip);
      // A signer is named once, by the first enrolment that passes here. The message is public afterwards: whoever
      // sends it again gets `duplicate` and never renames anybody.
      if (call === 'enroll' && !said.duplicate) {
        mem.names[toHex(keccak(concatBytes(keccak(fromHex0x(args.dailyPk)), fromHex0x(args.paperPk, 32))))] ??= plainName(name);
      }
      if (said.state === 'failed') throw await whyFailed(signed, said.error);
      if (said.tx) mem.passed[said.tx] ??= { call, args: signed, at: Date.now() };
      const done = said.state === 'confirmed' && said.tx ? await chain.tx(said.tx) : null;
      return { tx: said.tx, state: said.state, sealId: said.sealId == null ? null : String(said.sealId), signerId: args.signerId ?? null, block: done?.block ?? null, at: done?.at ?? null };
    },
    async tx(hash) {
      const said = await finished(await pass(`/v1/tx/${hash}`));
      if (said.sealId && mem.passed[hash]) (mem.bySeal ??= {})[said.sealId] ??= hash;
      return said.state === 'unknown' ? null : said;
    },
    async signer(id) {
      const s = await reader.signer(id);
      if (!s) return null;
      const { enrolledAt, sealed, ...rest } = s;
      return { ...rest, name: mem.names[s.signerId] ?? '', classYear: sealed ? new Date(enrolledAt * 1000).getUTCFullYear() : null };
    },
    async seal(id) {
      const s = await reader.seal(id);
      if (!s) return null;
      const calldata = mem.passed[mem.bySeal?.[s.id]]?.args;
      return { ...s, sealedBy: calldata?.dailyPk ?? null, dailySig: calldata?.dailySig ?? null, paperSig: calldata?.paperSig ?? null, nonce: calldata?.nonce ?? null };
    },
    async list(before, limit) {
      const total = await reader.sealCount();
      const top = Math.min(total, before ? before - 1 : total);
      const ids = Array.from({ length: Math.max(0, Math.min(limit, top)) }, (_, i) => String(top - i));
      const items = await Promise.all(ids.map(async (id) => {
        const s = await chain.seal(id);
        return s && { ...shown(s), name: mem.names[s.signerId] ?? '' };
      }));
      return { items: items.filter(Boolean), total };
    },
    check: (id, leaf, path) => reader.check(id, leaf, path),
    clerk: (signerId, pkHash) => reader.clerk(signerId, pkHash),
    /** Calldata of seals stays, everything else that passed is forgotten after a week. */
    tidy(now = Date.now()) {
      const kept = new Set(Object.values(mem.bySeal ?? {}));
      for (const [hash, p] of Object.entries(mem.passed)) if (!kept.has(hash) && now - p.at > 7 * DAY) delete mem.passed[hash];
    },
  };
  return chain;
}

const REFUSALS = [
  [/stale nonce/, 'nonce'], [/wrong epoch/, 'epoch'], [/already enrolled/, 'already-enrolled'], [/unknown signer/, 'not-enrolled'], [/unknown seal/, 'not-found'],
  [/already revoked/, 'already-revoked'], [/needs paper/, 'needs-paper'], [/document limit/, 'clerk-limit'], [/clerk expired/, 'clerk-expired'],
  [/clerk not active|not a clerk/, 'unauthorized-key'], [/signature/, 'invalid-signature'], [/validUntil is already/, 'valid-until-past'],
];
/** The relay says it in a sentence, the app needs a word it can act on. */
export function refusal(status, text) {
  const code = status === 429 ? 'limit' : REFUSALS.find(([says]) => says.test(text))?.[1] ?? 'bad-args';
  return new ChainError(code, text, code === 'limit' ? 'try again later' : '');
}

/** null: practice. Throws when only half of it is set, so that nobody believes to be on the chain and is not. */
export function realFromEnv(env = process.env) {
  const relay = env.UNTIL_RELAY_URL?.replace(/\/$/, ''), rpc = env.UNTIL_RPC_URL, contract = env.UNTIL_CONTRACT;
  if (!relay && !contract) return null;
  if (!relay || !rpc || !/^0x[0-9a-fA-F]{40}$/.test(contract ?? '')) throw new Error('for the real chain set UNTIL_RELAY_URL, UNTIL_RPC_URL and UNTIL_CONTRACT, all three');
  return { relay, rpc, contract, chainId: Number(env.UNTIL_CHAIN_ID || 196) };
}
