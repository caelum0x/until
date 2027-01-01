import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { getChain } from '../lib/client.ts';
import { myKeys, withWords, wordsAreNeeded, wordsAreOnPaper, wordsToWrite } from '../lib/keys.ts';
import { loadPost, type Post } from '../lib/office-store.ts';
import { CLERKS } from '../components/clerks/words.ts';
import { clerkOf, sealManyWithChain, sealWithChain } from '../lib/until/chain-ops.ts';
import { ChainError } from '../lib/until/sealbook.ts';
import { proofBaseName, proofToJson, type Proof } from '../lib/until/proof.ts';
import { letterBytes, parseLetterFile } from '../lib/until/letter.ts';
import { plainText } from '../lib/until/names.ts';
import { documentYears, lastYear, yearsShort } from '../lib/until/years.ts';
import { downloadBlob, downloadText } from '../lib/share/download.ts';
import { Envelope } from '../components/letter/Envelope.tsx';
import { Wax } from '../components/letter/Wax.tsx';
import { fold, type Sheet } from '../components/letter/fold.ts';
import { WORDS } from '../components/letter/words.ts';
import { PaperKey } from '../components/PaperKey.tsx';
import { OFFICE } from '../components/office/words.ts';
import { YearLine } from '../components/office/YearLine.tsx';
import { StillTheSame } from '../components/office/StillTheSame.tsx';
import { isPdf, readPdf, type Reading } from '../components/office/read.ts';
import type { PdfScanReport } from '../lib/pdf/signatures.ts';

const MOST_FILES = 20_000, OTHER_WORDS = 'other words';
const thisYear = new Date().getFullYear();
interface One { kind: 'one'; file: File; bytes: Uint8Array; report: PdfScanReport; reading: Reading }
interface Many { kind: 'many'; files: File[]; readings: (Reading | null)[] }
interface Old { kind: 'old'; proof: Proof; bytes: Uint8Array | null; name: string; text?: string }
type Desk = One | Many | Old | null;

const bytesOf = async (f: File) => new Uint8Array(await f.arrayBuffer());

/** Signed by the Government Publishing Office with RSA 2048; a work of the United States government, free for everybody. */
const SAMPLE = '/constitution.pdf';

