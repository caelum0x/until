// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {SealBookTest} from "./SealBook.t.sol";
import {SealBook} from "../src/SealBook.sol";

/// @dev Three attacks that worked on the first version (30 December 2026). Each must stay refused, for the named reason.
contract AttacksTest is SealBookTest {
    bytes32 constant D_REVOKE_LIFE = keccak256("until.v1.revokeForLife");

    function _appoint(uint32 maxDocs, uint256 nonce) internal {
        uint64 until = uint64(block.timestamp + 1 days);
        bytes32 d = keccak256(abi.encode(D_APPOINT, block.chainid, address(book), signerId, clerKPk, until, maxDocs, nonce));
        book.appoint(signerId, clerKPk, until, maxDocs, nonce, dailyPk, mlSig(dailyPk, d, true));
    }

    function _why(bytes memory data) internal returns (string memory) {
        (bool ok, bytes memory out) = address(book).call(data);
        require(!ok, "attack went through");
        assembly {
            out := add(out, 4)
        }
        return abi.decode(out, (string));
    }

    function _same(string memory a, string memory b) internal pure {
        require(keccak256(bytes(a)) == keccak256(bytes(b)), a);
    }

    function _clerkBatch(uint32 count, uint256 nonce) internal returns (bytes memory) {
        bytes32 root = keccak256("deeds");
        bytes memory sig = mlSig(clerKPk, digest(D_SEAL, root, count, 2, 0, nonce), true);
        return abi.encodeCall(SealBook.seal, (signerId, root, count, 2, 0, nonce, clerKPk, sig));
    }

    function testClerkLimitCountsDocuments() public {
        enrollDefault();
        _appoint(10, 0);
        _same(_why(_clerkBatch(1_000_000, 1)), "clerk limit");
        _same(_why(_clerkBatch(11, 1)), "clerk limit");
        (bool ok, ) = address(book).call(_clerkBatch(7, 1));
        require(ok, "seven of ten refused");
        (, , , uint32 used, , ) = book.clerkInfo(signerId, keccak256(clerKPk));
        require(used == 7, "used");
        _same(_why(_clerkBatch(4, 2)), "clerk limit");
        (ok, ) = address(book).call(_clerkBatch(3, 2));
        require(ok, "the last three refused");
    }

    function testThiefCannotRunAheadOfRotation() public {
        enrollDefault();
        bytes32 rd = keccak256(abi.encode(D_ROTATE, block.chainid, address(book), signerId, dailyPk2, uint32(0)));
        for (uint256 n = 0; n < 100; n++) {
            bytes32 root = keccak256(abi.encode("noise", n));
            bytes32 sd = digest(D_SEAL, root, 1, 1, 0, n);
            book.seal(signerId, root, 1, 1, 0, n, dailyPk, mlSig(dailyPk, sd, true));
        }
        book.rotate(signerId, dailyPk2, 0, slhSig(rd, true));
        (bytes32 now_, , , , , uint32 epoch) = book.signerInfo(signerId);
        require(now_ == keccak256(dailyPk2) && epoch == 1, "not replaced");
        // the same paper signature is worth nothing a second time
        _same(_why(abi.encodeCall(SealBook.rotate, (signerId, dailyPk2, 0, slhSig(rd, true)))), "same daily key");
        bytes32 back = keccak256(abi.encode(D_ROTATE, block.chainid, address(book), signerId, dailyPk, uint32(0)));
        _same(_why(abi.encodeCall(SealBook.rotate, (signerId, dailyPk, 0, slhSig(back, true)))), "epoch");
    }

    function testForLifeIsTakenBackOnlyByBothKeys() public {
        enrollDefault();
        bytes32 root = keccak256("land deed");
        bytes32 ld = digest(D_LIFE, root, 1, 1, 0, 0);
        uint256 id = book.sealForLife(signerId, root, 1, 1, 0, 0, dailyPk, mlSig(dailyPk, ld, true), slhSig(ld, true));
        _appoint(5, 1);
        bytes32 why = bytes32(uint256(7));
        bytes32 one = keccak256(abi.encode(D_REVOKE, block.chainid, address(book), id, why, uint256(2)));
        bytes32 both = keccak256(abi.encode(D_REVOKE_LIFE, block.chainid, address(book), id, why, uint256(2)));
        _same(_why(abi.encodeCall(SealBook.revoke, (id, why, 2, clerKPk, mlSig(clerKPk, one, true)))), "for life needs paper");
        _same(_why(abi.encodeCall(SealBook.revoke, (id, why, 2, dailyPk, mlSig(dailyPk, one, true)))), "for life needs paper");
        _same(_why(abi.encodeCall(SealBook.revokeForLife, (id, why, 2, clerKPk, mlSig(clerKPk, both, true), slhSig(both, true)))), "daily key required");
        _same(_why(abi.encodeCall(SealBook.revokeForLife, (id, why, 2, dailyPk, mlSig(dailyPk, both, true), slhSig(both, false)))), "bad paper signature");
        require(book.check(id, root, new bytes32[](0)) == 1, "no longer good");
        book.revokeForLife(id, why, 2, dailyPk, mlSig(dailyPk, both, true), slhSig(both, true));
        require(book.check(id, root, new bytes32[](0)) == 2, "not taken back");
    }

    function testClerkTakesNothingBack() public {
        enrollDefault();
        _appoint(5, 0);
        bytes32 root = keccak256("certificate");
        uint256 id = book.seal(signerId, root, 1, 1, 0, 1, clerKPk, mlSig(clerKPk, digest(D_SEAL, root, 1, 1, 0, 1), true));
        bytes32 d = keccak256(abi.encode(D_REVOKE, block.chainid, address(book), id, bytes32(0), uint256(2)));
        _same(_why(abi.encodeCall(SealBook.revoke, (id, bytes32(0), 2, clerKPk, mlSig(clerKPk, d, true)))), "daily key required");
        book.revoke(id, bytes32(0), 2, dailyPk, mlSig(dailyPk, d, true));
    }
}
