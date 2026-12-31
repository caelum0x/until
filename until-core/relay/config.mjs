// Relay settings from the environment. The private key is read here and never logged or written.
import { parsePrivateKey, addressOf } from './tx.mjs';
import { DEFAULT_RPC } from '../lib/src/digest.mjs';

function num(env, name, fallback) {
  const v = env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
  return n;
}

function addr(env, name, required) {
  const v = env[name];
  if (!v) {
    if (required) throw new Error(`${name} is required`);
    return null;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} must be a 0x address`);
  return v;
}

export function loadConfig(env = process.env) {
  const byWallet = env.UNTIL_SENDER === 'wallet'; // an OKX Agentic Wallet sends; there is no key here at all
  if (!byWallet && !env.UNTIL_RELAY_KEY) throw new Error('UNTIL_RELAY_KEY is required (the relayer account private key)');
  const privateKey = byWallet ? null : parsePrivateKey(env.UNTIL_RELAY_KEY);
  const contract = addr(env, 'UNTIL_CONTRACT', true);
  const cfg = {
    rpcUrl: env.UNTIL_RPC_URL || DEFAULT_RPC,
    contract,
    privateKey,
    address: byWallet ? addr(env, 'UNTIL_WALLET', true) : addressOf(privateKey),
    byWallet,
    walletProgram: env.UNTIL_WALLET_PROGRAM || 'onchainos',
    host: env.UNTIL_HOST || '127.0.0.1',
    port: num(env, 'UNTIL_PORT', 8787),
    dataDir: env.UNTIL_RELAY_DATA || '.relay',
    tickMs: num(env, 'UNTIL_TICK_MS', 1500),
    resendMs: num(env, 'UNTIL_RESEND_MS', byWallet ? 90000 : 15000),
    maxPerIpHour: num(env, 'UNTIL_MAX_PER_IP_HOUR', 20),
    maxPerIpDay: num(env, 'UNTIL_MAX_PER_IP_DAY', 100),
    maxPerSignerHour: num(env, 'UNTIL_MAX_PER_SIGNER_HOUR', 100),
    maxPerDay: num(env, 'UNTIL_MAX_PER_DAY', 2000),
    dailyGasCeiling: num(env, 'UNTIL_DAILY_GAS_CEILING', 50_000_000),
    minBalanceWei: BigInt(env.UNTIL_MIN_BALANCE_WEI || '1000000000000000'),
    minGasPriceWei: BigInt(env.UNTIL_MIN_GAS_PRICE_WEI || '0'),
    maxGasPriceWei: BigInt(env.UNTIL_MAX_GAS_PRICE_WEI || '50000000000'),
    confirmations: num(env, 'UNTIL_CONFIRMATIONS', 1),
    maxBodyBytes: num(env, 'UNTIL_MAX_BODY_BYTES', 512 * 1024),
    trustProxy: env.UNTIL_TRUST_PROXY === '1',
  };
  if (cfg.port < 1 || cfg.port > 65535) throw new Error('UNTIL_PORT out of range');
  return cfg;
}
