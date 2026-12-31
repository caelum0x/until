import { useState } from 'react';
import { useI18n } from '../../i18n.tsx';
import type { ChainClient } from '../../lib/until/adapter.ts';
import { ATTACKS, attack, type Attack, type Result } from './attacks.ts';
import { JUDGES } from './words.ts';

export function Attacks({ chain }: { chain: ChainClient }) {
  const { lang } = useI18n();
  const w = JUDGES[lang];
  const [busy, setBusy] = useState<Attack | null>(null);
  const [back, setBack] = useState<Partial<Record<Attack, Result[] | string>>>({});

  // one at a time: they share a signer and its numbers
  async function go(which: Attack) {
    setBusy(which);
    setBack((b) => ({ ...b, [which]: undefined }));
    try {
      const results = await attack(which, chain);
      setBack((b) => ({ ...b, [which]: results }));
    } catch (e) {
      console.warn('attack', which, e);
      setBack((b) => ({ ...b, [which]: e instanceof Error ? e.message : String(e) }));
    } finally { setBusy(null); }
  }

  return (
    <>
      {ATTACKS.map((a) => {
        const got = back[a], [name, what] = w.attacks[a];
        return (
          <div className="attack" key={a} data-attack={a}>
            <div className="attack-head">
              <h3>{name}</h3>
              <button type="button" disabled={busy !== null} onClick={() => go(a)}>{busy === a ? w.running : w.run}</button>
            </div>
            <p>{what}</p>
            {typeof got === 'string' && <ul className="came-back" role="alert"><li className="error"><b>{w.notRun}</b><code>{got}</code></li></ul>}
            {Array.isArray(got) && (
              <ul className="came-back" role="status">
                {got.map((r) => <li key={r.step} className={r.got}><b>{w[r.got]}</b>{w.steps[r.step]}<code>{r.said}</code></li>)}
              </ul>
            )}
            {a === 'name' && Array.isArray(got) && <p>{w.nameNote}</p>}
          </div>
        );
      })}
    </>
  );
}