export function OfficePage({ sample = false }: { sample?: boolean }) {
  const { lang } = useI18n();
  const w = OFFICE[lang], common = WORDS[lang], clerks = CLERKS[lang];
  const [post, setPost] = useState<Post | null>(null); // the office this phone is a clerk of
  useEffect(() => { loadPost().then(setPost, (e) => console.error('post', e)); }, []);
  const count = (n: number) => new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB').format(n);
  const [folder, setFolder] = useState(false);
  const [desk, setDesk] = useState<Desk>(null);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [must, setMust] = useState(thisYear + 50);
  const [forLife, setForLife] = useState(false);
  const [lifeWords, setLifeWords] = useState<string | null>(null); // null: the paper key is still on this device, nobody has to type
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [proofs, setProofs] = useState<Proof[] | null>(null);
  const [kept, setKept] = useState(false);
  const [words, setWords] = useState('');
  const [showWords, setShowWords] = useState(false);
  const paper = useRef<HTMLDivElement>(null), envelope = useRef<HTMLDivElement>(null), signing = useRef<Promise<Proof[]> | null>(null);

  async function takeSample() {
    setNote('');
    setBusy(w.reading);
    try {
      const res = await fetch(SAMPLE);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await take([new File([await res.blob()], w.sampleName, { type: 'application/pdf' })]);
    } catch (e) {
      console.error('sample', e);
      setNote(w.failed);
    } finally { setBusy(''); }
  }
  useEffect(() => { if (sample) void takeSample(); }, []); // the short way from the page for judges

  async function take(files: File[]) {
    setNote('');
    if (!files.length) { setNote(w.empty); return; }
    if (files.length > MOST_FILES) { setNote(w.tooMany); return; }
    const proofFile = files.length <= 2 ? files.find((f) => f.name.endsWith('.until')) : undefined;
    if (proofFile || desk?.kind === 'old') { // a paper with its proof, in one go or one after the other
      const paperFile = files.find((f) => f !== proofFile);
      try {
        if (proofFile && proofFile.size > 2_000_000) throw new Error('too large for a proof');
        const { proof, letter } = proofFile ? parseLetterFile(await proofFile.text()) : { proof: (desk as Old).proof, letter: null };
        if (letter && !paperFile) setDesk({ kind: 'old', proof, bytes: letterBytes(letter), name: proof.document.name, text: letter.text }); // a kept letter brings its text along
        else setDesk({ kind: 'old', proof, bytes: paperFile ? await bytesOf(paperFile) : null, name: paperFile ? plainText(paperFile.name) : proof.document.name });
      } catch (e) { console.warn('proof', e); setNote(w.notProof); }
      return;
    }
    void myKeys().catch(() => { /* asked again when sealing */ });
    try {
      if (files.length === 1 && !folder) { // one paper
        setBusy(w.reading);
        const bytes = await bytesOf(files[0]);
        if (!isPdf(bytes)) { setNote(w.not); return; }
        const { report, reading } = await readPdf(bytes, files[0].name);
        setMust((reading.when ? new Date(reading.when * 1000).getFullYear() : thisYear) + 50);
        setDesk({ kind: 'one', file: files[0], bytes, report, reading });
      } else {
        const readings: (Reading | null)[] = [];
        for (const f of files) { // one after the other: a folder may be larger than the memory
          const head = new Uint8Array(await f.slice(0, 9).arrayBuffer());
          readings.push(isPdf(head) ? await bytesOf(f).then((b) => readPdf(b, f.name)).then((r) => r.reading, () => null) : null);
          if (readings.length % 5 === 0 || readings.length === files.length) setBusy(w.folderRead(readings.length, files.length));
        }
        setDesk({ kind: 'many', files, readings });
      }
    } catch (e) {
      console.error('reading', e);
      setNote(w.not);
    } finally { setBusy(''); }
  }

  async function sign(on: One | Many): Promise<Proof[]> {
    const keys = await myKeys(), chain = await getChain(), held = await loadPost();
    // a clerk seals with its own key in the office's name; it has no paper key, so nothing for life
    const signer = held ? clerkOf(held.appointment, keys.signer.daily) : forLife ? await withWords(keys, lifeWords ?? '') : keys.signer;
    if (!signer) throw new Error(OTHER_WORDS);
    const opts = { signerName: held ? held.appointment.name : keys.stored.name, forLife: forLife && !held };
    setWords(held ? '' : wordsToWrite(keys));
    if (on.kind === 'one') return [await sealWithChain(chain, signer, on.bytes, { ...opts, name: on.file.name, kind: 1 })];
    async function* all(files: File[]) { for (const f of files) yield { name: f.webkitRelativePath || f.name, bytes: await bytesOf(f) }; }
    return (await sealManyWithChain(chain, signer, all(on.files), { ...opts, kind: 2 })).map((o) => o.proof);
  }

  function press() {
    if (!desk || desk.kind === 'old' || sheet) return;
    setNote('');
    const node = paper.current!;
    signing.current = new Promise((r) => setTimeout(r, 90)).then(() => sign(desk));
    signing.current.catch(() => { /* told below */ });
    setSheet({ rect: node.getBoundingClientRect(), node: node.cloneNode(true) as HTMLElement });
  }

  useLayoutEffect(() => {
    if (!sheet || !envelope.current || !signing.current) return;
    window.scrollTo({ top: 0 });
    let alive = true;
    const signed = signing.current;
    fold(sheet, envelope.current, signed).then(async () => { const p = await signed; if (alive) setProofs(p); }).catch((e) => {
      if (!alive) return;
      console.error('sealing', e);
      setSheet(null);
      const code = e instanceof ChainError && post ? e.code : '';
      setNote(code === 'unauthorized-key' ? clerks.refused : code === 'clerk-limit' ? clerks.tooMany : code === 'clerk-expired' ? clerks.expired : e instanceof Error && e.message === OTHER_WORDS ? clerks.otherWords : w.failed);
    });
    return () => { alive = false; };
  }, [sheet]);

  function again(asFolder = folder) {
    setDesk(null); setSheet(null); setProofs(null); setKept(false); setNote(''); setForLife(false); setLifeWords(null); setFolder(asFolder);
    window.scrollTo({ top: 0 });
  }

  function wantForLife(yes: boolean) {
    setForLife(yes); setNote('');
    if (yes) void myKeys().then((k) => setLifeWords(wordsAreNeeded(k) ? '' : null)); else setLifeWords(null);
  }

  async function keep() {
    if (!proofs) return;
    if (proofs.length === 1) downloadText(proofToJson(proofs[0]), proofBaseName(proofs[0]));
    else {
      const { zipSync, strToU8 } = await import('fflate');
      downloadBlob(new Blob([zipSync(Object.fromEntries(proofs.map((p, i) => [`${String(i + 1).padStart(5, '0')}-${proofBaseName(p)}`, strToU8(proofToJson(p))])), { level: 6 }) as BlobPart], { type: 'application/zip' }), 'until-proofs.zip');
    }
    setKept(true);
  }

  if (showWords && words) {
    const back = async (yes: boolean) => { await wordsAreOnPaper(yes); if (yes) setWords(''); setShowWords(false); };
    return <div className="desk plain"><PaperKey words={words} onWritten={() => back(true)} onSkip={() => back(false)} continueLabel={common.backDone} /></div>;
  }

  if (desk?.kind === 'old' && desk.bytes) return <StillTheSame proof={desk.proof} bytes={desk.bytes} name={desk.name} text={desk.text} onNext={() => again(false)} />;

  if (sheet && desk && desk.kind !== 'old') {
    const said = desk.kind === 'one' ? w.sealed(must) : w.sealedAll(count(desk.files.length));
    return (
      <div className={`desk sealed${proofs ? ' settled' : ''}`} aria-busy={!proofs}>
        <h1 className="sealed-title" role="status">{proofs && <>{said[0]}<br />{said[1]}</>}</h1>
        <Envelope ref={envelope} still={!!proofs} />
        <p className="writes" role="status">{!proofs && common.writing}</p>
        <div className="after" inert={!proofs}>
          <dl className="facts">
            <div><dt>{desk.kind === 'one' ? w.file : w.files}</dt><dd>{desk.kind === 'one' ? plainText(desk.file.name) : count(desk.files.length)}</dd></div>
            <div><dt>{w.by}</dt><dd><bdi>{post ? w.clerkOf(post.appointment.name || clerks.unnamed) : w.byKey}</bdi></dd></div>
            <div><dt>{w.anyone}</dt><dd>{w.without}</dd></div>
          </dl>
          <button type="button" className="main-button" onClick={keep}>{kept ? w.kept : desk.kind === 'one' ? w.keep : w.keepAll}</button>
          <button type="button" className="quiet" onClick={() => again()}>{w.next}</button>
          {words && (
            <section className="note-card">
              <h2>{common.back}</h2>
              <p>{common.backWhy}</p>
              <button type="button" className="btn" onClick={() => { setShowWords(true); window.scrollTo({ top: 0 }); }}>{common.backDo}</button>
            </section>
          )}
          {proofs && (
            <details className="more">
              <summary>{common.what}</summary>
              <dl className="kv">
                <dt>seal</dt><dd className="mono">{proofs[0].seal.id}</dd>
                <dt>root</dt><dd className="mono">{proofs[0].seal.root}</dd>
                <dt>signer</dt><dd className="mono">{proofs[0].signer.id}</dd>
                {proofs[0].chain.tx && <><dt>transaction</dt><dd className="mono">{proofs[0].chain.tx}</dd></>}
              </dl>
              <p>{common.how}</p>
            </details>
          )}
        </div>
      </div>
    );
  }

  if (desk?.kind === 'one') {
    const end = Number(desk.reading.signature?.signer?.cert?.notAfter ?? 0), ended = end > 0 && end < Date.now() / 1000 ? end : 0;
    const { reading: r, report } = desk, short = yearsShort(must, r.policy, thisYear), counts = r.verdict === 'short' || r.verdict === 'weak' || r.verdict === 'lasts';
    return (
      <div className="desk">
        <h1 className="letter-title">{w[r.verdict]}</h1>
        <Paper ref={paper}>
          <p className="paper-name">{plainText(desk.file.name)}</p>
          {r.signature && <p className="paper-facts">{w.signed(r.when ? formatDate(r.when, lang) : w.whenUnknown, r.who)}<br />{r.method}{r.verdict === 'changed' ? `, ${w.added}` : r.verdict === 'broken' ? '' : `, ${w.same}`}{r.others > 0 && <><br />{w.more(r.others)}</>}{ended && <><br />{w.ended(new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ended * 1000))}</>}</p>}
        </Paper>
        {counts && <>
          <p className="short-number" aria-live="polite">{short > 0 ? w.years(short) : w.noYears}</p>
          <YearLine from={thisYear} last={lastYear(r.policy, thisYear)} must={must} onMust={setMust} w={w} />
        </>}
        <SealButton onClick={press} label={r.signature && counts ? w.seal : w.sealPlain} />
        {post ? <p className="seal-under">{clerks.forOffice(post.appointment.name || clerks.unnamed)}</p>
          : <label className="for-life"><input type="checkbox" checked={forLife} onChange={(e) => wantForLife(e.target.checked)} />{w.forLife}</label>}
        {forLife && lifeWords !== null && <div className="sheet form-sheet life-words"><label>{clerks.lifeWords}<textarea value={lifeWords} onChange={(e) => setLifeWords(e.target.value)} rows={5} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label></div>}
        {note && <p className="seal-under told" role="alert">{note}</p>}
        {desk.file.name === w.sampleName && <p className="small-print">{w.sample}</p>}
        <Found report={report} reading={r} />
        <button type="button" className="quiet" onClick={() => again(false)}>{w.next}</button>
      </div>
    );
  }

  if (desk?.kind === 'many') {
    const total = documentYears(desk.readings.map((r) => r?.policy ?? null), must, thisYear);
    const worst = desk.files.map((f, i) => ({ f, r: desk.readings[i], y: yearsShort(must, desk.readings[i]?.policy ?? null, thisYear) })).sort((a, b) => b.y - a.y).slice(0, 10);
    return (
      <div className="desk">
        <h1 className="letter-title">{total > 0 ? w.folderYears(count(total)) : w.folderFine}</h1>
        <YearLine from={thisYear} last={total > 0 ? 2030 : null} must={must} onMust={setMust} w={w} />
        <Paper ref={paper}>
          <p className="paper-facts">{w.worst}</p>
          <ul className="paper-list">{worst.map(({ f, r, y }, i) => <li key={i}><span>{plainText(f.name)}</span><span>{r?.signature ? `${r.method}, ${w.yearsIn(y)}` : w.notSigned}</span></li>)}</ul>
        </Paper>
        <SealButton onClick={press} label={w.sealAll(count(desk.files.length))} />
        {note && <p className="seal-under told" role="alert">{note}</p>}
        <button type="button" className="quiet" onClick={() => again()}>{w.next}</button>
      </div>
    );
  }

  return (
    <div className="desk">
      <h1 className="letter-title">{desk?.kind === 'old' ? w.needPaper : folder ? w.folderTitle : w.ask}</h1>
      <Taker key={String(folder)} folder={folder} busy={busy} onFiles={take} title={busy || (desk?.kind === 'old' ? w.needPaperHow(desk.name) : folder ? w.folderDrop : w.drop)} how={folder ? '' : desk?.kind === 'old' ? w.dropHow : w.or} any={desk?.kind === 'old'} />
      <p className={`seal-under${note ? ' told' : ''}`} role={note ? 'alert' : undefined}>{note || (folder ? w.folderUnder : w.under)}</p>
      <button type="button" className="quiet" onClick={() => (desk ? again(false) : again(!folder))}>{desk ? w.next : folder ? w.ask : w.folder}</button>
      {!desk && !folder && <button type="button" className="quiet" disabled={!!busy} onClick={() => void takeSample()}>{w.take}</button>}
      {!desk && <a className="quiet link" href={post ? '#/office/clerk' : '#/office/clerks'}>{post ? clerks.forOffice(post.appointment.name || clerks.unnamed) : clerks.clerks}</a>}
    </div>
  );
}

