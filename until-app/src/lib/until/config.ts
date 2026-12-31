// The stand-in chain record. Signatures and hashes are real; only the chain is local.
// Until ../until-core is deployed these values mark every seal as made on the stand-in.
export interface ChainConfig {
  chainId: number;
  contract: string;
  standin: boolean;
  name: string;
}

export const STANDIN_CHAIN: ChainConfig = {
  chainId: 196,
  contract: '0x554e54494c000000000000000000000000000001',
  standin: true,
  name: 'UNTIL stand-in chain',
};

export const XLAYER_MAINNET = { chainId: 196, rpc: 'https://rpc.xlayer.tech', name: 'X Layer' };
export const XLAYER_TESTNET = { chainId: 1952, rpc: 'https://testrpc.xlayer.tech/terigon', name: 'X Layer test' };

export const MAX_BATCH = 1_000_000;
export const KINDS = ['letter', 'document', 'batch'] as const;
export type SealKind = 0 | 1 | 2;

/**
 * The contract this page was built for, written into it when it was put on the chain. With it the page knows where to ask
 * even when our server is gone, and refuses a server that names another contract. Empty: not on the chain yet.
 */
export const OUR_CONTRACT = ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_UNTIL_CONTRACT ?? '').toLowerCase();
