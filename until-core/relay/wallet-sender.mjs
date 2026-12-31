// The same queue, sent by an OKX Agentic Wallet. On X Layer that wallet pays no gas, so the relay needs no coin and holds
// no key: UNTIL_SENDER=wallet. The wallet cannot change a message, just as the relay's own key cannot.
import { execFile } from 'node:child_process';
import { encodeCall } from '../lib/src/calls.mjs';
import { Sender, Transient, refusedByContract } from './sender.mjs';

const SESSION_FOR = 60_000; // ms an answer about the sign-in is believed

/** Runs the wallet's program. Always an object: { ok, data } or { ok: false, error }. Nothing it prints is logged whole. */
export function askWallet(program, args, timeoutMs = 60_000) {
  return new Promise((resolve) => {
    execFile(program, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1 << 26 }, (err, stdout, stderr) => {
      try { resolve(JSON.parse(stdout)); } catch {
        resolve({ ok: false, error: String(stderr || err?.code || 'no answer').trim().slice(0, 200), silent: err?.killed === true });
      }
    });
  });
}

export class WalletSender extends Sender {
  constructor(cfg, chain, store, log, ask = (args) => askWallet(cfg.walletProgram, args)) {
    super(cfg, chain, store, log);
    this.ask = ask;
    this.session = { at: 0, ok: false };
    this.restUntil = 0; // after a refusal of the service the queue rests, it is not hammered
    this.misses = 0;
  }

  async init() {
    if (!(await this.ready())) this.log('the wallet is not signed in: messages are kept and go out once it is');
  }

  async ready() {
    if (Date.now() - this.session.at < SESSION_FOR) return this.session.ok;
    const said = await this.ask(['wallet', 'status']);
    this.session = { at: Date.now(), ok: said.data?.loggedIn === true };
    return this.session.ok;
  }

  /** The bundle around our call succeeds even when our call inside it did not. Only a line written by the contract counts. */
  didWork(receipt) {
    return super.didWork(receipt) && (receipt.logs || []).some((l) => String(l.address).toLowerCase() === this.cfg.contract.toLowerCase());
  }

  async sendItem(item) {
    if (Date.now() < this.restUntil) throw new Transient('the wallet service rests');
    const calldata = encodeCall(item.call, item.args);
    let gas;
    try { gas = await this.chain.estimateGas(this.cfg.address, this.cfg.contract, calldata); } catch (err) {
      const text = String(err.message || err).slice(0, 200);
      if (refusedByContract(err)) throw new Error('estimate failed: ' + text); // the contract's no is final
      throw new Transient('the chain gave no estimate: ' + text);
    }
    await this.send(item, calldata, gas);
  }

  /** A message sent twice does nothing twice: the contract counts its number once. */
  async resend(item) {
    if (Date.now() < this.restUntil) return;
    await this.send(item, encodeCall(item.call, item.args), item.gasLimit || 300000).catch((err) => this.log('resend: ' + err.message));
  }

  async send(item, calldata, gas) {
    if (!(await this.ready())) throw new Transient('the wallet is not signed in');
    const said = await this.ask(['wallet', 'contract-call', '--to', this.cfg.contract, '--chain', String(this.chain.id), '--input-data', calldata]);
    const hash = said.data?.txHash;
    if (!/^0x[0-9a-fA-F]{64}$/.test(String(hash))) {
      this.misses++;
      this.session.at = 0; // ask again whether we are signed in
      this.restUntil = Date.now() + Math.min(300_000, 5_000 * 2 ** Math.min(this.misses, 6));
      throw new Transient('the wallet did not send: ' + String(said.error || said.msg || 'no reason').slice(0, 160));
    }
    this.misses = 0;
    this.store.append({ t: 'attempt', digest: item.digest, hash: hash.toLowerCase(), raw: '', gasPrice: '0', relayerNonce: 0, at: Date.now(), gasLimit: gas });
    this.log(`${item.call} ${item.digest.slice(0, 10)} sent as ${hash.slice(0, 12)} by the wallet, free of gas`);
    this.notify(item.digest, hash.toLowerCase());
  }
}
