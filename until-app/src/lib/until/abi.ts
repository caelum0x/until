// Signed messages, exactly as until-core computes them (INTERFACE.md, 30 December):
// keccak256(abi.encode(keccak256("until.v1.<function>"), chainid, contract, args...))
// where args are all declared arguments except the verifying public keys and the signatures.
import { keccak, keccakUtf8 } from './hash.ts';
import { concatBytes, toHex, fromHex0x, bigintToBytes32, utf8, parseUint, clampInt, normalizeHex } from './bytes.ts';

export const CALL_NAMES = ['enroll', 'seal', 'sealForLife', 'rotate', 'appoint', 'dismiss', 'revoke', 'revokeForLife', 'bind'] as const;
export type CallName = (typeof CALL_NAMES)[number];

export interface ChainRef {
  chainId: number;
  contract: string;
}

export const SIGNED_FIELDS: Record<CallName, ReadonlyArray<readonly [string, string]>> = {
  enroll: [['paperPk', 'bytes32']],
  seal: [
    ['signerId', 'bytes32'], ['root', 'bytes32'], ['count', 'uint32'],
    ['kind', 'uint8'], ['validUntil', 'uint64'], ['nonce', 'uint256'],
  ],
  sealForLife: [
    ['signerId', 'bytes32'], ['root', 'bytes32'], ['count', 'uint32'],
    ['kind', 'uint8'], ['validUntil', 'uint64'], ['nonce', 'uint256'],
  ],
  rotate: [['signerId', 'bytes32'], ['newDailyPk', 'bytes'], ['epoch', 'uint32']],
  appoint: [
    ['signerId', 'bytes32'], ['clerkPk', 'bytes'], ['until', 'uint64'],
    ['maxDocuments', 'uint32'], ['nonce', 'uint256'],
  ],
  dismiss: [['signerId', 'bytes32'], ['clerkPk', 'bytes'], ['nonce', 'uint256']],
  revoke: [['sealId', 'uint256'], ['reasonHash', 'bytes32'], ['nonce', 'uint256']],
  revokeForLife: [['sealId', 'uint256'], ['reasonHash', 'bytes32'], ['nonce', 'uint256']],
  bind: [['signerId', 'bytes32'], ['to', 'address'], ['nonce', 'uint256']],
};

export const CALL_FIELDS: Record<CallName, readonly string[]> = {
  enroll: ['dailyPk', 'paperPk', 'dailySig'],
  seal: ['signerId', 'root', 'count', 'kind', 'validUntil', 'nonce', 'dailyPk', 'dailySig'],
  sealForLife: ['signerId', 'root', 'count', 'kind', 'validUntil', 'nonce', 'dailyPk', 'dailySig', 'paperSig'],
  rotate: ['signerId', 'newDailyPk', 'epoch', 'paperSig'],
  appoint: ['signerId', 'clerkPk', 'until', 'maxDocuments', 'nonce', 'dailyPk', 'dailySig'],
  dismiss: ['signerId', 'clerkPk', 'nonce', 'dailyPk', 'dailySig'],
  revoke: ['sealId', 'reasonHash', 'nonce', 'dailyPk', 'dailySig'],
  revokeForLife: ['sealId', 'reasonHash', 'nonce', 'dailyPk', 'dailySig', 'paperSig'],
  bind: ['signerId', 'to', 'nonce', 'dailyPk', 'dailySig'],
};

export function functionHash(name: CallName): Uint8Array {
  return keccakUtf8(`until.v1.${name}`);
}

function staticWord(type: string, value: unknown): Uint8Array {
  switch (type) {
    case 'bytes32':
      if (typeof value === 'string') return fromHex0x(value, 32);
      if (value instanceof Uint8Array && value.length === 32) return value;
      throw new Error('bytes32 expected');
    case 'address': {
      const b = typeof value === 'string' ? fromHex0x(value, 20) : (value as Uint8Array);
      if (!(b instanceof Uint8Array) || b.length !== 20) throw new Error('address expected');
      const out = new Uint8Array(32);
      out.set(b, 12);
      return out;
    }
    case 'uint256': return bigintToBytes32(parseUint(value, 'uint256'));
    case 'uint64': return bigintToBytes32(BigInt(clampInt(Number(value), 0, Number.MAX_SAFE_INTEGER, 'uint64')));
    case 'uint32': return bigintToBytes32(BigInt(clampInt(value, 0, 0xffffffff, 'uint32')));
    case 'uint8': return bigintToBytes32(BigInt(clampInt(value, 0, 255, 'uint8')));
    case 'bool': return bigintToBytes32(value ? 1n : 0n);
    default: throw new Error(`unsupported ABI type ${type}`);
  }
}

export function abiEncodeStatic(types: string[], values: unknown[]): Uint8Array {
  if (types.length !== values.length) throw new Error('ABI type/value count mismatch');
  return concatBytes(...types.map((t, i) => staticWord(t, values[i])));
}

function normalizeBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'string') return fromHex0x(v);
  throw new Error('bytes expected');
}

export function abiEncode(types: string[], values: unknown[]): Uint8Array {
  if (types.length !== values.length) throw new Error('ABI type/value count mismatch');
  const hasDynamic = types.some((t) => t === 'bytes' || t === 'string');
  if (!hasDynamic) return abiEncodeStatic(types, values);
  const heads: Uint8Array[] = [];
  const tails: Uint8Array[] = [];
  let tailLen = 0;
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    if (t === 'bytes' || t === 'string') {
      const raw = t === 'string' ? utf8(String(values[i])) : normalizeBytes(values[i]);
      const padded = new Uint8Array(32 + Math.ceil(raw.length / 32) * 32);
      padded.set(bigintToBytes32(BigInt(raw.length)), 0);
      padded.set(raw, 32);
      heads.push(bigintToBytes32(BigInt(types.length * 32 + tailLen)));
      tails.push(padded);
      tailLen += padded.length;
    } else {
      heads.push(staticWord(t, values[i]));
    }
  }
  return concatBytes(...heads, ...tails);
}

export function digestOf(name: CallName, chain: ChainRef, args: Record<string, unknown>): Uint8Array {
  const fields = SIGNED_FIELDS[name];
  const types = ['bytes32', 'uint256', 'address', ...fields.map(([, t]) => t)];
  const values: unknown[] = [
    functionHash(name),
    chain.chainId,
    chain.contract,
    ...fields.map(([k]) => {
      if (args[k] === undefined) throw new Error(`missing argument ${k} for ${name}`);
      return args[k];
    }),
  ];
  return keccak(abiEncode(types, values));
}

export function digestHex(name: CallName, chain: ChainRef, args: Record<string, unknown>): string {
  return toHex(digestOf(name, chain, args));
}

export function encodeCall(name: CallName, chain: ChainRef, args: Record<string, unknown>): {
  call: CallName;
  args: Record<string, unknown>;
  digest: string;
} {
  if (!CALL_NAMES.includes(name)) throw new Error(`unknown call ${name}`);
  const clean: Record<string, unknown> = {};
  for (const field of CALL_FIELDS[name]) {
    if (args[field] === undefined) throw new Error(`missing argument ${field} for ${name}`);
    clean[field] = args[field];
  }
  return { call: name, args: clean, digest: digestHex(name, chain, clean) };
}

export function isCallName(s: unknown): s is CallName {
  return typeof s === 'string' && (CALL_NAMES as readonly string[]).includes(s);
}

export { normalizeHex };
