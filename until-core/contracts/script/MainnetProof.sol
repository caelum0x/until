// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PQ} from "../src/PQ.sol";
import {SealBook} from "../src/SealBook.sol";

/// @notice Runs the whole SealBook once against the REAL built-in checks, without deploying:
///         the script eth_calls this code at a fixed address through a state override on the
///         main chain. Signatures are built off-chain for that address and chain id.
contract MainnetProof is SealBook {
    struct In {
        bytes dailyPk;
        bytes32 paperPk;
        bytes enrollSig;
        bytes32 root0;
        bytes seal0Sig;
        bytes clerkPk;
        uint64 clerkUntil;
        uint32 clerkMax;
        bytes appointSig;
        bytes32 rootClerk;
        bytes clerkSealSig;
        bytes dismissSig;
        bytes clerkAfterDismissSig;
        bytes newDailyPk;
        bytes rotateSig;
        bytes32 rootOld;
        bytes oldKeySig;
        bytes32 rootNew;
        bytes newKeySig;
        bytes32 rootLife;
        bytes lifeDailySig;
        bytes lifePaperSig;
        bytes32 revokeReason;
        bytes revokeSig;
        address bindTo;
        bytes bindSig;
        bytes32 rootReplay;
        bytes replaySig;
        bytes forgedSig;
        bytes wrongChainSig;
        bytes wrongContractSig;
        bytes32 rootBatch;
        bytes batchSig;
        bytes32 leaf0;
        bytes32 leaf1;
        bytes32 leaf2;
        bytes clerkBatchSig;
        bytes lifeRevokeAloneSig;
        bytes lifeRevokeDailySig;
        bytes lifeRevokePaperSig;
    }

    // The result is a list of words; scripts/prove-mainnet.mjs holds the same list of names.
    function prove(In calldata x) external returns (bytes32[] memory out) {
        _initBook();
        out = new bytes32[](44);
        uint256 i;
        bytes32 signerId = keccak256(abi.encode(keccak256(x.dailyPk), x.paperPk));
        out[i++] = signerId; // 0

        uint256 g = gasleft();
        this.enroll(x.dailyPk, x.paperPk, x.enrollSig);
        out[20] = bytes32(g - gasleft());
        try this.enroll(x.dailyPk, x.paperPk, x.enrollSig) {
            out[28] = bytes32(uint256(0));
        } catch {
            out[28] = bytes32(uint256(1)); // enroll replay refused
        }

        g = gasleft();
        uint256 sealId1 = this.seal(signerId, x.root0, 1, 0, 0, 0, x.dailyPk, x.seal0Sig);
        out[21] = bytes32(g - gasleft()); // gas single document seal
        out[1] = bytes32(sealId1);
        g = gasleft();
        out[2] = bytes32(uint256(this.check(sealId1, x.root0, new bytes32[](0))));
        out[26] = bytes32(g - gasleft());
        out[3] = bytes32(uint256(this.check(sealId1, keccak256("wrong document"), new bytes32[](0))));
        out[4] = bytes32(uint256(this.check(999_999, x.root0, new bytes32[](0))));
        out[34] = bytes32(uint256(this.locked(uint256(signerId)) ? 1 : 0));
        out[35] = bytes32(bytes(this.tokenURI(uint256(signerId))).length);

        uint256 nonce = 1;
        this.appoint(signerId, x.clerkPk, x.clerkUntil, x.clerkMax, nonce, x.dailyPk, x.appointSig);
        nonce++;
        uint256 sealIdClerk = this.seal(signerId, x.rootClerk, 1, 1, 0, nonce, x.clerkPk, x.clerkSealSig);
        out[5] = bytes32(sealIdClerk);
        nonce++;
        // one document is left to the clerk: a batch of three is refused
        try this.seal(signerId, x.rootBatch, 3, 2, 0, nonce, x.clerkPk, x.clerkBatchSig) returns (uint256) {
            out[40] = bytes32(uint256(0));
        } catch Error(string memory why) {
            out[40] = keccak256(bytes(why));
        }
        this.dismiss(signerId, x.clerkPk, nonce, x.dailyPk, x.dismissSig);
        nonce++;
        try this.seal(signerId, x.rootClerk, 1, 1, 0, nonce, x.clerkPk, x.clerkAfterDismissSig) returns (uint256) {
            out[6] = bytes32(uint256(0));
        } catch {
            out[6] = bytes32(uint256(1));
        }

        g = gasleft();
        this.rotate(signerId, x.newDailyPk, 0, x.rotateSig); // the first epoch, whatever the nonce is
        out[25] = bytes32(g - gasleft());
        try this.seal(signerId, x.rootOld, 1, 1, 0, nonce, x.dailyPk, x.oldKeySig) returns (uint256) {
            out[7] = bytes32(uint256(0));
        } catch {
            out[7] = bytes32(uint256(1));
        }
        uint256 sealId2 = this.seal(signerId, x.rootNew, 1, 1, 0, nonce, x.newDailyPk, x.newKeySig);
        out[8] = bytes32(sealId2);
        nonce++;

        g = gasleft();
        uint256 lifeId = this.sealForLife(signerId, x.rootLife, 1, 0, 0, nonce, x.newDailyPk, x.lifeDailySig, x.lifePaperSig);
        out[23] = bytes32(g - gasleft());
        out[9] = bytes32(lifeId);
        out[10] = bytes32(uint256(this.check(lifeId, x.rootLife, new bytes32[](0))));
        nonce++;
        try this.sealForLife(signerId, x.rootLife, 1, 0, 0, nonce, x.clerkPk, x.clerkAfterDismissSig, x.lifePaperSig) returns (uint256) {
            out[33] = bytes32(uint256(0));
        } catch {
            out[33] = bytes32(uint256(1));
        }

        g = gasleft();
        this.revoke(sealId1, x.revokeReason, nonce, x.newDailyPk, x.revokeSig);
        out[24] = bytes32(g - gasleft());
        out[11] = bytes32(uint256(this.check(sealId1, x.root0, new bytes32[](0))));
        nonce++;
        try this.revoke(sealId1, x.revokeReason, nonce, x.newDailyPk, x.revokeSig) {
            out[12] = bytes32(uint256(0));
        } catch {
            out[12] = bytes32(uint256(1));
        }
        (bytes32 reason, uint64 at) = this.revocation(sealId1);
        out[36] = reason;
        out[37] = bytes32(uint256(at));

        this.bind(signerId, x.bindTo, nonce, x.newDailyPk, x.bindSig);
        out[13] = bytes32(uint256(uint160(this.ownerOf(uint256(signerId)))));
        nonce++;
        (bool transferOk, ) = address(this).call(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", x.bindTo, address(0xBEEF), uint256(signerId))
        );
        out[14] = bytes32(uint256(transferOk ? 0 : 1));

        g = gasleft();
        uint256 batchId = this.seal(signerId, x.rootBatch, 3, 2, 0, nonce, x.newDailyPk, x.batchSig);
        out[22] = bytes32(g - gasleft());
        out[15] = bytes32(batchId);
        nonce++;
        bytes32 l0 = x.leaf0;
        bytes32 l1 = x.leaf1;
        bytes32 l2 = x.leaf2;
        require(PQ.nodeHash(PQ.nodeHash(l0, l1), PQ.nodeHash(l2, l2)) == x.rootBatch, "batch root");
        bytes32 n01 = PQ.nodeHash(l0, l1);
        bytes32 n22 = PQ.nodeHash(l2, l2);
        bytes32[] memory p0 = new bytes32[](2);
        p0[0] = l1;
        p0[1] = n22;
        bytes32[] memory p2 = new bytes32[](2);
        p2[0] = l2;
        p2[1] = n01;
        out[16] = bytes32(uint256(this.check(batchId, l0, p0)));
        out[17] = bytes32(uint256(this.check(batchId, l2, p2)));
        out[18] = bytes32(uint256(this.check(batchId, l1, p0)));
        bytes32[] memory pn = new bytes32[](1);
        pn[0] = n22;
        out[19] = bytes32(uint256(this.check(batchId, n01, pn)));
        bytes32[] memory p3 = new bytes32[](3);
        p3[0] = l1;
        p3[1] = n22;
        p3[2] = bytes32(uint256(1));
        out[32] = bytes32(uint256(this.check(batchId, l0, p3)));

        uint256 replayId = this.seal(signerId, x.rootReplay, 1, 0, 0, nonce, x.newDailyPk, x.replaySig);
        out[38] = bytes32(replayId);
        try this.seal(signerId, x.rootReplay, 1, 0, 0, nonce, x.newDailyPk, x.replaySig) returns (uint256) {
            out[27] = bytes32(uint256(0));
        } catch {
            out[27] = bytes32(uint256(1)); // same signed message refused twice
        }
        nonce++;
        try this.seal(signerId, x.rootReplay, 1, 0, 0, nonce, x.newDailyPk, x.forgedSig) returns (uint256) {
            out[29] = bytes32(uint256(0));
        } catch {
            out[29] = bytes32(uint256(1)); // one flipped byte refused
        }
        try this.seal(signerId, x.rootReplay, 1, 0, 0, nonce, x.newDailyPk, x.wrongChainSig) returns (uint256) {
            out[30] = bytes32(uint256(0));
        } catch {
            out[30] = bytes32(uint256(1)); // signed for another chain id refused
        }
        try this.seal(signerId, x.rootReplay, 1, 0, 0, nonce, x.newDailyPk, x.wrongContractSig) returns (uint256) {
            out[31] = bytes32(uint256(0));
        } catch {
            out[31] = bytes32(uint256(1)); // signed for another contract address refused
        }
        // a seal for life: refused with the daily key alone, taken back with both
        try this.revoke(lifeId, x.revokeReason, nonce, x.newDailyPk, x.lifeRevokeAloneSig) {
            out[41] = bytes32(uint256(0));
        } catch Error(string memory why) {
            out[41] = keccak256(bytes(why));
        }
        out[42] = bytes32(uint256(this.check(lifeId, x.rootLife, new bytes32[](0))));
        this.revokeForLife(lifeId, x.revokeReason, nonce, x.newDailyPk, x.lifeRevokeDailySig, x.lifeRevokePaperSig);
        out[43] = bytes32(uint256(this.check(lifeId, x.rootLife, new bytes32[](0))));
        out[39] = bytes32(uint256(this.sealCount()));
    }
}
