// Bundle entry: makes the library usable both as an ES module and as a global in a plain page.
import * as lib from '../lib/src/index.mjs';
if (typeof globalThis !== 'undefined') globalThis.UNTIL = lib;
export * from '../lib/src/index.mjs';
export default lib;
