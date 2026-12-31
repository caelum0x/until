// Reading SealBook straight from the chain, with nothing in between. The visitor's browser uses it so that the answer to
// "is it still the same?" does not come from us, and our server uses the very same lines, so both read alike.
import { abiEncode } from './abi.ts';
import { bigintToBytes32, bytesToBigint, concatBytes, fromHex0x, parseUint, toHex } from './bytes.ts';
import { keccakUtf8 } from './hash.ts';
import { ChainError, normalizeSealId } from './sealbook.ts';

const selector = (signature: string) => keccakUtf8(signature).slice(0, 4);
const word = (hex: string, n: number) => fromHex0x(hex).slice(n * 32, n * 32 + 32);
const number = (hex: string, n: number) => Number(bytesToBigint(word(hex, n)));

export interface ReadSeal {
  id: string; signerId: string; root: string; sealedAt: number; validUntil: number; count: number; kind: 0 | 1 | 2;
  forLife: boolean; revoked: boolean; reasonHash: string | null; revokedAt: number | null;
}
export interface ReadSigner { signerId: string; dailyPkHash: string; paperPk: string; nonce: string; epoch: number; enrolledAt: number; sealed: boolean; tokenId: string }
export interface ReadClerk { until: number; maxDocuments: number; usedDocuments: number; dismissedAt: number | null; epoch: number }

/** The chain said no, or said nonsense. Anything else that goes wrong means that nobody answered. */
class Refused extends Error {}

export class ChainReader {
  readonly rpc: string;
  readonly contract: string;
  private tries: number;
  private patience: number;

  constructor(rpc: string, contract: string, { tries = 4, patience = 15_000 } = {}) {
    this.rpc = rpc; this.contract = contract; this.tries = tries; this.patience = patience;
  }

  async ask<T = string>(method: string, params: unknown[]): Promise<T> {
    for (let turn = 1; ; turn++) {
      try {
        const res = await fetch(this.rpc, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(this.patience),
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        const said = await res.json() as { result?: T; error?: { message?: string } };
        if (said.error) throw new Refused(said.error.message ?? 'the chain refused the question');
        if (said.result === undefined || said.result === null) throw new Refused('the chain gave an empty answer');
        return said.result;
      } catch (e) {
        if (e instanceof Refused) throw e;
        if (turn >= this.tries) throw new ChainError('unreachable', 'the chain does not answer', 'try again in a minute');
        await new Promise((r) => setTimeout(r, 250 * turn));
      }
    }
  }

  private read(signature: string, types: string[] = [], values: unknown[] = []): Promise<string> {
    return this.ask('eth_call', [{ to: this.contract, data: toHex(concatBytes(selector(signature), abiEncode(types, values))) }, 'latest']);
  }

  async sealCount(): Promise<number> {
    return number(await this.read('sealCount()'), 0);
  }

  /** null: the chain has no seal with this number. */
  async seal(id: string): Promise<ReadSeal | null> {
    let n: string;
    try { n = normalizeSealId(id); } catch { return null; }
    const w = await this.read('sealInfo(uint256)', ['uint256'], [n]).catch((e) => { if (e instanceof Refused) return null; throw e; });
    if (!w) return null;
    const revoked = number(w, 7) === 1, gone = revoked ? await this.read('revocation(uint256)', ['uint256'], [n]) : null;
    return {
      id: n, signerId: toHex(word(w, 0)), root: toHex(word(w, 1)), sealedAt: number(w, 2), validUntil: number(w, 3), count: number(w, 4), kind: number(w, 5) as 0 | 1 | 2,
      forLife: number(w, 6) === 1, revoked, reasonHash: gone && toHex(word(gone, 0)), revokedAt: gone ? number(gone, 1) : null,
    };
  }

  /** null: never enrolled. */
  async signer(id: string): Promise<ReadSigner | null> {
    const w = await this.read('signerInfo(bytes32)', ['bytes32'], [id]), enrolledAt = number(w, 2), signerId = id.toLowerCase();
    if (!enrolledAt) return null;
    return {
      signerId, dailyPkHash: toHex(word(w, 0)), paperPk: toHex(word(w, 1)), enrolledAt, nonce: String(bytesToBigint(word(w, 3))),
      sealed: number(w, 4) > 0, epoch: number(w, 5), tokenId: String(bytesToBigint(fromHex0x(signerId))),
    };
  }

  /** 0 unknown, 1 stands, 2 taken back, 3 run out, 4 not in it: the contract's own word. */
  async check(id: string, leaf: string, path: string[]): Promise<number> {
    const head = abiEncode(['uint256', 'bytes32', 'uint256'], [String(parseUint(id, 'sealId')), leaf, 96]);
    const data = concatBytes(selector('check(uint256,bytes32,bytes32[])'), head, bigintToBytes32(BigInt(path.length)), ...path.map((p) => fromHex0x(p, 32)));
    return number(await this.ask('eth_call', [{ to: this.contract, data: toHex(data) }, 'latest']), 0);
  }

  async clerk(signerId: string, pkHash: string): Promise<ReadClerk | null> {
    const w = await this.read('clerkInfo(bytes32,bytes32)', ['bytes32', 'bytes32'], [signerId, pkHash]);
    return number(w, 4) ? { until: number(w, 1), maxDocuments: number(w, 2), usedDocuments: number(w, 3), dismissedAt: number(w, 0) ? null : 0, epoch: number(w, 5) } : null;
  }

  async timeOf(block: number): Promise<number> {
    return Number(BigInt((await this.ask<{ timestamp: string }>('eth_getBlockByNumber', [`0x${block.toString(16)}`, false])).timestamp));
  }
}
