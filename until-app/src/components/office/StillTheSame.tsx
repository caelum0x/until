import { useEffect, useState, type ReactNode } from 'react';
import { loadClerks } from '../../lib/office-store.ts';
import { clerkCode, officeCode } from '../../lib/until/codes.ts';
import { CLERKS, numberIn } from '../clerks/words.ts';
import { useI18n, formatDate } from '../../i18n.tsx';
import { getChain } from '../../lib/client.ts';
import { askChain, type Said } from '../../lib/until/chain-ops.ts';
import { judge, type Appointed } from '../../lib/until/authority.ts';
import { toHex } from '../../lib/until/bytes.ts';
import { documentLeaf } from '../../lib/until/hash.ts';
import { verifyHashed, type Proof, type VerifyResult } from '../../lib/until/proof.ts';
import { sha256Of } from '../../lib/until/worker-client.ts';
import { Wax } from '../letter/Wax.tsx';
import { OFFICE } from './words.ts';

const PATIENCE = 6000; // then the page says what it can prove alone; a later answer still counts
type Answer = Said['is'] | 'silent';
interface Props { proof: Proof; bytes: Uint8Array; name: string; text?: string; onNext: () => void; children?: ReactNode }

/**
 * A paper and its proof, perhaps many years later. The paper, the key and the signature are proven on this device alone.
 * When it was sealed only the chain can prove: a file can say any date, so until the chain has answered nothing is called good.
 */
export function StillTheSame({ proof, bytes, name, text, onNext, children }: Props) {
  const { lang, t } = useI18n();
  const w = OFFICE[lang], c = CLERKS[lang];
  const [found, setFound] = useState<VerifyResult | null>(null);
  const [clerk, setClerk] = useState<Appointed | null>(null);
  const [said, setSaid] = useState<(Omit<Said, 'is'> & { is: Answer }) | null>(null); // null: asking
  const [known, setKnown] = useState(''); // the clerk's name, when this is the device that appointed it

  useEffect(() => {
    let alive = true;
    const late = window.setTimeout(() => setSaid((s) => s ?? { is: 'silent' }), PATIENCE);
    (async () => {
      const digest = await sha256Of(bytes);
      if (!alive) return;
      const judged = judge(proof.signer, { chainId: proof.chain.id, contract: proof.chain.contract });
      setClerk(judged.missing ? null : judged.clerk);
      setFound(verifyHashed(proof, digest, bytes.length));
      const answer = await askChain(await getChain(), proof, toHex(documentLeaf(digest))).catch((e) => { console.warn('chain', e); return { is: 'silent' as const }; });
      if (alive) setSaid(answer);
    })().catch((e) => { console.error('check', e); });
    loadClerks().then((all) => { if (alive) setKnown(all.find((k) => k.pk.toLowerCase() === proof.signer.dailyPk.toLowerCase())?.name ?? ''); }, (e) => console.error('clerks', e));
    return () => { alive = false; clearTimeout(late); };
  }, [proof, bytes]);

  const head = (): [string, boolean | null] => { // what stands above, and whether the seal holds; null: not known yet
    if (!found) return [w.looking, null];
    if (!found.checked.dailySignature || !found.checked.signerId) return [w.tampered, false];
    if (['document-hash', 'document-bytes', 'root'].some((r) => found.reasons.includes(r as never))) return [w.other, false];
    if (found.reasons.includes('clerk-limit')) return [w.beyond, false];
    if (found.reasons.some((r) => r !== 'expired')) return [w.tampered, false];
    if (!said) return [w.looking, null];
    if (said.is === 'taken-back') return [w.takenBack, false];
    if (said.is === 'run-out' || found.expired) return [w.over, false];
    if (said.is === 'practice') return [w.practice, false];
    return said.is === 'stands' || said.is === 'silent' ? [w.still, true] : [w.notThere, false];
  };
  // a file can carry any name; the one this signer came with the first time goes before it
  // no chain knows a name: the file and our server have to agree, else both are named and neither is believed
  const nameOf = (file: string, server = '') => file && server ? (file === server ? file : w.twoNames(file, server)) : file ? w.fileSays(file) : server ? w.serverSays(server) : w.noName;
  const [title, good] = head(), who = nameOf(proof.signer.name, said?.name), others = proof.seal.count - 1;
  const day = said?.sealedAt ? formatDate(said.sealedAt, lang) : proof.chain.time ? w.fileSays(formatDate(proof.chain.time, lang)) : t('common.unknown');

  return (
    <div className="desk" aria-busy={good === null}>
      <h1 className="letter-title" role="status">{title}</h1>
      <div className={`sheet paper-sheet judged${good === false ? ' fallen' : good === null ? ' looking' : ''}`}>
        {text === undefined ? <p className="paper-name">{name}</p> : <div className="sheet-text">{text}</div>}
        <Wax size={74} />
      </div>
      <dl className="facts">
        <div><dt>{w.sealedOn}</dt><dd>{day}</dd></div>
        <div><dt>{w.sealer}</dt><dd><bdi>{clerk ? `${known ? `${known}, ` : ''}${w.clerkOf(who)}` : who}</bdi></dd></div>
        {found?.checked.signerId && <div className="tall"><dt>{c.officeKey}</dt><dd className="mono">{officeCode(proof.signer.id)}</dd></div>}
        {others > 0 && <div><dt>{w.among}</dt><dd>{w.amongN(numberIn(lang, others))}</dd></div>}
        <div><dt>{w.chain}</dt><dd>{said ? w.chainSays[said.is] : '…'}</dd></div>
      </dl>
      {clerk && good && (
        <p className="why"><b>{c.why}</b><br />{c.because(numberIn(lang, clerk.maxDocuments), formatDate(clerk.until, lang))}<br /><span>{c.key(clerkCode(proof.signer.dailyPk))}</span></p>
      )}
      <p className="seal-under">{!said?.sealedAt ? w.provenAlone : said.by === 'browser' ? w.provenDirect : w.provenHere}</p>
      {found && found.reasons.length > 0 && (
        <details className="more">
          <summary>{t('pdf.errors')}</summary>
          <ul className="sources">{found.reasons.map((r) => <li key={r}>{t(`verify.reason.${r}` as Parameters<typeof t>[0])}</li>)}</ul>
        </details>
      )}
      {good && children}
      <button type="button" className="quiet" onClick={onNext}>{w.next}</button>
    </div>
  );
}
