#!/usr/bin/env node
// UNTIL relay. Pays gas for signed post-quantum messages; can never change what was signed.
// The key comes from UNTIL_RELAY_KEY and is never written to disk or printed.
import { loadConfig } from './config.mjs';
import { Chain } from './chain.mjs';
import { Store } from './store.mjs';
import { Sender } from './sender.mjs';
import { WalletSender } from './wallet-sender.mjs';
import { createRelayServer } from './http.mjs';

function stamp() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}
function log(line) {
  console.log(`[${stamp()}] ${line}`);
}

async function main() {
  const cfg = loadConfig(process.env);
  log(`relay account ${cfg.address} contract ${cfg.contract} rpc ${cfg.rpcUrl}`);
  log(`limits: ${cfg.maxPerIpHour}/h and ${cfg.maxPerIpDay}/day per address, ${cfg.maxPerSignerHour}/h per signer, ${cfg.maxPerDay}/day, gas ceiling ${cfg.dailyGasCeiling}/day`);
  const chain = new Chain(cfg.rpcUrl);
  const chainId = await chain.init();
  log(`connected to chain id ${chainId}`);
  if (chainId !== 196 && chainId !== 1952 && process.env.UNTIL_ALLOW_ANY_CHAIN !== '1') {
    log(`warning: chain id ${chainId} is neither X Layer mainnet 196 nor test 1952`);
  }
  const store = new Store(cfg.dataDir);
  const sender = new (cfg.byWallet ? WalletSender : Sender)(cfg, chain, store, log);
  await sender.init();
  sender.start();
  const app = { cfg, chain, store, sender, log };
  const server = createRelayServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, resolve);
  });
  log(`listening on http://${cfg.host}:${cfg.port}`);

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    log(`${signal}: stopping`);
    sender.stop();
    server.close();
    // one last save of what we know; the journal is already durable line by line
    setTimeout(() => {
      store.close();
      process.exit(0);
    }, 200).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('relay failed to start: ' + (err && err.message ? err.message : String(err)));
  process.exit(1);
});
