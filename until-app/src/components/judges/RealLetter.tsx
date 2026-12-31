// A letter that stands on the chain this page is connected to: the one last published, or one kept on this device. Never made up.
import { useEffect, useState } from 'react';
import { useI18n, formatDateTime } from '../../i18n.tsx';
import type { ChainClient } from '../../lib/until/adapter.ts';
import { verify, proofToJson, type Proof } from '../../lib/until/proof.ts';
import { letterBytes, letterDocument, type Written } from '../../lib/until/letter.ts';
import { leafOfBytes } from '../../lib/until/hash.ts';
import { toHex } from '../../lib/until/bytes.ts';
import { askChain } from '../../lib/until/chain-ops.ts';
import { officeCode } from '../../lib/until/codes.ts';
import { listLetters } from '../../lib/store/repo.ts';
import { downloadText } from '../../lib/share/download.ts';
import { JUDGES } from './words.ts';

interface Found extends Written { proof: Proof; published: boolean }

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return (await res.json()) as T;
}

async function findLetter(chain: ChainClient): Promise<Found | null> {
  const ref = await chain.config();
  const here = (p: Proof) => p.chain.id === ref.chainId && p.chain.contract.toLowerCase() === ref.contract.toLowerCase();
  if (chain.mode === 'relay') {
    const { items } = await json<{ items: { id: string }[] }>('/v1/wall?limit=10');
    for (const item of items) {
      const l = await json<Written & { proof: Proof }>(`/v1/wall/${item.id}`);
      if (here(l.proof)) return { proof: l.proof, text: l.text, salt: l.salt, published: true };
    }
  }
  const mine = (await listLetters()).find((l) => here(l.proof));
  return mine ? { proof: mine.proof, text: mine.text, salt: mine.salt, published: false } : null;
}

export function RealLetter({ chain }: { chain: ChainClient }) {
  const { lang } = useI18n();
  const w = JUDGES[lang];
  const [found, setFound] = useState<Found | null | 'failed' | undefined>(undefined);
  const [rows, setRows] = useState<[string, boolean][] | 'busy' | 'failed' | null>(null);
  useEffect(() => { findLetter(chain).then(setFound, (e) => { console.warn('letter', e); setFound('failed'); }); }, [chain]);

  async function check({ proof, ...letter }: Found) {
    setRows('busy');
    try {
      const bytes = letterBytes(letter), v = verify(proof, bytes);
      const said = await askChain(chain, proof, toHex(leafOfBytes(bytes))); // also that the number is this signer's seal and no other's
      setRows([[w.cText, v.checked.documentHash && v.checked.merklePath], [w.cKey, v.checked.signerId], [w.cSig, v.checked.dailySignature && v.checked.paperSignature !== false], [said.by === 'browser' ? w.cChainDirect : w.cChain, said.is === 'stands']]);
    } catch (e) { console.warn('check', e); setRows('failed'); }
  }

  if (found === undefined) return <p className="words-lead" role="status">{w.loading}</p>;
  if (found === 'failed') return <p className="words-lead" role="alert">{w.failed}</p>;
  if (!found) return (
    <>
      <p className="words-lead">{w.noLetter}</p>
      <a className="main-button as-link" href="#/">{w.write}</a>
    </>
  );
  const { proof } = found;
  return (
    <div className="real-letter">
      <p className="small-print">{found.published ? w.published : w.mine}</p>
      <dl className="facts">
        <div><dt>{w.signed}</dt><dd>{formatDateTime(proof.chain.time, lang)}</dd></div>
        <div><dt>{w.name}</dt><dd>{proof.signer.name || w.noName}</dd></div>
        <div className="tall"><dt>{w.key}</dt><dd className="mono">{officeCode(proof.signer.id)}</dd></div>
        <div><dt>{w.seal}</dt><dd>{proof.seal.id}</dd></div>
        <div className="tall"><dt>{w.tx}</dt><dd className="mono">{proof.chain.tx}</dd></div>
      </dl>
      <button type="button" className="main-button" disabled={rows === 'busy'} onClick={() => check(found)}>{rows === 'busy' ? w.checking : w.check}</button>
      {rows === 'failed' && <p className="verdict" role="alert">{w.failed}</p>}
      {Array.isArray(rows) && (
        <ul className="came-back" role="status">
          {rows.map(([name, ok]) => <li key={name} className={ok ? '' : 'passed'}><b>{ok ? w.holds : w.fails}</b>{name}</li>)}
        </ul>
      )}
      <div className="letter-buttons">
        <button type="button" className="quiet" onClick={() => downloadText(proofToJson(proof), 'letter.until')}>{w.proofFile}</button>
        <button type="button" className="quiet" onClick={() => downloadText(letterDocument(found), 'letter.txt')}>{w.textFile}</button>
        <a className="quiet" href={`#/wall/${proof.seal.id}`}>{w.open}</a>
      </div>
    </div>
  );
}
