import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ChainClient } from './lib/until/adapter.ts';
import { getChain } from './lib/client.ts';

interface ChainValue {
  chain: ChainClient | null;
  mode: 'standin' | 'relay' | null;
  error: string | null;
}

const Ctx = createContext<ChainValue>({ chain: null, mode: null, error: null });

export function ChainProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<ChainValue>({ chain: null, mode: null, error: null });
  useEffect(() => {
    let alive = true;
    // our server may run the practice book too: only the chain's own word says whether this is X Layer
    getChain()
      .then(async (chain) => {
        const { standin } = await chain.config();
        if (alive) setValue({ chain, mode: standin ? 'standin' : 'relay', error: null });
      })
      .catch((e) => { if (alive) setValue({ chain: null, mode: null, error: e instanceof Error ? e.message : 'chain unavailable' }); });
    return () => { alive = false; };
  }, []);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useChain(): ChainValue {
  return useContext(Ctx);
}
