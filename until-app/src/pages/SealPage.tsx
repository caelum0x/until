// The check behind one envelope of the wall.
import { useEffect, useState } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { useChain } from '../chain-context.tsx';
import { officeCode } from '../lib/until/codes.ts';
import { documentLeaf } from '../lib/until/hash.ts';
import { toHex } from '../lib/until/bytes.ts';
import { sha256Of } from '../lib/until/worker-client.ts';
import { WorkPart } from '../components/work/WorkPart.tsx';
import '../brand/work.css';
import { lookAt, type Looked } from '../components/wall/look.ts';
import { WALL } from '../components/wall/words.ts';
import { tokenPage, txPage } from '../lib/explorer.ts';

export function SealPage({ id }: { id: string }) {
  const { lang } = useI18n();
  const w = WALL[lang];
  const { chain, mode, error } = useChain();
  const [seen, setSeen] = useState<Looked | null | 'failed' | undefined>(undefined);
  const [file, setFile] = useState<boolean | null>(null);
  const [contract, setContract] = useState('');
  const [asked, setAsked] = useState<'asking' | 'yes' | 'no' | 'silent' | null>(null);
  const ask = seen && typeof seen === 'object' ? seen.ask : null;
  useEffect(() => {
    if (!ask || mode !== 'relay') return;
    let alive = true;
    setAsked('asking');
    ask().then((good) => { if (alive) setAsked(good ? 'yes' : 'no'); }, (e) => { console.warn('X Layer', e); if (alive) setAsked('silent'); });
    return () => { alive = false; };
  }, [ask, mode]);
  useEffect(() => { chain?.config().then((c) => setContract(c.contract), (e) => console.warn('config', e)); }, [chain]);
  useEffect(() => {
    if (chain) lookAt(chain, id).then(setSeen, (e) => { console.warn('seal', e); setSeen('failed'); });
  }, [chain, id]);

  async function compare(f: File | undefined) {
    if (!f || !chain) return;
    setFile(null);
    try {
      const leaf = toHex(documentLeaf(await sha256Of(new Uint8Array(await f.arrayBuffer()))));
      const state = await chain.check(id, leaf, []);
      setFile(state !== 0 && state !== 4 && seen !== null && typeof seen === 'object' && leaf.toLowerCase() === seen.view.seal.root.toLowerCase());
    } catch (e) { console.warn('file', e); setSeen('failed'); }
  }

  const back = <p className="chain-line"><a href="#/wall">{w.back}</a></p>;
  if (seen === 'failed' || error) return <div className="desk">{back}<p className="words-lead" role="alert">{w.failed}</p></div>;
  if (seen === undefined) return <div className="desk">{back}<p className="words-lead" role="status">{w.loading}</p></div>;
  if (seen === null) return <div className="desk">{back}<h1 className="letter-title">{w.seal(id)}</h1><p className="words-lead">{w.missing}</p></div>;

  const { seal, signer } = seen.view;
  const broken = seen.signature === 'broken';
  return (
    <div className="desk">
      {back}
      <h1 className={`letter-title${broken || seen.state !== 'good' ? ' wrong' : ''}`}>{broken ? w.sigBad : seen.state === 'good' ? w.good : seen.state === 'revoked' ? w.taken : w.over}</h1>
      <p className="chain-line">{w.seal(id)} · {mode === 'relay' ? w.real : w.practice}{seal.test ? ` ${w.test}.` : seal.ours ? ` ${w.ours}.` : ''}</p>
      {seal.kind === 0 && <a className="main-button" href="#/">{w.writeYours}</a>}
      <dl className="facts">
        <div><dt>{w.when}</dt><dd>{formatDate(seal.sealedAt, lang)}</dd></div>
        <div><dt>{w.what}</dt><dd>{seal.kind === 0 ? w.letter : seal.kind === 1 ? w.document : w.folder(seal.count)}{seal.forLife ? ` · ${w.forLife}` : ''}</dd></div>
        {seal.validUntil !== 0 && <div><dt>{w.until}</dt><dd>{formatDate(seal.validUntil, lang)}</dd></div>}
        <div><dt>{w.name}</dt><dd><bdi>{signer?.name || w.noName}</bdi></dd></div>
        <div className="tall"><dt>{w.key}</dt><dd className="mono">{officeCode(seal.signerId)}</dd></div>
        <div className="tall"><dt>{w.hash}</dt><dd className="mono">{seal.root}</dd></div>
      </dl>
      {seal.kind === 1 && seal.count === 1 && mode === 'relay' && <WorkPart id={seal.id} root={seal.root} signerId={seal.signerId} sealedAt={seal.sealedAt} />}
      <h2 className="part">{w.here}</h2>
      <ul className="lines">
        <li className={broken ? 'wrong' : ''}>{seen.signature === 'holds' ? w.sigGood : broken ? w.sigBad : w.sigUnseen}</li>
        {asked && <li className={asked === 'no' ? 'wrong' : ''} role="status">{w.asked[asked]}</li>}
        {seen.key && <li>{seen.key === 'first' ? w.keyFirst : seen.key === 'present' ? w.keyPresent : w.keyOther}{seen.replaced ? ` ${w.keyOld}` : ''}</li>}
        <li>{w.nameNote}</li>
      </ul>
      {mode === 'relay' && contract && (
        <p className="small-print">{w.onExplorer}: {seal.tx && <><a href={txPage(seal.tx)} rel="noreferrer">{w.theTx}</a> · </>}<a href={tokenPage(contract)} rel="noreferrer">{w.theToken}</a></p>
      )}
      {seal.count === 1 ? (
        <label className="main-button file-button">
          {w.file}
          <input type="file" className="sr-only" onChange={(e) => { void compare(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      ) : <p className="words-lead">{w.folderNote}</p>}
      {file !== null && <p className={`verdict${file ? '' : ' wrong'}`} role="status">{file ? w.fileYes : w.fileNo}</p>}
    </div>
  );
}
