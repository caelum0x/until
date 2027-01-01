# X Layer's own post-quantum kit, unchanged

`ml-dsa/` and `slh-dsa/` are copied byte for byte from `pqc/js` of https://github.com/okx/xlayer-sdk, commit 3116195 (15 December 2026), package `xlayer-pqc` 0.1.0 by OKX.
Licence as its `package.json` declares it: **MIT OR Apache-2.0**; the repository carries no licence text of its own. We use it under MIT: https://opensource.org/license/mit

It asks for `@noble/post-quantum` 0.7.1. Here it runs on 0.8.2. Its own 48 tests, with the NIST ACVP and Wycheproof vectors, pass on that version (run on 1 January 2027).
