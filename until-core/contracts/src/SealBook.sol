// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PQ} from "./PQ.sol";
import {SealNFT} from "./SealNFT.sol";

/// @title SealBook
/// @notice UNTIL: signatures that outlive the computers we have.
///         No owner, no upgrade, holds no money. Every state change is decided by a
///         post-quantum signature over keccak256(abi.encode(domain, chainid, address(this), args)).
///         Daily key: ML-DSA-65 (lattice). Paper key: SLH-DSA-SHA2-128s (hash), 32 bytes.
///         Keys used only to verify a supplied signature, and the signatures, are not in the digest.
contract SealBook is SealNFT {
    struct Seal {
        bytes32 signerId;
        bytes32 root;
        uint64 sealedAt;
        uint64 validUntil;
        uint32 count;
        uint8 kind;
        bool forLife;
        bool revoked;
    }

    struct Signer {
        bytes32 dailyPkHash;
        bytes32 paperPk;
        uint64 enrolledAt;
        uint256 nonce;
        uint32 sealCount;
        uint32 epoch;
    }

    struct Clerk {
        bool active;
        uint64 until;
        uint32 maxDocuments;
        uint32 used;
        uint64 appointedAt;
        uint32 epoch;
    }

    uint8 public constant KIND_LETTER = 0;
    uint8 public constant KIND_DOCUMENT = 1;
    uint8 public constant KIND_BATCH = 2;
    uint32 public constant MAX_DOCUMENTS = 1_000_000;

    bytes32 public constant DOM_ENROLL = keccak256("until.v1.enroll");
    bytes32 public constant DOM_SEAL = keccak256("until.v1.seal");
    bytes32 public constant DOM_SEAL_FOR_LIFE = keccak256("until.v1.sealForLife");
    bytes32 public constant DOM_ROTATE = keccak256("until.v1.rotate");
    bytes32 public constant DOM_APPOINT = keccak256("until.v1.appoint");
    bytes32 public constant DOM_DISMISS = keccak256("until.v1.dismiss");
    bytes32 public constant DOM_REVOKE = keccak256("until.v1.revoke");
    bytes32 public constant DOM_REVOKE_FOR_LIFE = keccak256("until.v1.revokeForLife");
    bytes32 public constant DOM_BIND = keccak256("until.v1.bind");

    mapping(bytes32 => Signer) private _signers;
    mapping(bytes32 => mapping(bytes32 => Clerk)) private _clerks;
    mapping(uint256 => bytes32) private _revokeReason;
    mapping(uint256 => uint64) private _revokedAt;
    Seal[] private _seals;

    event Enrolled(bytes32 indexed signerId, bytes32 dailyPkHash, bytes32 paperPk, uint64 at);
    event Sealed(
        uint256 indexed sealId,
        bytes32 indexed signerId,
        bytes32 root,
        uint32 count,
        uint8 kind,
        uint64 validUntil,
        bool forLife,
        uint256 nonce,
        uint64 at,
        bool byClerk
    );
    event Revoked(uint256 indexed sealId, bytes32 indexed signerId, bytes32 reasonHash, uint256 nonce, uint64 at);
    event Rotated(bytes32 indexed signerId, bytes32 oldDailyPkHash, bytes32 newDailyPkHash, uint32 epoch, uint64 at);
    event Appointed(bytes32 indexed signerId, bytes32 indexed clerkId, uint64 until, uint32 maxDocuments, uint256 nonce, uint64 at);
    event Dismissed(bytes32 indexed signerId, bytes32 indexed clerkId, uint256 nonce, uint64 at);
    event Bound(bytes32 indexed signerId, address indexed to, uint256 tokenId, uint256 nonce);

    constructor() {
        _initBook();
    }

    /// @dev Seal ids start at 1 so that 0 always means "unknown". Also called by the
    ///      state-override proof harness, where no constructor runs.
    function _initBook() internal {
        if (_seals.length == 0) _seals.push();
    }

    // ------------------------------------------------------------------ write

    /// @notice Enroll a signer: daily key signs the paper key it trusts.
    function enroll(bytes calldata dailyPk, bytes32 paperPk, bytes calldata dailySig) external returns (bytes32 signerId) {
        require(dailyPk.length == PQ.ML_PK_LEN, "daily key size");
        require(paperPk != bytes32(0), "paper key zero");
        signerId = keccak256(abi.encode(keccak256(dailyPk), paperPk));
        Signer storage s = _signers[signerId];
        require(s.enrolledAt == 0, "already enrolled");
        bytes32 digest = keccak256(abi.encode(DOM_ENROLL, block.chainid, address(this), paperPk));
        require(PQ.verifyML(dailyPk, dailySig, digest), "bad daily signature");
        s.dailyPkHash = keccak256(dailyPk);
        s.paperPk = paperPk;
        s.enrolledAt = uint64(block.timestamp);
        emit Enrolled(signerId, s.dailyPkHash, paperPk, uint64(block.timestamp));
    }

    /// @notice Seal one root: a single document (count 1) or the top of a batch tree.
    function seal(
        bytes32 signerId,
        bytes32 root,
        uint32 count,
        uint8 kind,
        uint64 validUntil,
        uint256 nonce,
        bytes calldata dailyPk,
        bytes calldata dailySig
    ) external returns (uint256 sealId) {
        bytes32 digest = keccak256(
            abi.encode(DOM_SEAL, block.chainid, address(this), signerId, root, count, kind, validUntil, nonce)
        );
        sealId = _seal(signerId, root, count, kind, validUntil, nonce, dailyPk, dailySig, digest, false, new bytes(0));
    }

    /// @notice Seal for life: the same as seal, with validUntil 0, signed by the daily AND the paper key.
    function sealForLife(
        bytes32 signerId,
        bytes32 root,
        uint32 count,
        uint8 kind,
        uint64 validUntil,
        uint256 nonce,
        bytes calldata dailyPk,
        bytes calldata dailySig,
        bytes calldata paperSig
    ) external returns (uint256 sealId) {
        require(validUntil == 0, "for life expires");
        bytes32 digest = keccak256(
            abi.encode(DOM_SEAL_FOR_LIFE, block.chainid, address(this), signerId, root, count, kind, validUntil, nonce)
        );
        sealId = _seal(signerId, root, count, kind, validUntil, nonce, dailyPk, dailySig, digest, true, paperSig);
    }

    /// @notice Replace the daily key. Only the paper key can do this. It is counted by the signer's epoch and
    ///         not by the common nonce, so whoever stole the daily key cannot run ahead of it with other seals.
    function rotate(bytes32 signerId, bytes calldata newDailyPk, uint32 epoch, bytes calldata paperSig) external {
        Signer storage s = _signers[signerId];
        require(s.enrolledAt != 0, "unknown signer");
        require(newDailyPk.length == PQ.ML_PK_LEN, "daily key size");
        bytes32 newHash = keccak256(newDailyPk);
        require(newHash != s.dailyPkHash, "same daily key");
        require(epoch == s.epoch, "epoch");
        bytes32 digest = keccak256(abi.encode(DOM_ROTATE, block.chainid, address(this), signerId, newDailyPk, epoch));
        require(PQ.verifySLH(s.paperPk, digest, paperSig), "bad paper signature");
        bytes32 oldHash = s.dailyPkHash;
        s.dailyPkHash = newHash;
        s.epoch = epoch + 1;
        emit Rotated(signerId, oldHash, newHash, epoch, uint64(block.timestamp));
    }

    /// @notice Appoint a clerk key of an office: it may seal until a time and up to a number of documents.
    function appoint(
        bytes32 signerId,
        bytes calldata clerkPk,
        uint64 until,
        uint32 maxDocuments,
        uint256 nonce,
        bytes calldata dailyPk,
        bytes calldata dailySig
    ) external {
        Signer storage s = _signers[signerId];
        require(s.enrolledAt != 0, "unknown signer");
        require(clerkPk.length == PQ.ML_PK_LEN, "clerk key size");
        require(until > block.timestamp, "clerk expiry");
        require(maxDocuments > 0, "clerk limit");
        bytes32 clerkId = keccak256(clerkPk);
        require(clerkId != s.dailyPkHash, "clerk is signer");
        bytes32 digest = keccak256(
            abi.encode(DOM_APPOINT, block.chainid, address(this), signerId, clerkPk, until, maxDocuments, nonce)
        );
        _checkDaily(s, dailyPk, dailySig, digest);
        _consumeNonce(s, nonce);
        Clerk storage c = _clerks[signerId][clerkId];
        require(!(c.active && c.epoch == s.epoch), "clerk active");
        c.active = true;
        c.until = until;
        c.maxDocuments = maxDocuments;
        c.used = 0;
        c.appointedAt = uint64(block.timestamp);
        c.epoch = s.epoch;
        emit Appointed(signerId, clerkId, until, maxDocuments, nonce, uint64(block.timestamp));
    }

    /// @notice Dismiss a clerk. From this transaction on, its signatures are refused.
    function dismiss(bytes32 signerId, bytes calldata clerkPk, uint256 nonce, bytes calldata dailyPk, bytes calldata dailySig) external {
        Signer storage s = _signers[signerId];
        require(s.enrolledAt != 0, "unknown signer");
        bytes32 clerkId = keccak256(clerkPk);
        Clerk storage c = _clerks[signerId][clerkId];
        require(c.active && c.epoch == s.epoch, "clerk not active");
        bytes32 digest = keccak256(abi.encode(DOM_DISMISS, block.chainid, address(this), signerId, clerkPk, nonce));
        _checkDaily(s, dailyPk, dailySig, digest);
        _consumeNonce(s, nonce);
        c.active = false;
        emit Dismissed(signerId, clerkId, nonce, uint64(block.timestamp));
    }

    /// @notice Revoke a seal with a reason. Only the daily key of its signer: a clerk makes seals, it never takes one back.
    function revoke(uint256 sealId, bytes32 reasonHash, uint256 nonce, bytes calldata dailyPk, bytes calldata dailySig) external {
        (Seal storage rec, Signer storage s) = _standing(sealId);
        require(!rec.forLife, "for life needs paper");
        bytes32 digest = keccak256(abi.encode(DOM_REVOKE, block.chainid, address(this), sealId, reasonHash, nonce));
        _checkDaily(s, dailyPk, dailySig, digest);
        _revoke(rec, s, sealId, reasonHash, nonce);
    }

    /// @notice Revoke a seal for life. What two keys made, only the same two keys take back.
    function revokeForLife(
        uint256 sealId,
        bytes32 reasonHash,
        uint256 nonce,
        bytes calldata dailyPk,
        bytes calldata dailySig,
        bytes calldata paperSig
    ) external {
        (Seal storage rec, Signer storage s) = _standing(sealId);
        require(rec.forLife, "not for life");
        bytes32 digest = keccak256(abi.encode(DOM_REVOKE_FOR_LIFE, block.chainid, address(this), sealId, reasonHash, nonce));
        _checkDaily(s, dailyPk, dailySig, digest);
        require(PQ.verifySLH(s.paperPk, digest, paperSig), "bad paper signature");
        _revoke(rec, s, sealId, reasonHash, nonce);
    }

    /// @notice Bind the soulbound token to an address the daily key controls. Signature decides, not msg.sender.
    function bind(bytes32 signerId, address to, uint256 nonce, bytes calldata dailyPk, bytes calldata dailySig) external {
        Signer storage s = _signers[signerId];
        require(s.enrolledAt != 0, "unknown signer");
        require(s.sealCount > 0, "no token yet");
        require(to != address(0), "zero address");
        bytes32 digest = keccak256(abi.encode(DOM_BIND, block.chainid, address(this), signerId, to, nonce));
        _checkDaily(s, dailyPk, dailySig, digest);
        _consumeNonce(s, nonce);
        _moveToken(uint256(signerId), to);
        emit Bound(signerId, to, uint256(signerId), nonce);
    }

    // ------------------------------------------------------------------- read

    /// @notice 0 unknown, 1 good, 2 revoked, 3 expired, 4 not in it.
    function check(uint256 sealId, bytes32 leaf, bytes32[] calldata path) external view returns (uint8 state) {
        if (sealId == 0 || sealId >= _seals.length) return 0;
        Seal storage s = _seals[sealId];
        if (s.revoked) return 2;
        if (!s.forLife && s.validUntil != 0 && block.timestamp > s.validUntil) return 3;
        if (s.count == 1) {
            return (path.length == 0 && leaf == s.root) ? 1 : 4;
        }
        // The tree pads the last leaf to a power of two, so every real leaf has exactly
        // ceil(log2(count)) steps and an internal node, with fewer, is refused here.
        if (path.length != PQ.maxDepth(s.count)) return 4;
        return PQ.foldPath(leaf, path) == s.root ? 1 : 4;
    }

    function sealInfo(uint256 sealId) external view returns (Seal memory) {
        require(sealId != 0 && sealId < _seals.length, "unknown seal");
        return _seals[sealId];
    }

    function signerInfo(bytes32 signerId)
        external
        view
        returns (bytes32 dailyPkHash, bytes32 paperPk, uint64 enrolledAt, uint256 nonce, uint32 sealsMade, uint32 epoch)
    {
        Signer storage s = _signers[signerId];
        return (s.dailyPkHash, s.paperPk, s.enrolledAt, s.nonce, s.sealCount, s.epoch);
    }

    function clerkInfo(bytes32 signerId, bytes32 clerkId)
        external
        view
        returns (bool active, uint64 until, uint32 maxDocuments, uint32 used, uint64 appointedAt, uint32 epoch)
    {
        Clerk storage c = _clerks[signerId][clerkId];
        return (c.active, c.until, c.maxDocuments, c.used, c.appointedAt, c.epoch);
    }

    function revocation(uint256 sealId) external view returns (bytes32 reasonHash, uint64 at) {
        return (_revokeReason[sealId], _revokedAt[sealId]);
    }

    function sealCount() external view returns (uint256) {
        return _seals.length - 1;
    }

    function signerIdOf(bytes calldata dailyPk, bytes32 paperPk) external pure returns (bytes32) {
        return keccak256(abi.encode(keccak256(dailyPk), paperPk));
    }

    function digestOf(
        bytes32 domain,
        bytes32 signerId,
        bytes32 root,
        uint32 count,
        uint8 kind,
        uint64 validUntil,
        uint256 nonce
    ) external view returns (bytes32) {
        return keccak256(abi.encode(domain, block.chainid, address(this), signerId, root, count, kind, validUntil, nonce));
    }

    // ---------------------------------------------------------------- internal

    function _seal(
        bytes32 signerId,
        bytes32 root,
        uint32 count,
        uint8 kind,
        uint64 validUntil,
        uint256 nonce,
        bytes calldata dailyPk,
        bytes calldata dailySig,
        bytes32 digest,
        bool forLife,
        bytes memory paperSig
    ) internal returns (uint256 sealId) {
        Signer storage s = _signers[signerId];
        require(s.enrolledAt != 0, "unknown signer");
        require(root != bytes32(0), "empty root");
        require(count >= 1 && count <= MAX_DOCUMENTS, "count");
        require(kind <= KIND_BATCH, "kind");
        require(kind == KIND_BATCH || count == 1, "kind count");
        require(validUntil == 0 || validUntil > block.timestamp, "expired");
        bool byClerk;
        if (!forLife) {
            byClerk = _checkDailyOrClerk(s, signerId, dailyPk, dailySig, digest, count);
        } else {
            _checkDaily(s, dailyPk, dailySig, digest);
            require(PQ.verifySLH(s.paperPk, digest, paperSig), "bad paper signature");
        }
        _consumeNonce(s, nonce);
        sealId = _seals.length;
        _seals.push(
            Seal({
                signerId: signerId,
                root: root,
                sealedAt: uint64(block.timestamp),
                validUntil: validUntil,
                count: count,
                kind: kind,
                forLife: forLife,
                revoked: false
            })
        );
        if (s.sealCount == 0) {
            _mintSoulbound(signerId, _yearOf(block.timestamp));
        }
        s.sealCount += 1;
        emit Sealed(sealId, signerId, root, count, kind, validUntil, forLife, nonce, uint64(block.timestamp), byClerk);
    }

    /// @dev A seal that exists and still stands, with its signer.
    function _standing(uint256 sealId) internal view returns (Seal storage rec, Signer storage s) {
        require(sealId != 0 && sealId < _seals.length, "unknown seal");
        rec = _seals[sealId];
        require(!rec.revoked, "already revoked");
        s = _signers[rec.signerId];
    }

    function _revoke(Seal storage rec, Signer storage s, uint256 sealId, bytes32 reasonHash, uint256 nonce) internal {
        _consumeNonce(s, nonce);
        rec.revoked = true;
        _revokeReason[sealId] = reasonHash;
        _revokedAt[sealId] = uint64(block.timestamp);
        emit Revoked(sealId, rec.signerId, reasonHash, nonce, uint64(block.timestamp));
    }

    function _checkDaily(Signer storage s, bytes calldata pk, bytes calldata sig, bytes32 digest) internal view {
        require(keccak256(pk) == s.dailyPkHash, "daily key required");
        require(PQ.verifyML(pk, sig, digest), "bad daily signature");
    }

    /// @dev The daily key, or an active, unexpired clerk with room for all `documents` of this seal.
    function _checkDailyOrClerk(
        Signer storage s,
        bytes32 signerId,
        bytes calldata pk,
        bytes calldata sig,
        bytes32 digest,
        uint32 documents
    ) internal returns (bool byClerk) {
        bytes32 pkHash = keccak256(pk);
        if (pkHash == s.dailyPkHash) {
            require(PQ.verifyML(pk, sig, digest), "bad daily signature");
            return false;
        }
        Clerk storage c = _clerks[signerId][pkHash];
        require(c.active && c.epoch == s.epoch, "clerk not active");
        require(block.timestamp <= c.until, "clerk expired");
        require(documents <= c.maxDocuments - c.used, "clerk limit");
        require(PQ.verifyML(pk, sig, digest), "bad clerk signature");
        c.used += documents;
        return true;
    }

    function _consumeNonce(Signer storage s, uint256 nonce) internal {
        require(nonce == s.nonce, "nonce");
        s.nonce = nonce + 1;
    }
}
