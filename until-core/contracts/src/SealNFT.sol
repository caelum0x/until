// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title SealNFT
/// @notice Minimal ERC-721 that is also ERC-5192: every token is soulbound.
///         One token per signerId; tokenId = uint256(signerId). Its first owner is the
///         synthetic address address(uint160(signerId)); the daily key may bind it to a
///         real address once and again whenever the key rotates holder.
abstract contract SealNFT {
    string public constant name = "UNTIL Signer";
    string public constant symbol = "UNTIL";

    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) private _tokenApprovals;
    mapping(address => mapping(address => bool)) private _operatorApprovals;
    mapping(uint256 => uint16) private _classYear;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    function supportsInterface(bytes4 interfaceId) public pure virtual returns (bool) {
        return interfaceId == 0x01ffc9a7 // ERC-165
            || interfaceId == 0x80ac58cd // ERC-721
            || interfaceId == 0x5b5e139f // ERC-721 Metadata
            || interfaceId == 0xb45a3c0e; // ERC-5192
    }

    function balanceOf(address owner) public view returns (uint256) {
        require(owner != address(0), "zero address");
        return _balances[owner];
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address owner = _owners[tokenId];
        require(owner != address(0), "no token");
        return owner;
    }

    function getApproved(uint256 tokenId) public view returns (address) {
        require(_owners[tokenId] != address(0), "no token");
        return _tokenApprovals[tokenId];
    }

    function isApprovedForAll(address owner, address operator) public view returns (bool) {
        return _operatorApprovals[owner][operator];
    }

    /// @notice ERC-5192: the token is permanently locked to one holder.
    function locked(uint256 tokenId) external view returns (bool) {
        require(_owners[tokenId] != address(0), "no token");
        return true;
    }

    function approve(address to, uint256 tokenId) external {
        address owner = ownerOf(tokenId);
        require(msg.sender == owner || _operatorApprovals[owner][msg.sender], "not owner");
        _tokenApprovals[tokenId] = to;
        emit Approval(owner, to, tokenId);
    }

    function setApprovalForAll(address operator, bool approved) external {
        _operatorApprovals[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    /// @notice ERC-5192: transfers are refused. Only SealBook's bind (a daily-key signature) moves a token.
    function transferFrom(address, address, uint256) public pure {
        revert("soulbound");
    }

    function safeTransferFrom(address, address, uint256) public pure {
        revert("soulbound");
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert("soulbound");
    }

    /// @notice On-chain metadata, base64 JSON, no server.
    function tokenURI(uint256 tokenId) external view returns (string memory) {
        require(_owners[tokenId] != address(0), "no token");
        bytes32 signerId = bytes32(tokenId);
        string memory year = _toString(uint256(_classYear[tokenId]));
        bytes memory json = abi.encodePacked(
            '{"name":"UNTIL Class of ', year,
            '","description":"Soulbound signer certificate. Daily key: ML-DSA-65 (lattice). Paper key: SLH-DSA-SHA2-128s (hash).",',
            '"attributes":[{"trait_type":"Class","value":"', year,
            '"},{"trait_type":"Daily","value":"ML-DSA-65"},{"trait_type":"Paper","value":"SLH-DSA-SHA2-128s"},',
            '{"trait_type":"signerId","value":"0x', _hex32(signerId), '"}]}'
        );
        return string(abi.encodePacked("data:application/json;base64,", _base64(json)));
    }

    function _mintSoulbound(bytes32 signerId, uint16 year) internal {
        uint256 tokenId = uint256(signerId);
        require(_owners[tokenId] == address(0), "token exists");
        address owner = address(uint160(tokenId));
        require(owner != address(0), "zero owner");
        _owners[tokenId] = owner;
        _balances[owner] += 1;
        _classYear[tokenId] = year;
        emit Transfer(address(0), owner, tokenId);
    }

    function _moveToken(uint256 tokenId, address to) internal {
        address from = ownerOf(tokenId);
        require(to != address(0), "zero address");
        require(to != from, "same owner");
        _balances[from] -= 1;
        _balances[to] += 1;
        _owners[tokenId] = to;
        delete _tokenApprovals[tokenId];
        emit Transfer(from, to, tokenId);
    }

    function _yearOf(uint256 timestamp) internal pure returns (uint16 year) {
        uint256 y = 1970;
        for (;;) {
            uint256 next = y + 1;
            // days from 1970 to Jan 1 of `next`, proleptic Gregorian
            uint256 daysFromEpoch = 365 * (next - 1970) + _leapsBefore(next);
            if (timestamp < daysFromEpoch * 86400) return uint16(y);
            y = next;
        }
    }

    function _leapsBefore(uint256 year) private pure returns (uint256) {
        uint256 y = year - 1;
        return (y / 4 - y / 100 + y / 400) - 477;
    }

    function _toString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    function _hex32(bytes32 value) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory out = new bytes(64);
        for (uint256 i = 0; i < 32; i++) {
            uint8 b = uint8(value[i]);
            out[2 * i] = alphabet[b >> 4];
            out[2 * i + 1] = alphabet[b & 0x0f];
        }
        return string(out);
    }

    function _base64(bytes memory data) internal pure returns (string memory) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        uint256 len = data.length;
        if (len == 0) return "";
        bytes memory out = new bytes(4 * ((len + 2) / 3));
        uint256 j = 0;
        for (uint256 i = 0; i < len; i += 3) {
            uint256 a = uint8(data[i]);
            uint256 b = i + 1 < len ? uint8(data[i + 1]) : 0;
            uint256 c = i + 2 < len ? uint8(data[i + 2]) : 0;
            uint256 n = (a << 16) | (b << 8) | c;
            out[j++] = table[(n >> 18) & 63];
            out[j++] = table[(n >> 12) & 63];
            out[j++] = i + 1 < len ? table[(n >> 6) & 63] : bytes1(0x3d);
            out[j++] = i + 2 < len ? table[n & 63] : bytes1(0x3d);
        }
        return string(out);
    }
}
