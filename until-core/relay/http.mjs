// The relay's HTTP surface: two GETs and one POST, JSON only, no framework.
import { createServer } from 'node:http';
import { HttpError, validateCall, digestOnly } from './validate.mjs';
import { dayStart } from './store.mjs';

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    ...extraHeaders,
  });
  res.end(text);
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, `request body over ${maxBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

export function createRelayServer(app) {
  const { cfg, chain, store, sender, log } = app;

  async function handleSend(req, res) {
    const ip = clientIp(req, cfg.trustProxy);
    const text = await readBody(req, cfg.maxBodyBytes);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, 'body is not JSON');
    }
    if (!body || typeof body !== 'object') throw new HttpError(400, 'body must be a JSON object');
    const call = body.call;
    const args = body.args;
    const now = Date.now();
    // The same signed message only once: a replay gets the first answer, even after the
    // nonce or seal state has moved on. The digest is pure, so this costs no chain read.
    const earlyDigest = digestOnly(chain.id, cfg.contract, call, args);
    if (earlyDigest) {
      const seen = store.get(earlyDigest);
      if (seen) {
        return sendJson(res, 200, {
          tx: seen.tx,
          state: seen.status === 'confirmed' ? 'confirmed' : seen.status === 'failed' ? 'failed' : seen.tx ? 'pending' : 'queued',
          sealId: seen.sealId === null ? null : Number(seen.sealId),
          duplicate: true,
        });
      }
    }
    const checked = await validateCall(chain, cfg.contract, call, args, now);

    const existing = store.get(checked.digest);
    if (existing) {
      return sendJson(res, 200, {
        tx: existing.tx,
        state: existing.status === 'confirmed' ? 'confirmed' : existing.status === 'failed' ? 'failed' : existing.tx ? 'pending' : 'queued',
        sealId: existing.sealId === null ? null : Number(existing.sealId),
        duplicate: true,
      });
    }

    // Limits: per address and hour, per address and day, per signer and hour, whole relay per day,
    // and a ceiling of gas per day.
    const hourAgo = now - 3600 * 1000;
    if (store.countIp(ip, hourAgo) >= cfg.maxPerIpHour) throw new HttpError(429, `limit: ${cfg.maxPerIpHour} messages per hour from this address`);
    if (store.countIp(ip, dayStart(now)) >= cfg.maxPerIpDay) throw new HttpError(429, `limit: ${cfg.maxPerIpDay} messages per day from this address`);
    if (checked.signerId && store.countSigner(checked.signerId, hourAgo) >= cfg.maxPerSignerHour) throw new HttpError(429, `limit: ${cfg.maxPerSignerHour} messages per hour for this signer`);
    if (store.countToday(now) >= cfg.maxPerDay) throw new HttpError(429, 'limit: the relay is full for today');
    if (store.gasReservedToday(now) >= cfg.dailyGasCeiling) throw new HttpError(429, 'limit: the relay reached its gas ceiling for today');

    store.append({
      t: 'accept',
      digest: checked.digest,
      call,
      args,
      ip,
      at: now,
      signerId: checked.signerId,
      messageNonce: checked.messageNonce,
    });

    const tickPromise = sender.tick();
    const tx = await sender.waitForAttempt(checked.digest, cfg.sendWaitMs || 12000);
    tickPromise.catch(() => {});
    const item = store.get(checked.digest);
    sendJson(res, 200, {
      tx,
      state: item.status === 'confirmed' ? 'confirmed' : item.status === 'failed' ? 'failed' : tx ? 'pending' : 'queued',
      sealId: item.sealId === null ? null : Number(item.sealId),
    });
  }

  async function handleTx(res, hash) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new HttpError(400, 'tx hash must be 0x followed by 64 hex characters');
    const item = store.itemByTx(hash.toLowerCase()) || store.itemByTx(hash);
    if (!item) return sendJson(res, 200, { state: 'unknown', sealId: null, block: null });
    const state = item.status === 'confirmed' ? 'confirmed' : item.status === 'failed' ? 'failed' : item.tx ? 'pending' : 'queued';
    sendJson(res, 200, {
      state,
      sealId: item.sealId === null ? null : Number(item.sealId),
      block: item.block === null ? null : item.block,
      call: item.call,
      error: item.error || undefined,
    });
  }

  async function handleHealth(res) {
    let balanceOk = false;
    try {
      balanceOk = await sender.ready();
    } catch {
      balanceOk = false;
    }
    const leftToday = Math.max(0, cfg.maxPerDay - store.countToday(Date.now()));
    sendJson(res, 200, { left_today: leftToday, balance_ok: balanceOk });
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://relay.local');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '600',
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/v1/health') return await handleHealth(res);
      if (req.method === 'GET' && url.pathname.startsWith('/v1/tx/')) {
        return await handleTx(res, decodeURIComponent(url.pathname.slice('/v1/tx/'.length)));
      }
      if (req.method === 'POST' && url.pathname === '/v1/send') return await handleSend(req, res);
      if (url.pathname === '/v1/send' || url.pathname === '/v1/health' || url.pathname.startsWith('/v1/tx/')) {
        return sendJson(res, 405, { error: 'method not allowed' });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: err.message, ...err.extra });
      } else {
        log('request error: ' + (err && err.stack ? err.stack : String(err)));
        if (!res.headersSent) sendJson(res, 500, { error: 'relay error' });
        else res.end();
      }
    }
  });
  server.requestTimeout = 120000;
  server.headersTimeout = 30000;
  return server;
}
