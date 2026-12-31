# INTERFACE, version 1 (both folders build against this; change nothing here, write wishes into OWNER.md)

Chain: X Layer mainnet, id 196, RPC https://rpc.xlayer.tech, gas price about 0.02 gwei. Test network 1952, https://testrpc.xlayer.tech/terigon.
Built-in checks, tried by us on BOTH chains on 30 December 2026 with real and with forged signatures (static call, answer is one word, 1 or 0):
- ML-DSA-65 at 0x786c617965720000000000000000000000000100, input: public key (1952) || signature (3309) || message. Gas 9000 + 6 per 32 bytes; a whole call about 235,000 gas.
- SLH-DSA-SHA2-128s at 0x786c617965720000000000000000000000000101, input: public key (32) || message (32) || signature (7856). Gas 30,000; a whole call about 341,000 gas.
Keys and signatures in TypeScript: @noble/post-quantum (MIT). The chain maker's own kit (github.com/okx/xlayer-sdk/pqc) has no licence file: read it, do not copy it.

## Words
- signer: two keys. `daily` = ML-DSA-65, signs. `paper` = SLH-DSA-SHA2-128s, kept on paper, only replaces the daily key and signs "for life" seals. signerId = keccak256(abi.encode(keccak256(dailyPk), paperPk)) of the FIRST pair, never changes.
- seal: one signed root. root = the hash of one document, or the top of a Merkle tree of up to 1,000,000 of them.
- document hash: sha256 of the bytes. Leaf = keccak256(0x00 || sha256). Node = keccak256(0x01 || smaller || larger).

## Contract `SealBook` (no owner, no upgrade, holds no money)
struct Seal { bytes32 signerId; bytes32 root; uint64 sealedAt; uint64 validUntil; uint32 count; uint8 kind; bool forLife; bool revoked; }   kind: 0 letter, 1 document, 2 batch
function enroll(bytes dailyPk, bytes32 paperPk, bytes dailySig) returns (bytes32 signerId)
function seal(bytes32 signerId, bytes32 root, uint32 count, uint8 kind, uint64 validUntil, uint256 nonce, bytes dailyPk, bytes dailySig) returns (uint256 sealId)
function sealForLife(... the same ..., bytes paperSig) returns (uint256 sealId)
function rotate(bytes32 signerId, bytes newDailyPk, uint32 epoch, bytes paperSig)   epoch = signerInfo.epoch, its own counter, so that a stolen daily key cannot block it (changed 30 December)
function appoint(bytes32 signerId, bytes clerkPk, uint64 until, uint32 maxDocuments, uint256 nonce, bytes dailyPk, bytes dailySig)   a clerk of an office signs for it
function dismiss(...), function revoke(uint256 sealId, bytes32 reasonHash, uint256 nonce, bytes dailyPk, bytes dailySig)   daily key only, never a clerk, never a seal for life
function revokeForLife(uint256 sealId, bytes32 reasonHash, uint256 nonce, bytes dailyPk, bytes dailySig, bytes paperSig)   both keys
maxDocuments of a clerk counts DOCUMENTS: a batch of n uses n
function check(uint256 sealId, bytes32 leaf, bytes32[] path) view returns (uint8 state)   0 unknown, 1 good, 2 revoked, 3 expired, 4 not in it
Every signed message = keccak256(abi.encode(keccak256("until.v1.<name of the function>"), block.chainid, address(this), all arguments but keys and signatures)). Who sends the transaction does not matter: the signature decides. So a person needs no wallet and no coin.
First seal of a signer mints a soulbound token (ERC-721 + ERC-5192), "class of <year>", to the signerId; it can be bound to an address later by a signature of the daily key.

## Proof file `*.until` (JSON, UTF-8), readable for ever without us
{ "v":1, "document":{"sha256":"0x..","name":"..","bytes":123}, "path":["0x.."], "seal":{"id":"..","root":"0x..","count":1,"kind":0,"forLife":false,"validUntil":0,"nonce":".."}, "signer":{"id":"0x..","dailyPk":"0x..","paperPk":"0x..","name":".."}, "signature":{"daily":"0x..","paper":"0x.."|null}, "chain":{"id":196,"contract":"0x..","tx":"0x..","block":123,"time":1767225600} }

Who may sign (30 December, about 23:20). A signer keeps its name for ever: id = keccak256(first || paperPk), first = keccak256(first daily key). When another key signs, "signer" also carries "first" and "because", a list of at most 4 sentences that let this key sign:
  { "is":"changed", "newDailyPk", "epoch", "paperSig" }   the signed message of rotate, checked with paperPk
  { "is":"appointed", "clerkPk", "until", "maxDocuments", "nonce", "dailyPk", "dailySig" }   the signed message of appoint, dailyPk itself first or changed
Without them only the first daily key verifies. Offline nobody can know that a clerk was dismissed later: that the chain says, and the page says so.

## Library `until` (TypeScript, runs in browser and Node, no other service needed)
newSigner(): {daily, paper, words}   paper key as 24 words; sealOne(signer, bytes, opts), sealMany(signer, AsyncIterable<{name, bytes}>, opts), verify(proof, bytes): {ok, reasons[]} works offline; verifyOnChain(proof, rpc?); encodeCall(...) for each function

## Relay (HTTP, JSON): pays the gas, can never change what was signed
POST /v1/send { call: "seal"|"sealForLife"|"enroll"|"rotate"|"appoint"|"dismiss"|"revoke", args: {...} } -> { tx } ; GET /v1/tx/:hash -> { state, sealId, block } ; GET /v1/health -> { left_today, balance_ok }
Limits: per address and hour, per day, a ceiling of gas a day, the same signed message only once.
