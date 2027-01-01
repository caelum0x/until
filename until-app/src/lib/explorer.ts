// Where anybody sees the same on X Layer's own explorer, without us.
const BASE = 'https://web3.okx.com/explorer/x-layer/evm';

/** The explorer files what a smart wallet sends under the token, not under "transactions" of the contract. */
export const tokenPage = (contract: string) => `${BASE}/token/${contract}`;
export const contractPage = (contract: string) => `${BASE}/address/${contract}`;
export const txPage = (hash: string) => `${BASE}/tx/${hash}`;
/** Sourcify compared the running code with our source: exact match, 1 January 2027. */
export const sourcePage = (contract: string) => `https://repo.sourcify.dev/196/${contract}`;
