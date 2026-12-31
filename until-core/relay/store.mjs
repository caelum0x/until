// Durable journal of everything the relay accepted. One JSON line per change, fsynced before
// the HTTP answer. A restart replays the journal and keeps every byte.
import { mkdirSync, openSync, writeSync, fsyncSync, closeSync, readFileSync, existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function dayStart(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'journal.jsonl');
    this.items = new Map(); // digest -> item
    this.byTx = new Map(); // tx hash -> digest
    this.fd = null;
    this.load();
    this.compact();
    this.fd = openSync(this.file, 'a');
  }

  load() {
    if (!existsSync(this.file)) return;
    const lines = readFileSync(this.file, 'utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue; // a torn last line after a crash is ignored; it was never acknowledged
      }
      this.replay(r);
    }
  }

  replay(r) {
    if (r.t === 'accept') {
      if (!this.items.has(r.digest)) {
        this.items.set(r.digest, {
          digest: r.digest,
          call: r.call,
          args: r.args,
          ip: r.ip || '',
          at: r.at,
          signerId: r.signerId || null,
          messageNonce: r.messageNonce === undefined ? null : r.messageNonce,
          status: 'queued',
          tx: null,
          attempts: [],
          sealId: null,
          block: null,
          blockTime: null,
          gasUsed: null,
          gasLimit: null,
          error: null,
        });
      }
    } else if (r.t === 'attempt') {
      const it = this.items.get(r.digest);
      if (!it) return;
      it.attempts.push({ hash: r.hash, raw: r.raw, gasPrice: BigInt(r.gasPrice), relayerNonce: r.relayerNonce, at: r.at, gasLimit: r.gasLimit });
      it.tx = r.hash;
      it.status = 'sent';
      it.gasLimit = r.gasLimit;
      it.error = null;
      this.byTx.set(r.hash, r.digest);
    } else if (r.t === 'mined') {
      const it = this.items.get(r.digest);
      if (!it) return;
      it.status = r.ok ? 'confirmed' : 'failed';
      it.tx = r.hash;
      it.block = r.block;
      it.blockTime = r.blockTime;
      it.gasUsed = r.gasUsed;
      it.sealId = r.sealId === undefined ? null : r.sealId;
      if (!r.ok) it.error = r.error || 'transaction reverted';
    } else if (r.t === 'failed') {
      const it = this.items.get(r.digest);
      if (!it) return;
      it.status = 'failed';
      it.error = r.error || 'failed';
    }
  }

  append(record) {
    const line = JSON.stringify(record) + '\n';
    writeSync(this.fd, line);
    fsyncSync(this.fd);
    this.replay(record);
  }

  // Rewrite the journal as a compact snapshot of the current state (same records, no history).
  compact() {
    const lines = [];
    for (const it of this.items.values()) {
      lines.push(JSON.stringify({ t: 'accept', digest: it.digest, call: it.call, args: it.args, ip: it.ip, at: it.at, signerId: it.signerId, messageNonce: it.messageNonce }));
      for (const a of it.attempts) {
        lines.push(JSON.stringify({ t: 'attempt', digest: it.digest, hash: a.hash, raw: a.raw, gasPrice: a.gasPrice.toString(), relayerNonce: a.relayerNonce, at: a.at, gasLimit: a.gasLimit }));
      }
      if (it.status === 'confirmed' || it.status === 'failed') {
        if (it.attempts.length) {
          lines.push(JSON.stringify({ t: 'mined', digest: it.digest, hash: it.tx, ok: it.status === 'confirmed', block: it.block, blockTime: it.blockTime, gasUsed: it.gasUsed, sealId: it.sealId, error: it.error }));
        } else {
          lines.push(JSON.stringify({ t: 'failed', digest: it.digest, error: it.error }));
        }
      }
    }
    const tmp = this.file + '.tmp';
    writeFileSync(tmp, lines.join('\n') + (lines.length ? '\n' : ''));
    renameSync(tmp, this.file);
  }

  close() {
    if (this.fd !== null) {
      closeSync(this.fd);
      this.fd = null;
    }
  }

  get(digest) {
    return this.items.get(digest) || null;
  }

  itemByTx(hash) {
    const d = this.byTx.get(hash);
    if (d) return this.items.get(d) || null;
    for (const it of this.items.values()) {
      if (it.tx === hash) return it;
    }
    return null;
  }

  queued() {
    return [...this.items.values()].filter((it) => it.status === 'queued').sort((a, b) => a.at - b.at);
  }

  pending() {
    return [...this.items.values()].filter((it) => it.status === 'sent');
  }

  countToday(now) {
    const start = dayStart(now);
    let n = 0;
    for (const it of this.items.values()) if (it.at >= start) n++;
    return n;
  }

  countIp(ip, since) {
    let n = 0;
    for (const it of this.items.values()) if (it.ip === ip && it.at >= since) n++;
    return n;
  }

  countSigner(signerId, since) {
    let n = 0;
    for (const it of this.items.values()) if (it.signerId === signerId && it.at >= since) n++;
    return n;
  }

  gasReservedToday(now) {
    const start = dayStart(now);
    let gas = 0;
    for (const it of this.items.values()) {
      if (it.at < start) continue;
      if (it.status === 'confirmed') gas += it.gasUsed || 0;
      else if (it.status === 'sent' || it.status === 'queued') gas += it.gasLimit || 250000;
    }
    return gas;
  }
}
