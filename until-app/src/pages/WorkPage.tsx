// "Seal your work": a public repository's newest commit under X Layer's own clock.
import { useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../i18n.tsx';
import { Wax } from '../components/letter/Wax.tsx';
import { WorkFacts } from '../components/work/WorkFacts.tsx';
import { WORK } from '../components/work/words.ts';
import { getChain } from '../lib/client.ts';
import { myKeys } from '../lib/keys.ts';
import { copyText, downloadText } from '../lib/share/download.ts';
import { utf8 } from '../lib/until/bytes.ts';
import { officeCode } from '../lib/until/codes.ts';
import { proofToJson, type Proof } from '../lib/until/proof.ts';
import { namesKey, readWork, WorkTrouble, type Work } from '../lib/work/github.ts';
import { recordLine } from '../lib/work/record.ts';
import '../brand/work.css';

type Kept = 'yes' | 'no' | 'no-server';
interface Done { proof: Proof; line: string; kept: Kept; named: boolean; code: string }

const site = () => (/^(localhost|127\.|\[)/.test(location.hostname) ? location.origin : `https://${location.host}`);
const readmeLine = (id: string) => `[![sealed on X Layer](${site()}/s/${id}/badge.svg)](${site()}/s/${id})`;

export function WorkPage() {
  const { lang } = useI18n(), w = WORK[lang];
  const [repo, setRepo] = useState(''), [contract, setContract] = useState('');
  const [work, setWork] = useState<Work | null>(null), [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState<'reading' | 'sealing' | 'keeping' | null>(null);
  const [note, setNote] = useState(''), [copied, setCopied] = useState(false);
  const pressed = useRef(false);

  async function read(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setNote(''); setBusy('reading');
    void myKeys().catch((x) => console.warn('keys', x)); // made while GitHub answers, so the seal does not wait
    try {
      setWork(await readWork(repo, contract));
      window.scrollTo({ top: 0 });
    } catch (x) {
      if (!(x instanceof WorkTrouble)) console.error('read work', x);
      const t = x instanceof WorkTrouble ? x : new WorkTrouble('offline');
      setNote(w.trouble[t.why](t.until ? new Date(t.until * 1000).toLocaleTimeString(lang === 'tr' ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : ''));
    } finally { setBusy(null); }
  }

  async function keep(line: string, proof: Proof): Promise<Kept> {
    try {
      const res = await fetch('/v1/work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ record: line, proof }) });
      if (!(res.headers.get('content-type') ?? '').includes('json')) return 'no-server';
      if (!res.ok) console.warn('keep work', res.status, await res.text());
      return res.ok ? 'yes' : 'no';
    } catch (e) { console.warn('keep work', e); return 'no'; }
  }

  async function seal() {
    if (!work || pressed.current) return;
    pressed.current = true; setNote(''); setBusy('sealing');
    try {
      const line = recordLine(work.record), [chain, { signer, stored }, { sealWithChain }] = await Promise.all([getChain(), myKeys(), import('../lib/until/chain-ops.ts')]);
      const proof = await sealWithChain(chain, signer, utf8(line), { kind: 1, name: 'work.json', signerName: stored.name });
      const code = officeCode(signer.signerId), [kept, named] = await Promise.all([keep(line, proof), namesKey(work.record, code)]);
      setDone({ proof, line, kept, named, code });
      window.scrollTo({ top: 0 });
    } catch (e) {
      console.error('seal work', e);
      setNote(w.failed);
    } finally { pressed.current = false; setBusy(null); }
  }

  async function keepAgain() {
    if (!done || busy) return;
    setBusy('keeping');
    const kept = await keep(done.line, done.proof);
    setDone({ ...done, kept }); setBusy(null);
  }

  const next = () => { setWork(null); setDone(null); setNote(''); setRepo(''); setContract(''); setCopied(false); window.scrollTo({ top: 0 }); };

  if (work && done) {
    const { proof, line, kept, named, code } = done, id = proof.seal.id, name = work.record.repo.split('/').pop();
    return (
      <div className="desk work">
        <h1 className="letter-title">{w.done}</h1>
        <p className="words-lead">{w.says}</p>
        <WorkFacts work={work.record} message={work.message} sealedAt={proof.chain.time} />
        {kept === 'yes' ? (
          <section>
            <h2 className="part">{w.readme}</h2>
            <p className="badge-row"><img src={`/s/${id}/badge.svg`} alt="sealed on X Layer" height={24} /></p>
            <pre className="line-code">{readmeLine(id)}</pre>
            <button type="button" className="main-button" onClick={() => void copyText(readmeLine(id)).then(setCopied)}>{copied ? w.copied : w.copy}</button>
            <p className="small-print">{w.readmeHow}</p>
          </section>
        ) : kept === 'no' ? (
          <section role="alert"><p className="words-lead">{w.notKept}</p><button type="button" className="main-button" disabled={busy !== null} onClick={() => void keepAgain()}>{w.again}</button></section>
        ) : <p className="words-lead">{w.practice}</p>}
        <h2 className="part">{w.files}</h2>
        <p className="words-lead">{w.filesHow}</p>
        <div className="two">
          <button type="button" className="quiet" onClick={() => downloadText(line, `${name}-${work.record.commit.slice(0, 7)}.json`)}>{w.record}</button>
          <button type="button" className="quiet" onClick={() => downloadText(proofToJson(proof), `${name}-${work.record.commit.slice(0, 7)}.until`)}>{w.proof}</button>
        </div>
        <div className="key-note">{named ? <p>{w.named}</p> : <p>{w.nameIt}</p>}<p className="mono">{code}</p></div>
        <a className="quiet link" href={`#/wall/${id}`}>{w.open}</a>
        <button type="button" className="quiet" onClick={next}>{w.other}</button>
      </div>
    );
  }

  if (work) {
    return (
      <div className="desk work">
        <h1 className="letter-title">{work.record.repo.split('/').pop()}</h1>
        <WorkFacts work={work.record} message={work.message} />
        <button type="button" className="seal-button apart" disabled={busy !== null} aria-busy={busy === 'sealing'} onClick={() => void seal()}><Wax size={104} /><span>{w.seal}</span></button>
        <p className={`seal-under${note ? ' told' : ''}`} role={note ? 'alert' : 'status'}>{note || (busy === 'sealing' ? w.sealing : w.will)}</p>
        <button type="button" className="quiet" disabled={busy !== null} onClick={next}>{w.other}</button>
      </div>
    );
  }

  return (
    <div className="desk work">
      <h1 className="letter-title">{w.title}</h1>
      <p className="words-lead">{w.lead}</p>
      <form onSubmit={(e) => void read(e)} noValidate>
        <div className="sheet form-sheet">
          <label>{w.repo}<input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={w.repoHint} inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={400} /></label>
          <label>{w.contract}<input value={contract} onChange={(e) => setContract(e.target.value)} placeholder={w.contractHint} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} /></label>
        </div>
        <button type="submit" className="main-button" disabled={busy !== null || !repo.trim()}>{busy === 'reading' ? w.reading : w.read}</button>
        <p className={`seal-under${note ? ' told' : ''}`} role={note ? 'alert' : undefined}>{note || w.will}</p>
      </form>
    </div>
  );
}
