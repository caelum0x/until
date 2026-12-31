// The gas table of the judges' page: runs until-core's own measurement (compiled SealBook against X Layer's real
// built-in checks, a read-only eth_call, nothing sent) and writes down what it said, when and from which source.
// node scripts/gas.mjs
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CORE = fileURLToPath(new URL('../../until-core/', import.meta.url));
const SCRIPT = 'scripts/prove-mainnet.mjs';
const said = execFileSync(process.execPath, [SCRIPT], { cwd: CORE, encoding: 'utf8', timeout: 240_000 });
const gas = Object.fromEntries([...(said.split('Gas (measured')[1] ?? '').matchAll(/^\s*(\d+) (\w+)$/gm)].map(([, n, name]) => [name, Number(n)]));
const all = /All (\d+) checks passed/.exec(said), block = /mainnet 196, block (\d+), timestamp (\d+)/.exec(said);
if (!all || !block || !gas.enroll) throw new Error('the measurement did not say what was expected');
const out = {
  source: `until-core/${SCRIPT}`,
  contract: 'until-core/contracts/src/SealBook.sol',
  contractSha256: createHash('sha256').update(readFileSync(CORE + 'contracts/src/SealBook.sol')).digest('hex'),
  block: Number(block[1]), at: Number(block[2]), checks: Number(all[1]), gas,
};
writeFileSync(new URL('../src/data/gas.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(out);
