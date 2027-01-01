import { useEffect, useState } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { useChain } from '../chain-context.tsx';
import type { ShownSeal } from '../lib/until/adapter.ts';
import { officeCode } from '../lib/until/codes.ts';
import { Wax } from '../components/letter/Wax.tsx';
import { WALL } from '../components/wall/words.ts';

const PAGE = 24;

export function WallPage() {
  const { lang } = useI18n();
  const w = WALL[lang];
  const { chain, mode, error } = useChain();
  const [seals, setSeals] = useState<ShownSeal[] | null>(null);
  const [ours, setOurs] = useState(0);
  const [failed, setFailed] = useState(false);

  async function read(before: number) {
    if (!chain) return;
    setFailed(false);
    try {
      const got = await chain.list(before, PAGE);
      setSeals((had) => (before ? [...(had ?? []), ...got.items] : got.items));
      setOurs(got.ours ?? 0);
    } catch (e) {
      console.warn('wall', e);
      setFailed(true);
    }
  }
  useEffect(() => { void read(0); }, [chain]);

  const mine = (s: ShownSeal) => s.ours || s.test;
  const others = seals?.filter((s) => !mine(s)) ?? [], own = seals?.filter(mine) ?? [];
  const oldest = seals?.length ? Number(seals[seals.length - 1].id) : 0;
  return (
    <div className="desk">
      <h1 className="letter-title">{w.title}</h1>
      {mode && <p className="chain-line">{mode === 'relay' ? w.real : w.practice}</p>}
      {others.length > 0 && <p className="words-lead">{w.lead}</p>}
      {(failed || error) && <p className="words-lead" role="alert">{w.failed} <button type="button" className="inline" onClick={() => (chain ? read(0) : location.reload())}>{w.again}</button></p>}
      {!seals && !failed && !error && <p className="words-lead" role="status">{w.loading}</p>}
      {seals && others.length === 0 && (
        <div className="nothing">
          <p>{seals.length === 0 ? w.empty : w.nobody}</p>
          <a className="main-button" href="#/">{w.write}</a>
        </div>
      )}
      {others.length > 0 && <ul className="wall">{others.map((s) => <Envelope key={s.id} seal={s} />)}</ul>}
      {own.length > 0 && (
        <details className="more own">
          <summary>{w.oursTitle(Math.max(ours, own.length))}</summary>
          <ul className="wall">{own.map((s) => <Envelope key={s.id} seal={s} />)}</ul>
        </details>
      )}
      {seals && oldest > 1 && <button type="button" className="quiet" onClick={() => read(oldest)}>{w.older}</button>}
    </div>
  );
}

function Envelope({ seal: s }: { seal: ShownSeal }) {
  const { lang } = useI18n();
  const w = WALL[lang];
  return (
    <li>
      <a href={`#/wall/${s.id}`} className={s.revoked ? 'gone' : ''}>
        <span className="envelope small" aria-hidden="true">
          <i className="env-back" /><i className="env-front" /><i className="env-crease" /><i className="env-flap" />
          <Wax size={46} className="env-seal" />
        </span>
        <span className="wall-name"><bdi>{s.test ? w.test : s.ours ? w.ours : s.name || w.noName}</bdi></span>
        <span className="wall-meta">{formatDate(s.sealedAt, lang)} · {s.kind === 0 ? w.letter : s.kind === 1 ? w.document : w.folder(s.count)}{s.revoked ? ` · ${w.revoked}` : ''}</span>
        <span className="wall-meta mono" title={officeCode(s.signerId)}>{s.root.slice(2, 10)}…{s.root.slice(-6)}</span>
      </a>
    </li>
  );
}