function Paper({ ref, children }: { ref: React.Ref<HTMLDivElement>; children: ReactNode }) {
  return <div className="sheet paper-sheet" ref={ref}>{children}</div>;
}

function SealButton({ onClick, label }: { onClick: () => void; label: string }) {
  return <button type="button" className="seal-button apart" onClick={onClick}><Wax size={104} /><span>{label}</span></button>;
}

/** A phone greys out every file whose ending it does not know, and .until is one of them. */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** The sheet itself takes the file. */
function Taker({ folder, busy, onFiles, title, how, any }: { any?: boolean; folder: boolean; busy: string; onFiles: (f: File[]) => void; title: string; how: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (folder) input.current?.setAttribute('webkitdirectory', ''); }, [folder]);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (!busy) onFiles([...e.dataTransfer.files]); };
  return (
    <label className={`sheet taker${over ? ' over' : ''}`} aria-busy={!!busy} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <input ref={input} type="file" className="sr-only" disabled={!!busy} multiple={!any} accept={folder || any || TOUCH ? undefined : 'application/pdf,.pdf,.until'} onChange={(e) => { onFiles([...(e.target.files ?? [])].filter((f) => !f.name.startsWith('.'))); e.target.value = ''; }} />
      <span className="taker-title">{title}</span>
      {how && !busy && <span className="taker-how">{how}</span>}
    </label>
  );
}

