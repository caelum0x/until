// Queue, send, confirm and resend. One relayer account, one transaction at a time per signer
// message nonce, and every step is written to the journal before it is acknowledged.
import { encodeCall } from '../lib/src/calls.mjs';
import { bytesToHex, hexToBytes, concatBytes, utf8Encode } from '../lib/src/bytes.mjs';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { signLegacyTx } from './tx.mjs';
import { RpcError } from './chain.mjs';

const SEALED_TOPIC = bytesToHex(keccak_256(utf8Encode('Sealed(uint256,bytes32,bytes32,uint32,uint8,uint64,bool,uint256,uint64,bool)')));

export class Transient extends Error {}

/** True when the contract said no (a revert), not when the node did. Code 3 is the standard one for a revert with data. */
export function refusedByContract(err) {
  if (!(err instanceof RpcError)) return false;
  return err.code === 3 || /revert|invalid opcode/i.test(String(err.message));
}

function wordsOf(hex) {
  const raw = hexToBytes(hex);
  const out = [];
  for (let i = 0; i + 32 <= raw.length; i += 32) out.push(BigInt(bytesToHex(raw.slice(i, i + 32))));
  return out;
}

export class Sender {
  constructor(cfg, chain, store, log = () => {}) {
    this.cfg = cfg;
    this.chain = chain;
    this.store = store;
    this.log = log;
    this.relayerNonce = 0;
    this.busy = null;
    this.waiters = new Map(); // digest -> [resolve]
    this.gasPriceCache = { at: 0, value: 0n };
    this.blockCache = new Map();
    this.timer = null;
    this.stopped = false;
  }

  async init() {
    this.relayerNonce = await this.chain.pendingNonce(this.cfg.address);
    this.log(`relayer ${this.cfg.address} transaction nonce ${this.relayerNonce}`);
  }

