import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** The page for judges shows the contract's source and what it costs. Both must be the same contract. */
const sameContract = (): Plugin => ({
  name: 'same-contract',
  buildStart() {
    const { contract, contractSha256 } = JSON.parse(readFileSync(new URL('src/data/gas.json', import.meta.url), 'utf8'));
    const now = createHash('sha256').update(readFileSync(new URL(`../${contract}`, import.meta.url))).digest('hex');
    if (now !== contractSha256) this.warn(`${contract} is not the contract that was measured (${now.slice(0, 16)}, measured ${contractSha256.slice(0, 16)}): do not publish this build. Restore the contract or run scripts/gas.mjs`);
  },
});

export default defineConfig({
  plugins: [react(), sameContract()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
