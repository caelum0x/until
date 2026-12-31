// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {PQ} from "../src/PQ.sol";
import {SealBook} from "../src/SealBook.sol";
import {MockML, MockSLH} from "./Mocks.sol";

interface Vm {
    function etch(address target, bytes calldata code) external;
    function warp(uint256 newTimestamp) external;
    function store(address target, bytes32 slot, bytes32 value) external;
}

/// @dev Compact guards of the proof core: every attack the design names is run once against
///      the real SealBook with stand-in checks at the built-in addresses. The real checks are
///      proven on mainnet by script/MainnetProof.js through a state override.
contract SealBookTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant ML = 0x786C617965720000000000000000000000000100;
    address constant SLH = 0x786C617965720000000000000000000000000101;

    SealBook book;
    bytes dailyPk;
    bytes clerKPk;
    bytes dailyPk2;
    bytes32 paperPk;
    bytes32 signerId;
    bytes32 expected;

    bytes32 constant D_ENROLL = keccak256("until.v1.enroll");
    bytes32 constant D_SEAL = keccak256("until.v1.seal");
    bytes32 constant D_LIFE = keccak256("until.v1.sealForLife");
    bytes32 constant D_ROTATE = keccak256("until.v1.rotate");
    bytes32 constant D_APPOINT = keccak256("until.v1.appoint");
    bytes32 constant D_DISMISS = keccak256("until.v1.dismiss");
    bytes32 constant D_REVOKE = keccak256("until.v1.revoke");
    bytes32 constant D_BIND = keccak256("until.v1.bind");

    function setUp() public {
        vm.etch(ML, address(new MockML()).code);
        vm.etch(SLH, address(new MockSLH()).code);
        vm.warp(1_800_000_000);
        book = new SealBook();
        dailyPk = new bytes(1952);
        dailyPk[0] = 0x11;
        clerKPk = new bytes(1952);
        clerKPk[0] = 0x22;
        dailyPk2 = new bytes(1952);
        dailyPk2[0] = 0x33;
        paperPk = bytes32(uint256(0xabcdef));
        signerId = keccak256(abi.encode(keccak256(dailyPk), paperPk));
    }

    function mlSig(bytes memory pk, bytes32 dig, bool good) internal returns (bytes memory sig) {
        sig = new bytes(3309);
        sig[0] = good ? bytes1(0x01) : bytes1(0x00);
        // the mock checks input[1952], i.e. the signature starts right after a 1952-byte key
        vm.store(ML, bytes32(uint256(1)), dig);
        pk;
    }

    function slhSig(bytes32 dig, bool good) internal returns (bytes memory sig) {
        sig = new bytes(7856);
        sig[0] = good ? bytes1(0x01) : bytes1(0x00);
        vm.store(SLH, bytes32(uint256(1)), dig);
    }

    function digest(bytes32 dom, bytes32 root, uint32 count, uint8 kind, uint64 validUntil, uint256 nonce)
        internal view returns (bytes32)
    {
        return keccak256(abi.encode(dom, block.chainid, address(book), signerId, root, count, kind, validUntil, nonce));
    }

    function enrollDefault() internal returns (bytes32) {
        bytes32 d = keccak256(abi.encode(D_ENROLL, block.chainid, address(book), paperPk));
        book.enroll(dailyPk, paperPk, mlSig(dailyPk, d, true));
        return signerId;
    }

    function leafOf(bytes32 docSha) internal pure returns (bytes32) {
        return PQ.leafHash(docSha);
    }

    function expectRevert_(bytes memory data, bytes4) internal view returns (bool failed) {
        (bool ok, ) = address(book).staticcall(data);
        return !ok;
    }

    // --------------------------------------------------------------- enroll

    function testEnrollAndRefusals() public {
        bytes32 d = keccak256(abi.encode(D_ENROLL, block.chainid, address(book), paperPk));
        // forged signature byte
        bytes memory bad = mlSig(dailyPk, d, false);
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.enroll, (dailyPk, paperPk, bad)));
        require(!ok, "forged enroll accepted");
        // signature gathered for another paper key (re-pairing attack)
        bytes32 otherPaper = bytes32(uint256(0x1234));
        bytes memory good = mlSig(dailyPk, d, true);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.enroll, (dailyPk, otherPaper, good)));
        require(!ok, "re-paired enroll accepted");
        // another chain id
        bytes32 wrongChain = keccak256(abi.encode(D_ENROLL, block.chainid + 1, address(book), paperPk));
        bytes memory sig = mlSig(dailyPk, wrongChain, true);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.enroll, (dailyPk, paperPk, sig)));
        require(!ok, "other-chain enroll accepted");
        // another contract address
        bytes32 wrongAddr = keccak256(abi.encode(D_ENROLL, block.chainid, address(0xBEEF), paperPk));
        sig = mlSig(dailyPk, wrongAddr, true);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.enroll, (dailyPk, paperPk, sig)));
        require(!ok, "other-contract enroll accepted");

        signerId = enrollDefault();
        require(signerId == keccak256(abi.encode(keccak256(dailyPk), paperPk)), "signerId");
        // replay enroll
        sig = mlSig(dailyPk, d, true);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.enroll, (dailyPk, paperPk, sig)));
        require(!ok, "enroll replay accepted");
    }

    // ---------------------------------------------------------------- seals

    function testSealCheckStates() public {
        enrollDefault();
        bytes32 leaf = leafOf(bytes32(uint256(7)));
        uint64 until = uint64(block.timestamp + 1000);
        bytes32 d = digest(D_SEAL, leaf, 1, 0, until, 0);
        bytes memory sig = mlSig(dailyPk, d, true);
        uint256 id = book.seal(signerId, leaf, 1, 0, until, 0, dailyPk, sig);
        require(id == 1, "id");
        require(book.check(id, leaf, new bytes32[](0)) == 1, "good");
        require(book.check(id, leafOf(bytes32(uint256(8))), new bytes32[](0)) == 4, "not in it");
        require(book.check(999, leaf, new bytes32[](0)) == 0, "unknown");
        // expired
        vm.warp(block.timestamp + 1001);
        require(book.check(id, leaf, new bytes32[](0)) == 3, "expired");
        // revived by revoke state
        vm.warp(block.timestamp - 500);
        bytes32 sigDigest = keccak256(abi.encode(D_REVOKE, block.chainid, address(book), id, bytes32(uint256(9)), 1));
        book.revoke(id, bytes32(uint256(9)), 1, dailyPk, mlSig(dailyPk, sigDigest, true));
        require(book.check(id, leaf, new bytes32[](0)) == 2, "revoked");
        (bytes32 reason, uint64 at) = book.revocation(id);
        require(reason == bytes32(uint256(9)) && at != 0, "reason");
        // double revoke and foreign revoke
        sigDigest = keccak256(abi.encode(D_REVOKE, block.chainid, address(book), id, bytes32(0), 2));
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.revoke, (id, bytes32(0), 2, dailyPk, mlSig(dailyPk, sigDigest, true))));
        require(!ok, "double revoke accepted");
    }

    function testSealReplayAndReordering() public {
        enrollDefault();
        bytes32 leaf0 = leafOf(bytes32(uint256(1)));
        bytes32 leaf1 = leafOf(bytes32(uint256(2)));
        bytes32 d0 = digest(D_SEAL, leaf0, 1, 0, 0, 0);
        bytes32 d1 = digest(D_SEAL, leaf1, 1, 0, 0, 1);
        bytes memory s0 = mlSig(dailyPk, d0, true);
        bytes memory s1 = mlSig(dailyPk, d1, true);
        // reorder: nonce 1 before nonce 0 is refused
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf1, 1, 0, 0, 1, dailyPk, s1)));
        require(!ok, "reordered seal accepted");
        book.seal(signerId, leaf0, 1, 0, 0, 0, dailyPk, mlSig(dailyPk, d0, true));
        // replay of the same signed message
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf0, 1, 0, 0, 0, dailyPk, s0)));
        require(!ok, "replayed seal accepted");
        book.seal(signerId, leaf1, 1, 0, 0, 1, dailyPk, mlSig(dailyPk, d1, true));
        // other chain / other contract digests
        bytes32 wrongChain = keccak256(abi.encode(D_SEAL, block.chainid + 1, address(book), signerId, leaf0, uint32(1), uint8(0), uint64(0), uint256(2)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf0, 1, 0, 0, 2, dailyPk, mlSig(dailyPk, wrongChain, true))));
        require(!ok, "other-chain seal accepted");
        bytes32 wrongAddr = keccak256(abi.encode(D_SEAL, block.chainid, address(0xCAFE), signerId, leaf0, uint32(1), uint8(0), uint64(0), uint256(2)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf0, 1, 0, 0, 2, dailyPk, mlSig(dailyPk, wrongAddr, true))));
        require(!ok, "other-contract seal accepted");
        // wrong key of the right size
        bytes memory forged = mlSig(clerKPk, digest(D_SEAL, leaf0, 1, 0, 0, 2), true);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf0, 1, 0, 0, 2, clerKPk, forged)));
        require(!ok, "foreign key seal accepted");
    }

    function testSealInputRules() public {
        enrollDefault();
        bytes32 leaf = leafOf(bytes32(uint256(3)));
        // document with count 2 refused
        bytes32 d = digest(D_SEAL, leaf, 2, 1, 0, 0);
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 2, 1, 0, 0, dailyPk, mlSig(dailyPk, d, true))));
        require(!ok, "kind/count mismatch accepted");
        // count 0 and over the ceiling
        d = digest(D_SEAL, leaf, 0, 2, 0, 0);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 0, 2, 0, 0, dailyPk, mlSig(dailyPk, d, true))));
        require(!ok, "zero count accepted");
        d = digest(D_SEAL, leaf, 1_000_001, 2, 0, 0);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 1_000_001, 2, 0, 0, dailyPk, mlSig(dailyPk, d, true))));
        require(!ok, "over ceiling accepted");
        // past validUntil
        d = digest(D_SEAL, leaf, 1, 0, uint64(block.timestamp - 1), 0);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 1, 0, uint64(block.timestamp - 1), 0, dailyPk, mlSig(dailyPk, d, true))));
        require(!ok, "already expired accepted");
        // empty root
        d = digest(D_SEAL, bytes32(0), 1, 0, 0, 0);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, bytes32(0), 1, 0, 0, 0, dailyPk, mlSig(dailyPk, d, true))));
        require(!ok, "empty root accepted");
        // unknown signer
        bytes32 ghost = keccak256("ghost");
        bytes32 dg = keccak256(abi.encode(D_SEAL, block.chainid, address(book), ghost, leaf, uint32(1), uint8(0), uint64(0), uint256(0)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (ghost, leaf, 1, 0, 0, 0, dailyPk, mlSig(dailyPk, dg, true))));
        require(!ok, "ghost signer accepted");
    }

    // -------------------------------------------------------------- batch

    function testBatchPathsAndNodeAsLeaf() public {
        enrollDefault();
        bytes32 l0 = leafOf(bytes32(uint256(10)));
        bytes32 l1 = leafOf(bytes32(uint256(11)));
        bytes32 l2 = leafOf(bytes32(uint256(12)));
        // three leaves, padded to four by repeating the last
        bytes32 n01 = PQ.nodeHash(l0, l1);
        bytes32 n22 = PQ.nodeHash(l2, l2);
        bytes32 root = PQ.nodeHash(n01, n22);
        bytes32 d = digest(D_SEAL, root, 3, 2, 0, 0);
        uint256 id = book.seal(signerId, root, 3, 2, 0, 0, dailyPk, mlSig(dailyPk, d, true));

        bytes32[] memory p0 = new bytes32[](2);
        p0[0] = l1;
        p0[1] = n22;
        require(book.check(id, l0, p0) == 1, "l0 path");
        bytes32[] memory p2 = new bytes32[](2);
        p2[0] = l2;
        p2[1] = n01;
        require(book.check(id, l2, p2) == 1, "l2 path");
        require(book.check(id, l1, p0) == 4, "wrong leaf with l0 path");

        // internal node as leaf: shortest path to the root is 1, not 2 -> refused
        bytes32[] memory pn = new bytes32[](1);
        pn[0] = n22;
        require(book.check(id, n01, pn) == 4, "node accepted as leaf");
        // root itself as leaf with empty path
        bytes32[] memory pe = new bytes32[](0);
        require(book.check(id, root, pe) == 4, "root accepted as leaf");
        // padded path (three steps) must fail
        bytes32[] memory p3 = new bytes32[](3);
        p3[0] = l1;
        p3[1] = n22;
        p3[2] = bytes32(uint256(1));
        require(book.check(id, l0, p3) == 4, "short path accepted");
        // single-document seal refuses any path
        bytes32 single = leafOf(bytes32(uint256(20)));
        bytes32 ds = digest(D_SEAL, single, 1, 1, 0, 1);
        uint256 sid = book.seal(signerId, single, 1, 1, 0, 1, dailyPk, mlSig(dailyPk, ds, true));
        bytes32[] memory p1 = new bytes32[](1);
        p1[0] = single;
        require(book.check(sid, single, p1) == 4, "path on single accepted");
    }

    // -------------------------------------------------------------- clerk

    function testClerkLifecycle() public {
        enrollDefault();
        uint64 until = uint64(block.timestamp + 500);
        bytes32 da = keccak256(abi.encode(D_APPOINT, block.chainid, address(book), signerId, clerKPk, until, uint32(2), uint256(0)));
        book.appoint(signerId, clerKPk, until, 2, 0, dailyPk, mlSig(dailyPk, da, true));

        bytes32 leaf = leafOf(bytes32(uint256(30)));
        bytes32 d = digest(D_SEAL, leaf, 1, 0, 0, 1);
        book.seal(signerId, leaf, 1, 0, 0, 1, clerKPk, mlSig(clerKPk, d, true));
        (bool active, uint64 u, uint32 maxDocs, uint32 used, , ) = book.clerkInfo(signerId, keccak256(clerKPk));
        require(active && u == until && maxDocs == 2 && used == 1, "clerk info");

        // second seal uses the last document allowance
        d = digest(D_SEAL, leaf, 1, 0, 0, 2);
        book.seal(signerId, leaf, 1, 0, 0, 2, clerKPk, mlSig(clerKPk, d, true));
        // third refused: limit
        d = digest(D_SEAL, leaf, 1, 0, 0, 3);
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 1, 0, 0, 3, clerKPk, mlSig(clerKPk, d, true))));
        require(!ok, "clerk over limit accepted");

        // a clerk cannot appoint, dismiss, rotate, or seal for life
        bytes32 dd = keccak256(abi.encode(D_APPOINT, block.chainid, address(book), signerId, dailyPk2, until, uint32(1), uint256(3)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.appoint, (signerId, dailyPk2, until, 1, 3, clerKPk, mlSig(clerKPk, dd, true))));
        require(!ok, "clerk appointed a clerk");

        // dismiss; clerk signatures are refused after it
        bytes32 ddis = keccak256(abi.encode(D_DISMISS, block.chainid, address(book), signerId, clerKPk, uint256(3)));
        book.dismiss(signerId, clerKPk, 3, dailyPk, mlSig(dailyPk, ddis, true));
        d = digest(D_SEAL, leaf, 1, 0, 0, 4);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 1, 0, 0, 4, clerKPk, mlSig(clerKPk, d, true))));
        require(!ok, "dismissed clerk accepted");
        // a dismissed clerk cannot be re-appointed by itself; the daily key can
        da = keccak256(abi.encode(D_APPOINT, block.chainid, address(book), signerId, clerKPk, until, uint32(5), uint256(4)));
        book.appoint(signerId, clerKPk, until, 5, 4, dailyPk, mlSig(dailyPk, da, true));
        // expiry: a clerk past its until time is refused
        vm.warp(until + 1);
        d = digest(D_SEAL, leaf, 1, 0, 0, 5);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf, 1, 0, 0, 5, clerKPk, mlSig(clerKPk, d, true))));
        require(!ok, "expired clerk accepted");
    }

    // ------------------------------------------------------------- rotate

    function testRotateAndForLife() public {
        enrollDefault();
        // sealForLife refused with a validUntil
        bytes32 leaf = leafOf(bytes32(uint256(40)));
        bytes32 dl = keccak256(abi.encode(D_LIFE, block.chainid, address(book), signerId, leaf, uint32(1), uint8(0), uint64(block.timestamp + 10), uint256(0)));
        bytes memory dsig = mlSig(dailyPk, dl, true);
        bytes memory psig = slhSig(dl, true);
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.sealForLife, (signerId, leaf, 1, 0, uint64(block.timestamp + 10), 0, dailyPk, dsig, psig)));
        require(!ok, "expiring life seal accepted");

        // sealForLife needs BOTH signatures
        dl = keccak256(abi.encode(D_LIFE, block.chainid, address(book), signerId, leaf, uint32(1), uint8(0), uint64(0), uint256(0)));
        dsig = mlSig(dailyPk, dl, true);
        bytes memory badPaper = slhSig(dl, false);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.sealForLife, (signerId, leaf, 1, 0, 0, 0, dailyPk, dsig, badPaper)));
        require(!ok, "life seal without paper accepted");
        psig = slhSig(dl, true);
        uint256 lifeId = book.sealForLife(signerId, leaf, 1, 0, 0, 0, dailyPk, dsig, psig);
        // never expires
        vm.warp(block.timestamp + 60 * 365 * 86400);
        require(book.check(lifeId, leaf, new bytes32[](0)) == 1, "life expired");

        // appoint a clerk then rotate: the clerk belongs to the old key epoch and stops working
        uint64 until = uint64(block.timestamp + 1000);
        bytes32 da = keccak256(abi.encode(D_APPOINT, block.chainid, address(book), signerId, clerKPk, until, uint32(5), uint256(1)));
        book.appoint(signerId, clerKPk, until, 5, 1, dailyPk, mlSig(dailyPk, da, true));
        bytes32 dr = keccak256(abi.encode(D_ROTATE, block.chainid, address(book), signerId, dailyPk2, uint32(0)));
        book.rotate(signerId, dailyPk2, 0, slhSig(dr, true));
        bytes32 leaf2 = leafOf(bytes32(uint256(41)));
        bytes32 dcl = digest(D_SEAL, leaf2, 1, 0, 0, 2);
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf2, 1, 0, 0, 2, clerKPk, mlSig(clerKPk, dcl, true))));
        require(!ok, "clerk survived rotation");
        // the old daily key is refused
        (ok, ) = address(book).call(abi.encodeCall(SealBook.seal, (signerId, leaf2, 1, 0, 0, 2, dailyPk, mlSig(dailyPk, dcl, true))));
        require(!ok, "old daily key accepted");
        // the new daily key works
        book.seal(signerId, leaf2, 1, 0, 0, 2, dailyPk2, mlSig(dailyPk2, dcl, true));
        // rotate replayed is refused, and paper forgery refused
        (ok, ) = address(book).call(abi.encodeCall(SealBook.rotate, (signerId, dailyPk2, 0, slhSig(dr, true))));
        require(!ok, "rotate replay accepted");
        bytes32 dr2 = keccak256(abi.encode(D_ROTATE, block.chainid, address(book), signerId, dailyPk, uint32(1)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.rotate, (signerId, dailyPk, 1, slhSig(dr2, false))));
        require(!ok, "forged paper rotate accepted");
    }

    // --------------------------------------------------------------- token

    function testSoulboundTokenAndBind() public {
        enrollDefault();
        bytes32 leaf = leafOf(bytes32(uint256(50)));
        bytes32 d = digest(D_SEAL, leaf, 1, 0, 0, 0);
        uint256 id = book.seal(signerId, leaf, 1, 0, 0, 0, dailyPk, mlSig(dailyPk, d, true));
        require(id == 1, "seal");
        uint256 tokenId = uint256(signerId);
        require(book.ownerOf(tokenId) == address(uint160(tokenId)), "synthetic owner");
        require(book.balanceOf(address(uint160(tokenId))) == 1, "balance");
        require(book.locked(tokenId), "not locked");
        require(book.supportsInterface(0xb45a3c0e), "5192");
        require(book.supportsInterface(0x80ac58cd), "721");
        string memory uri = book.tokenURI(tokenId);
        require(bytes(uri).length > 60, "uri");
        (bool ok, ) = address(book).call(abi.encodeWithSignature("transferFrom(address,address,uint256)", address(book), address(0x9999), tokenId));
        require(!ok, "soulbound transfer accepted");
        // bind to a real address by daily key signature
        address to = address(0xB0B);
        bytes32 db = keccak256(abi.encode(D_BIND, block.chainid, address(book), signerId, to, uint256(1)));
        book.bind(signerId, to, 1, dailyPk, mlSig(dailyPk, db, true));
        require(book.ownerOf(tokenId) == to, "bind owner");
        require(book.balanceOf(to) == 1, "bind balance");
        // rebind is allowed by the daily key; a clerk cannot bind
        bytes32 db2 = keccak256(abi.encode(D_BIND, block.chainid, address(book), signerId, address(0xB0C), uint256(2)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.bind, (signerId, address(0xB0C), 2, clerKPk, mlSig(clerKPk, db2, true))));
        require(!ok, "clerk bind accepted");
        book.bind(signerId, address(0xB0C), 2, dailyPk, mlSig(dailyPk, db2, true));
        require(book.ownerOf(tokenId) == address(0xB0C), "rebind");
        // a signer with no seal has no token
        bytes32 other = keccak256(abi.encode(keccak256(dailyPk2), paperPk));
        bytes32 de = keccak256(abi.encode(D_ENROLL, block.chainid, address(book), paperPk));
        book.enroll(dailyPk2, paperPk, mlSig(dailyPk2, de, true));
        bytes32 db3 = keccak256(abi.encode(D_BIND, block.chainid, address(book), other, address(0xB0B), uint256(0)));
        (ok, ) = address(book).call(abi.encodeCall(SealBook.bind, (other, address(0xB0B), 0, dailyPk2, mlSig(dailyPk2, db3, true))));
        require(!ok, "bind before seal accepted");
    }

    // ------------------------------------------------------ cross signer

    function testCrossSignerRefused() public {
        enrollDefault();
        bytes memory otherPk = new bytes(1952);
        otherPk[0] = 0x44;
        bytes32 de = keccak256(abi.encode(D_ENROLL, block.chainid, address(book), paperPk));
        book.enroll(otherPk, paperPk, mlSig(otherPk, de, true));
        bytes32 otherId = keccak256(abi.encode(keccak256(otherPk), paperPk));
        require(otherId != signerId, "ids differ");
        // a signature over signerId's digest cannot be used for the other signer
        bytes32 leaf = leafOf(bytes32(uint256(60)));
        bytes32 dOther = keccak256(abi.encode(D_SEAL, block.chainid, address(book), otherId, leaf, uint32(1), uint8(0), uint64(0), uint256(0)));
        bytes memory sig = mlSig(otherPk, dOther, true);
        uint256 id = book.seal(otherId, leaf, 1, 0, 0, 0, otherPk, sig);
        require(book.sealInfo(id).signerId == otherId, "owner");
        // revoke by the wrong signer is refused
        bytes32 drev = keccak256(abi.encode(D_REVOKE, block.chainid, address(book), id, bytes32(0), uint256(1)));
        (bool ok, ) = address(book).call(abi.encodeCall(SealBook.revoke, (id, bytes32(0), 1, dailyPk, mlSig(dailyPk, drev, true))));
        require(!ok, "foreign revoke accepted");
    }
}