  start() {
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log('tick error: ' + err.message));
    }, this.cfg.tickMs);
    if (this.timer.unref) this.timer.unref();
    this.tick().catch((err) => this.log('tick error: ' + err.message));
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  tick() {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      try {
        await this.confirmPending();
        await this.sendReady();
      } finally {
        this.busy = null;
      }
    })();
    return this.busy;
  }

  notify(digest, tx) {
    const list = this.waiters.get(digest);
    if (!list) return;
    this.waiters.delete(digest);
    for (const resolve of list) resolve(tx);
  }

  waitForAttempt(digest, timeoutMs) {
    const item = this.store.get(digest);
    if (item && item.tx) return Promise.resolve(item.tx);
    if (item && item.status === 'failed') return Promise.resolve(null);
    return new Promise((resolve) => {
      const list = this.waiters.get(digest) || [];
      const timer = setTimeout(() => {
        const cur = this.waiters.get(digest);
        if (cur) this.waiters.set(digest, cur.filter((r) => r !== done));
        resolve(this.store.get(digest)?.tx || null);
      }, timeoutMs);
      const done = (tx) => {
        clearTimeout(timer);
        resolve(tx);
      };
      list.push(done);
      this.waiters.set(digest, list);
    });
  }

  async gasPrice() {
    const now = Date.now();
    if (now - this.gasPriceCache.at < 4000) return this.gasPriceCache.value;
    let p = await this.chain.gasPrice();
    if (p < this.cfg.minGasPriceWei) p = this.cfg.minGasPriceWei;
    if (p > this.cfg.maxGasPriceWei) p = this.cfg.maxGasPriceWei;
    // a small margin over the node's suggestion buys the next block
    p = (p * 120n) / 100n;
    if (p > this.cfg.maxGasPriceWei) p = this.cfg.maxGasPriceWei;
    this.gasPriceCache = { at: now, value: p };
    return p;
  }

  async blockTime(number) {
    if (this.blockCache.has(number)) return this.blockCache.get(number);
    const block = await this.chain.block(number);
    const t = block ? Number(BigInt(block.timestamp)) : null;
    this.blockCache.set(number, t);
    if (this.blockCache.size > 500) this.blockCache.delete(this.blockCache.keys().next().value);
    return t;
  }

  // ------------------------------------------------------------- confirmations

  async confirmPending() {
    const pending = this.store.pending();
    if (!pending.length) return;
    let latestBlock = null;
    for (const item of pending) {
      if (this.stopped) return;
      let mined = null;
      for (let i = item.attempts.length - 1; i >= 0; i--) {
        const a = item.attempts[i];
        const receipt = await this.chain.receipt(a.hash).catch(() => null);
        if (!receipt || !receipt.blockNumber) continue;
        const good = this.didWork(receipt);
        // Two attempts can both be in a block: the first did the work, the second was refused for it. The good one counts.
        if (good || !mined) mined = { receipt, attempt: a };
        if (good) break;
      }
      if (mined) {
        const blockNumber = Number(BigInt(mined.receipt.blockNumber));
        if (this.cfg.confirmations > 1) {
          if (latestBlock === null) latestBlock = Number(BigInt(await this.chain.call('eth_blockNumber', [])));
          if (blockNumber + this.cfg.confirmations - 1 > latestBlock) continue;
        }
        const ok = this.didWork(mined.receipt);
        let sealId = null;
        if (ok && Array.isArray(mined.receipt.logs)) {
          for (const log of mined.receipt.logs) {
            if (String(log.address).toLowerCase() !== this.cfg.contract.toLowerCase()) continue;
            if (!Array.isArray(log.topics) || log.topics[0] !== SEALED_TOPIC) continue;
            if (item.signerId && log.topics[2] && log.topics[2].toLowerCase() !== item.signerId.toLowerCase()) continue; // somebody else's seal in the same bundle
            if (log.topics.length > 1) sealId = BigInt(log.topics[1]).toString();
          }
        }
        const blockTime = await this.blockTime(blockNumber).catch(() => null);
        this.store.append({
          t: 'mined',
          digest: item.digest,
          hash: mined.receipt.transactionHash || mined.attempt.hash,
          ok,
          block: blockNumber,
          blockTime,
          gasUsed: Number(BigInt(mined.receipt.gasUsed || '0x0')),
          sealId,
          error: ok ? null : 'transaction reverted on chain',
        });
        this.log(`${item.call} ${item.digest.slice(0, 10)} ${ok ? 'confirmed' : 'reverted'} in block ${blockNumber}${sealId ? ' seal ' + sealId : ''}`);
        if (!ok) this.failLaterNonces(item);
        continue;
      }
      // not mined yet: resend when stuck
      const last = item.attempts[item.attempts.length - 1];
      if (Date.now() - last.at >= this.cfg.resendMs) {
        await this.resend(item).catch((err) => this.log('resend error: ' + err.message));
      }
    }
  }

  didWork(receipt) {
    return BigInt(receipt.status) === 1n;
  }

  failLaterNonces(item) {
    if (item.messageNonce === null || item.signerId === null) return;
    for (const other of this.store.queued()) {
      if (other.signerId === item.signerId && other.messageNonce !== null && other.messageNonce > item.messageNonce) {
        this.store.append({ t: 'failed', digest: other.digest, error: `earlier message for this signer failed (nonce ${item.messageNonce}); resubmit with the right nonce` });
        this.notify(other.digest, null);
      }
    }
  }

  async sendRawAttempt(item, relayerNonce, gasPrice, gasLimit, calldata) {
    const tx = {
      chainId: this.chain.id,
      nonce: relayerNonce,
      gasPrice,
      gasLimit,
      to: this.cfg.contract,
      value: 0,
      data: calldata,
    };
    const signed = signLegacyTx(tx, this.cfg.privateKey);
    return { ...signed, gasPrice, relayerNonce, gasLimit };
  }

  async resend(item) {
    const last = item.attempts[item.attempts.length - 1];
    const calldata = encodeCall(item.call, item.args);
    let gasPrice = (last.gasPrice * 125n) / 100n;
    if (gasPrice > this.cfg.maxGasPriceWei) gasPrice = this.cfg.maxGasPriceWei;
    let relayerNonce = last.relayerNonce;
    const latest = await this.chain.latestNonce(this.cfg.address).catch(() => null);
    if (latest !== null && latest > relayerNonce) {
      // Our transaction nonce was used by someone else (or dropped): take a fresh one.
      this.relayerNonce = await this.chain.pendingNonce(this.cfg.address);
      relayerNonce = this.relayerNonce;
    }
    const built = await this.sendRawAttempt(item, relayerNonce, gasPrice, last.gasLimit || item.gasLimit || 300000, calldata);
    try {
      await this.chain.sendRaw(built.raw);
      if (relayerNonce >= this.relayerNonce) this.relayerNonce = relayerNonce + 1;
      this.store.append({ t: 'attempt', digest: item.digest, hash: built.hash, raw: built.raw, gasPrice: gasPrice.toString(), relayerNonce, at: Date.now(), gasLimit: last.gasLimit || item.gasLimit });
      this.log(`resent ${item.digest.slice(0, 10)} as ${built.hash.slice(0, 12)} at ${gasPrice} wei`);
      this.notify(item.digest, built.hash);
    } catch (err) {
      const msg = String(err.message || err);
      if (/already known/i.test(msg)) {
        // still in the mempool: wait another interval
        this.store.append({ t: 'attempt', digest: item.digest, hash: last.hash, raw: last.raw, gasPrice: last.gasPrice.toString(), relayerNonce: last.relayerNonce, at: Date.now(), gasLimit: last.gasLimit });
      } else if (/replacement.*underpriced|fee too low/i.test(msg) && gasPrice < this.cfg.maxGasPriceWei) {
        const higher = (gasPrice * 150n) / 100n;
        const cap = higher > this.cfg.maxGasPriceWei ? this.cfg.maxGasPriceWei : higher;
        const again = await this.sendRawAttempt(item, relayerNonce, cap, last.gasLimit || 300000, calldata);
        try {
          await this.chain.sendRaw(again.raw);
          if (relayerNonce >= this.relayerNonce) this.relayerNonce = relayerNonce + 1;
          this.store.append({ t: 'attempt', digest: item.digest, hash: again.hash, raw: again.raw, gasPrice: cap.toString(), relayerNonce, at: Date.now(), gasLimit: last.gasLimit || 300000 });
          this.notify(item.digest, again.hash);
        } catch (err2) {
          this.log('resend refused: ' + String(err2.message || err2).slice(0, 120));
        }
      } else {
        this.log('resend refused: ' + msg.slice(0, 120));
      }
    }
  }

  // -------------------------------------------------------------------- sending

  /** May the relay send right now? */
  async ready() {
    return (await this.chain.balance(this.cfg.address)) >= this.cfg.minBalanceWei;
  }

  async readSignerNonce(signerId) {
    const data = encodeCall('signerInfo', { signerId });
    const hex = await this.chain.ethCall(this.cfg.contract, data);
    const w = wordsOf(hex);
    if (w.length < 6) throw new Error('signerInfo unreadable');
    return w[3];
  }

  async sendReady() {
    const queued = this.store.queued();
    if (!queued.length) return;
    const inFlight = new Set();
    for (const it of this.store.pending()) {
      if (it.signerId !== null && it.messageNonce !== null) inFlight.add(`${it.signerId}:${it.messageNonce}`);
    }
    for (const item of queued) {
      if (this.stopped) return;
      if (item.signerId !== null && item.messageNonce !== null) {
        const key = `${item.signerId}:${item.messageNonce}`;
        if (inFlight.has(key)) continue;
        let chainNonce;
        try {
          chainNonce = await this.readSignerNonce(item.signerId);
        } catch (err) {
          continue; // chain unreachable this tick
        }
        if (BigInt(item.messageNonce) < chainNonce) {
          this.store.append({ t: 'failed', digest: item.digest, error: `stale nonce: the chain now expects ${chainNonce.toString()}` });
          this.notify(item.digest, null);
          continue;
        }
        if (BigInt(item.messageNonce) > chainNonce) continue; // wait for the earlier message
      }
      try {
        await this.sendItem(item);
      } catch (err) {
        if (err instanceof Transient) {
          this.log('waiting: ' + err.message);
          continue;
        }
        this.store.append({ t: 'failed', digest: item.digest, error: String(err.message || err).slice(0, 240) });
        this.log(`refused ${item.call}: ${String(err.message || err).slice(0, 160)}`);
        this.notify(item.digest, null);
        this.failLaterNonces(item);
      }
    }
  }

  async sendItem(item) {
    const calldata = encodeCall(item.call, item.args);
    let estimate;
    try {
      estimate = await this.chain.estimateGas(this.cfg.address, this.cfg.contract, calldata);
    } catch (err) {
      const text = String(err.message || err).slice(0, 200);
      // Only the contract itself can refuse a message for good. A chain that is busy or away is asked again.
      if (refusedByContract(err)) throw new Error('estimate failed: ' + text);
      throw new Transient('the chain gave no estimate: ' + text);
    }
    const gasLimit = Math.ceil(estimate * 13 / 10) + 20000;
    const gasPrice = await this.gasPrice();
    const balance = await this.chain.balance(this.cfg.address);
    const cost = gasPrice * BigInt(gasLimit);
    if (balance < cost) throw new Transient('relayer balance too low for this transaction');
    let relayerNonce = this.relayerNonce;
    const latest = await this.chain.latestNonce(this.cfg.address).catch(() => null);
    if (latest !== null && latest > relayerNonce) this.relayerNonce = relayerNonce = await this.chain.pendingNonce(this.cfg.address);
    let built = await this.sendRawAttempt(item, relayerNonce, gasPrice, gasLimit, calldata);
    try {
      await this.chain.sendRaw(built.raw);
    } catch (err) {
      const msg = String(err.message || err);
      if (/nonce too low/i.test(msg)) {
        this.relayerNonce = await this.chain.pendingNonce(this.cfg.address);
        built = await this.sendRawAttempt(item, this.relayerNonce, gasPrice, gasLimit, calldata);
        await this.chain.sendRaw(built.raw);
        relayerNonce = this.relayerNonce;
      } else if (/already known/i.test(msg)) {
        // another sender submitted the very same transaction; treat as sent
      } else if (/insufficient funds/i.test(msg)) {
        throw new Transient('relayer balance too low');
      } else if (!(err instanceof RpcError)) {
        // No answer is not a refusal: the transaction may be on its way. It is kept, watched and sent again if it is not.
        this.log('no answer to a sent transaction, watching it: ' + msg.slice(0, 120));
      } else if (/limit|busy|timeout|temporar|unavailable|internal/i.test(msg)) {
        throw new Transient(msg);
      } else {
        throw new Error(msg);
      }
    }
    this.relayerNonce = relayerNonce + 1;
    this.store.append({
      t: 'attempt',
      digest: item.digest,
      hash: built.hash,
      raw: built.raw,
      gasPrice: gasPrice.toString(),
      relayerNonce,
      at: Date.now(),
      gasLimit,
    });
    this.log(`${item.call} ${item.digest.slice(0, 10)} sent as ${built.hash.slice(0, 12)} (tx nonce ${relayerNonce}, gas ${gasLimit})`);
    this.notify(item.digest, built.hash);
  }
}
