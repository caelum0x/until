// until: the command line for an office with ten thousand files.
import { CliError } from './io.mjs';
import { cmdKeys, cmdSign, cmdCheck } from './commands-sign.mjs';
import { cmdOffice } from './commands-office.mjs';
import { cmdShare, cmdHeal } from './commands-recovery.mjs';

const VERSION = '1.0.0';

const HELP = `until ${VERSION} - signatures that outlive the computers we have

  until keys [--name "Office"] [--file signer.json] [--show]
  until keys --restore "24 words" [--daily-key keyfile] [--signer-id 0x..]
  until sign <folder> --contract 0x.. [--relay http://..] [--nonce n]
             [--for-life] [--kind 0|1|2] [--valid-until unix] [--chain-id 196]
             [--rpc url] [--signer file] [--appointment appt.json]
  until check <file> <proof.until> [--on-chain] [--rpc url]
  until check <folder> [--sure 99 --share 0.1] [--block-hash 0x..] [--rpc url] [--on-chain]
  until office add-clerk [--name clerk] [--until-days 30] [--max-documents 1000]
  until office dismiss-clerk <clerkPk|name>
  until office rotate [--paper paper.json | --words "24 words"] [--signer-id 0x..]
  until office revoke <sealId> --reason "why" [--for-life]
  until office bind <address>
  until share split [--signer file | --words "24 words"] --shares 5 --threshold 3 [--out dir]
  until share recover <share files...> [--out paper.json] [--paper-pk 0x..]
  until heal shard <proof.until> [--data 4 --parity 2] [--out dir]
  until heal restore <shard files...> [--out recovered.until]

Common flags: --contract 0x.. --relay http://.. --chain-id 196 --rpc https://rpc.xlayer.tech
Environment: UNTIL_CONTRACT, UNTIL_RELAY, UNTIL_RPC_URL, UNTIL_SIGNER, UNTIL_HOME
`;

export async function main(argv) {
  const first = argv[0];
  if (!first || first === 'help' || first === '--help' || first === '-h') {
    process.stdout.write(HELP);
    return;
  }
  if (first === '--version' || first === 'version') {
    console.log(VERSION);
    return;
  }
  const rest = argv.slice(1);
  if (first === 'keys') return cmdKeys(rest);
  if (first === 'sign') return cmdSign(rest);
  if (first === 'check') return cmdCheck(rest);
  if (first === 'office') return cmdOffice(rest);
  if (first === 'share') return cmdShare(rest);
  if (first === 'heal') return cmdHeal(rest);
  throw new CliError(`unknown command: ${first}\n\n${HELP}`);
}

export async function run(argv) {
  try {
    await main(argv);
  } catch (err) {
    if (err instanceof CliError) {
      console.error('until: ' + err.message);
      process.exitCode = 1;
    } else {
      console.error('until: ' + (err && err.stack ? err.stack : String(err)));
      process.exitCode = 1;
    }
  }
}
