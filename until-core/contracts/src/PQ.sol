// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title PQ
/// @notice Wrappers around the two post-quantum signature checks built into X Layer,
///         and the leaf / node hash rules of the UNTIL Merkle tree.
library PQ {
    /// @dev ML-DSA-65 check: input publicKey(1952) || signature(3309) || message. Returns 1 or 0.
    address internal constant ML_DSA = 0x786C617965720000000000000000000000000100;
    /// @dev SLH-DSA-SHA2-128s check: input publicKey(32) || message(32) || signature(7856). Returns 1 or 0.
    address internal constant SLH_DSA = 0x786C617965720000000000000000000000000101;

    uint256 internal constant ML_PK_LEN = 1952;
    uint256 internal constant ML_SIG_LEN = 3309;
    uint256 internal constant SLH_PK_LEN = 32;
    uint256 internal constant SLH_SIG_LEN = 7856;

    /// @notice Verify an ML-DSA-65 signature over a 32-byte digest.
    function verifyML(bytes memory pk, bytes memory sig, bytes32 digest) internal view returns (bool) {
        if (pk.length != ML_PK_LEN || sig.length != ML_SIG_LEN) return false;
        bytes memory input = abi.encodePacked(pk, sig, digest);
        (bool ok, bytes memory out) = ML_DSA.staticcall(input);
        if (!ok || out.length < 32) return false;
        return uint256(bytes32(out)) == 1;
    }

    /// @notice Verify an SLH-DSA-SHA2-128s signature over a 32-byte digest.
    function verifySLH(bytes32 pk, bytes32 digest, bytes memory sig) internal view returns (bool) {
        if (sig.length != SLH_SIG_LEN) return false;
        bytes memory input = abi.encodePacked(pk, digest, sig);
        (bool ok, bytes memory out) = SLH_DSA.staticcall(input);
        if (!ok || out.length < 32) return false;
        return uint256(bytes32(out)) == 1;
    }

    /// @notice Leaf of a document: keccak256(0x00 || sha256(document)).
    function leafHash(bytes32 docSha256) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(bytes1(0x00), docSha256));
    }

    /// @notice Internal node: keccak256(0x01 || smaller || larger).
    function nodeHash(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a <= b
            ? keccak256(abi.encodePacked(bytes1(0x01), a, b))
            : keccak256(abi.encodePacked(bytes1(0x01), b, a));
    }

    /// @notice Fold a leaf with its path to the root it claims.
    function foldPath(bytes32 leaf, bytes32[] memory path) internal pure returns (bytes32 cur) {
        cur = leaf;
        for (uint256 i = 0; i < path.length; i++) {
            cur = nodeHash(cur, path[i]);
        }
    }

    /// @notice Highest possible depth of a sorted-pair tree over `count` leaves (ceil(log2(count))).
    function maxDepth(uint32 count) internal pure returns (uint256 d) {
        uint256 n = uint256(count) - 1;
        while (n > 0) {
            d++;
            n >>= 1;
        }
    }
}
