# UNTIL

[![sealed on X Layer](https://until.ereboslab.com/s/18/badge.svg)](https://until.ereboslab.com/s/18)

**Signatures that still hold in 2050.** https://until.ereboslab.com

Every signature we put under a contract today has an end date. The American standards office gives up RSA, ECDSA and EdDSA after 2030 and forbids them after 2035 ([NIST IR 8547](https://doi.org/10.6028/NIST.IR.8547)). A house is sold for longer than that. So is a diploma earned, and a letter to your child written.

UNTIL puts a seal on it that was made to last, and X Layer remembers when.

- **For everybody:** write a letter to 2050, press the wax. No account, no wallet, no coin.
- **For offices:** drop a signed PDF. It says how many years its signature is short. One press seals it, or a folder of a thousand.
- **For developers:** [until-press](https://github.com/caelum0x/until-press) puts a contract on X Layer for free, from Claude, Codex or the command line.

## It stands on X Layer

| | |
|---|---|
| Contract | [`0xaa622e398cf3844b891306678203565ec88986b0`](https://www.okx.com/web3/explorer/xlayer/address/0xaa622e398cf3844b891306678203565ec88986b0) |
| Created | [31 December 2026](https://www.okx.com/web3/explorer/xlayer/tx/0x81214712fde47f4c7fd2f76d1b1b88d134e8327aedae68e558193e1973c7c8da), 3,385,753 gas at a price of 0 |
| Seal 1 | [our own test](https://www.okx.com/web3/explorer/xlayer/tx/0x740f7ea078e5d2ddae14a00806bb2be63fc2b35f292ee75c3780d54c9b31d2d6), confirmed after 1.5 seconds |
| Owner | nobody. It cannot be changed, stopped or emptied, and it holds no money |

The contract does not carry a signature check of its own. It asks the two checks built into X Layer: ML-DSA-65 for every seal, and SLH-DSA-SHA2-128s, a second kind of mathematics, for the seals that are for life.

## Repeat it yourself

Node 22 and [Foundry](https://getfoundry.sh). Nothing here needs a wallet or a key.

```
cd until-core && npm ci

# 1. The code on the chain is the code in this folder
forge build && npx -y github:caelum0x/until-press prove build/SealBook.sol/SealBook.json 0xaa622e398cf3844b891306678203565ec88986b0

# 2. Seal 1: the signature by mathematics alone, then what the chain says
node bin/until.mjs check ../proof/first-seal.txt ../proof/first-seal.until
node bin/until.mjs check ../proof/first-seal.txt ../proof/first-seal.until --on-chain

# 3. Thirty attempts against the real built-in checks: forged, replayed, too many, too late (reads only)
node scripts/prove-mainnet.mjs
```

Or press the attacks on [the page for judges](https://until.ereboslab.com/#/judges).

## How it works

1. The key is made on the phone and stays there. 24 words on paper are the second key.
2. The phone signs the fingerprint of the letter, never the letter.
3. A relay carries the message to the chain. It can delay it, it cannot change it. It holds no key and no coin: an OKX Agentic Wallet sends, and X Layer takes no gas from it.
4. The contract asks the chain whether the signature is true, and writes down who, what and when.
5. You keep a small file. With it anybody can check the paper, without us, without the internet. If the page is open, your browser asks the chain itself and not our server.

`until-core` holds the contract, the library, the command line, the relay and [`verify.html`](until-core/out/verify.html), a checker in one file. `until-app` is the website.

## What is not true, so that nobody thinks it

Nothing is locked until 2050: we prove who signed what, and when. A name is what somebody typed, not who they are. Nobody from outside has audited this. We attacked it ourselves, found three holes in the contract and twelve in the app, and closed them before it went onto the chain. No mathematics is certain for ever, which is why a seal for life uses two kinds. How long OKX takes no gas is up to OKX.

MIT. Parts by others: [THIRD_PARTY_NOTICES](until-core/THIRD_PARTY_NOTICES.md).

## Check it yourself
- The running contract is this source: [exact match at Sourcify](https://repo.sourcify.dev/196/0xaa622e398cf3844b891306678203565ec88986b0).
- Every seal on X Layer's explorer, with its own line on the post-quantum signature: [the token page](https://web3.okx.com/explorer/x-layer/evm/token/0xaa622e398cf3844b891306678203565ec88986b0).
- One press, no file needed: [the official PDF of the Constitution of the United States, 44 years short](https://until.ereboslab.com/#/office/constitution).
- Seals 1 to 17 are our own tests. The wall says so and we do not count them.