function Found({ report, reading }: { report: PdfScanReport; reading: Reading }) {
  const { t, lang } = useI18n();
  const w = OFFICE[lang];
  if (!reading.signature) return null;
  return (
    <details className="more">
      <summary>{w.found}</summary>
      {report.signatures.map((s) => (
        <dl key={s.index} className="kv">
          <dt>{t('pdf.signedBy')}</dt><dd><bdi>{plainText(s.signer?.cert?.subjectDisplay ?? s.name) || t('common.unknown')}</bdi></dd>
          <dt>{t('pdf.issuedBy')}</dt><dd><bdi>{plainText(s.signer?.cert?.issuerDisplay) || t('common.unknown')}</bdi></dd>
          <dt>{t('pdf.sigAlg')}</dt><dd>{[s.policy?.label, s.signer?.digestAlg].filter(Boolean).join(', ')}</dd>
          <dt>{t(`pdf.status.${s.status}` as Parameters<typeof t>[0])}</dt><dd>{s.coversWholeFile ? t('pdf.covers') : t('pdf.changed.bytes', { bytes: s.appendedBytes })}</dd>
        </dl>
      ))}
      <p>{w.source}</p>
      <ul className="sources">{reading.policy?.statements.map((st, i) => <li key={i}>“{st.text}” <a href={st.source.url} target="_blank" rel="noopener noreferrer">{st.source.title}, {st.source.date}</a></li>)}</ul>
      <p>{w.trust}</p>
    </details>
  );
}
