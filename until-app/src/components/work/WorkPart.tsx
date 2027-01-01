// On the page of a seal: the commit behind it, when it was somebody's work. Everything is checked again here, in the reader's browser.
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n.tsx';
import { officeCode } from '../../lib/until/codes.ts';
import { documentLeaf } from '../../lib/until/hash.ts';
import { toHex, utf8 } from '../../lib/until/bytes.ts';
import { sha256Of } from '../../lib/until/worker-client.ts';
import { namesKey, stillThere } from '../../lib/work/github.ts';
import { parseRecord, type WorkRecord } from '../../lib/work/record.ts';
import { WorkFacts } from './WorkFacts.tsx';
import { WORK } from './words.ts';

export function WorkPart({ id, root, signerId, sealedAt }: { id: string; root: string; signerId: string; sealedAt: number }) {
  const { lang } = useI18n(), w = WORK[lang];
  const [work, setWork] = useState<WorkRecord | null>(null);
  const [there, setThere] = useState<'same' | 'gone' | 'silent' | null>(null);
  const [named, setNamed] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      const res = await fetch(`/v1/work/${id}`), kept = res.ok ? await res.json() as { record: string } | null : null;
      if (!kept) return;
      const leaf = toHex(documentLeaf(await sha256Of(utf8(kept.record))));
      if (leaf.toLowerCase() !== root.toLowerCase()) throw new Error('the kept record is not what was sealed'); // our server is not believed either
      const r = parseRecord(kept.record);
      if (!alive) return;
      setWork(r);
      const [t, n] = await Promise.all([stillThere(r), namesKey(r, officeCode(signerId))]);
      if (alive) { setThere(t); setNamed(n); }
    })().catch((e) => console.warn('work', e));
    return () => { alive = false; };
  }, [id, root, signerId]);
  if (!work) return null;
  return (
    <>
      <h2 className="part">{w.part}</h2>
      <WorkFacts work={work} sealedAt={sealedAt} />
      <ul className="lines">
        {there && <li className={there === 'gone' ? 'wrong' : ''} role="status">{w[there]}</li>}
        {named && <li>{w.named}</li>}
        <li>{w.says}</li>
      </ul>
    </>
  );
}
