// Minimal JSON-RPC client for the relay. No framework, no extra service.
import { bytesToHex, hexToBytes } from '../lib/src/bytes.mjs';

export class RpcError extends Error {
  constructor(method, message, code, data) {
    super(`${method}: ${message}`);
    this.method = method;
    this.code = code;
    this.data = data;
  }
}

export class Chain {
  constructor(rpcUrl) {
    this.rpcUrl = rpcUrl;
    this.id = 0;
  }

  async call(method, params) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(this.rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(20000),
        });
        const json = await res.json();
        if (json.error) throw new RpcError(method, json.error.message || 'error', json.error.code, json.error.data);
        return json.result;
      } catch (err) {
        lastError = err;
        if (err instanceof RpcError) throw err;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  async init() {
    this.id = Number(BigInt(await this.call('eth_chainId', [])));
    return this.id;
  }

  async ethCall(to, data) {
    return this.call('eth_call', [{ to, data }, 'latest']);
  }

  async estimateGas(from, to, data) {
    return Number(BigInt(await this.call('eth_estimateGas', [{ from, to, data }])));
  }

  async sendRaw(raw) {
    return this.call('eth_sendRawTransaction', [raw]);
  }

  async receipt(hash) {
    return this.call('eth_getTransactionReceipt', [hash]);
  }

  async pendingNonce(address) {
    return Number(BigInt(await this.call('eth_getTransactionCount', [address, 'pending'])));
  }

  async latestNonce(address) {
    return Number(BigInt(await this.call('eth_getTransactionCount', [address, 'latest'])));
  }

  async gasPrice() {
    return BigInt(await this.call('eth_gasPrice', []));
  }

  async balance(address) {
    return BigInt(await this.call('eth_getBalance', [address, 'latest']));
  }

  async block(numberOrHash) {
    return this.call('eth_getBlockByNumber', [typeof numberOrHash === 'number' ? '0x' + numberOrHash.toString(16) : numberOrHash, false]);
  }
}

export function hexToNumber(hex) {
  if (!hex) return null;
  return Number(BigInt(hex));
}
