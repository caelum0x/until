// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Stand-ins for the two built-in checks, etched at their real addresses on a local chain.
///         Storage slot 0: 0 = strict, 1 = lenient (any input of the right length passes).
///         Storage slot 1 (strict): the one digest that is accepted this call; the test sets it
///         before each call, so a digest built with another chain id or another contract fails.
///         Strict mode also refuses a signature whose first byte is not 0x01.
contract MockML {
    fallback() external {
        bytes memory input = msg.data;
        bool lenient;
        bytes32 expected;
        assembly {
            lenient := sload(0)
            expected := sload(1)
        }
        bool ok = input.length == 1952 + 3309 + 32;
        if (ok && !lenient) {
            bytes32 digest;
            assembly {
                digest := mload(add(input, add(32, 5261)))
            }
            ok = input[1952] == 0x01 && digest == expected;
        }
        bytes32 out = ok ? bytes32(uint256(1)) : bytes32(0);
        assembly {
            mstore(0, out)
            return(0, 32)
        }
    }
}

contract MockSLH {
    fallback() external {
        bytes memory input = msg.data;
        bool lenient;
        bytes32 expected;
        assembly {
            lenient := sload(0)
            expected := sload(1)
        }
        bool ok = input.length == 32 + 32 + 7856;
        if (ok && !lenient) {
            bytes32 digest;
            assembly {
                digest := mload(add(input, add(32, 32)))
            }
            ok = input[64] == 0x01 && digest == expected;
        }
        bytes32 out = ok ? bytes32(uint256(1)) : bytes32(0);
        assembly {
            mstore(0, out)
            return(0, 32)
        }
    }
}
