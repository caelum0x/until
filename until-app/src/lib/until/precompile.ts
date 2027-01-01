// X Layer checks post-quantum signatures itself, at two built-in addresses. Anybody may ask them: this browser does, without our server.
import { ethCallRequest as mlCall, encodeVerifyInput as mlInput, decodeOutput as mlOutput } from '../xlayer-pqc/ml-dsa/index.js';
import { ethCallRequest as slhCall, encodeVerifyInput as slhInput, decodeOutput as slhOutput } from '../xlayer-pqc/slh-dsa/index.js';
import { XLAYER_MAINNET } from './config.ts';

export type Key = 'daily' | 'paper';
const WAIT = 12_000;

/** true: X Layer says the signature is good. false: it says it is not. It throws when the chain gives no answer: silence is never a yes. */
export async function askXLayer(key: Key, publicKey: Uint8Array, digest: Uint8Array, signature: Uint8Array, rpc = XLAYER_MAINNET.rpc): Promise<boolean> {
  const call = key === 'daily' ? mlCall(mlInput(publicKey, signature, digest)) : slhCall(slhInput(publicKey, digest, signature));
  const res = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(WAIT), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [call, 'latest'] }) });
  const said = await res.json() as { result?: string; error?: { message?: string } };
  if (typeof said.result !== 'string') throw new Error(said.error?.message ?? 'X Layer gave no answer');
  return key === 'daily' ? mlOutput(said.result) : slhOutput(said.result);
}
