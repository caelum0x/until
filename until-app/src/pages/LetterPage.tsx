import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n.tsx';
import { useChain } from '../chain-context.tsx';
import { getChain } from '../lib/client.ts';
import { LetterDone } from '../components/LetterDone.tsx';
import { Wax } from '../components/letter/Wax.tsx';
import { WORDS } from '../components/letter/words.ts';
import { fold, type Sheet } from '../components/letter/fold.ts';
import { sealLetter } from '../lib/until/letter.ts';
import { newId, saveLetter, type LetterRecord, type Recipient } from '../lib/store/repo.ts';
import { myKeys, wordsAreOnPaper, wordsToWrite } from '../lib/keys.ts';

const DRAFT = 'until.draft';
const TO: Recipient[] = ['child', 'myself', 'everyone'];

/** The browser inside TikTok, Instagram or Facebook forgets everything when it closes. */
const INSIDE = /Instagram|musical_ly|BytedanceWebview|TikTok|FBAN|FBAV/i.test(navigator.userAgent);

const now = () => Math.floor(Date.now() / 1000);
const readDraft = () => { try { return sessionStorage.getItem(DRAFT) ?? ''; } catch { return ''; } };
const keepDraft = (text: string) => { try { if (text) sessionStorage.setItem(DRAFT, text); else sessionStorage.removeItem(DRAFT); } catch { /* private mode */ } };

export function LetterPage() {
  const { lang } = useI18n();
  const w = WORDS[lang];
  const { mode } = useChain();
  const [text, setText] = useState(readDraft);
  const [to, setTo] = useState<Recipient>('child');
  const [note, setNote] = useState('');
  const [rec, setRec] = useState<LetterRecord | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [settled, setSettled] = useState(false);
  const [words, setWords] = useState('');
  const paper = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const envelope = useRef<HTMLDivElement>(null);
  const signing = useRef<Promise<LetterRecord> | null>(null);

  const today = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

  useEffect(() => { keepDraft(text); }, [text]);
  useLayoutEffect(() => { // the sheet grows with the letter
    const a = area.current;
    if (!a) return;
    a.style.height = 'auto';
    a.style.height = `${a.scrollHeight}px`;
  }, [text, sheet]);

  async function sign(): Promise<LetterRecord> {
    const keys = await myKeys(), { signer, stored } = keys;
    const { proof, salt } = await sealLetter({ chain: await getChain(), signer, text, to, paperBackedUp: stored.paperBackedUp !== false });
    const record: LetterRecord = {
      v: 1, id: newId(), createdAt: proof.chain.time || now(), to, text: text.replace(/\r\n/g, '\n'), salt, proof,
      paperBackedUp: stored.paperBackedUp !== false, onWall: false,
    };
    setWords(wordsToWrite(keys));
    await saveLetter(record).then(() => setSaveFailed(false), () => setSaveFailed(true));
    return record;
  }

  function press() {
    if (sheet) return;
    if (!text.trim()) { setNote(w.first); area.current?.focus(); return; }
    setNote('');
    area.current?.blur();
    const node = paper.current!;
    signing.current = new Promise((r) => setTimeout(r, 90)).then(sign); // first the paper moves, then the phone computes
    signing.current.catch(() => { /* told below */ });
    setSheet({ rect: node.getBoundingClientRect(), node: frozen(node, text) });
  }

  useLayoutEffect(() => {
    if (!sheet || !envelope.current || !signing.current) return;
    window.scrollTo({ top: 0 });
    let alive = true;
    const signed = signing.current;
    fold(sheet, envelope.current, signed).then(async () => {
      const record = await signed;
      if (!alive) return;
      setRec(record);
      setSettled(true);
      keepDraft('');
    }).catch((e) => {
      if (!alive) return;
      console.error('sealing', e);
      setSheet(null);
      setNote(w.failed);
    });
    return () => { alive = false; };
  }, [sheet]);

  async function onPaper(written: boolean) {
    await wordsAreOnPaper(written);
    if (rec && written) {
      const next = { ...rec, paperBackedUp: true };
      setRec(next);
      await saveLetter(next).catch(() => setSaveFailed(true));
    }
    if (written) setWords('');
  }

  function again() {
    setText(''); setRec(null); setSheet(null); setSettled(false); setNote('');
    window.scrollTo({ top: 0 });
  }

  if (sheet) {
    return <LetterDone ref={envelope} rec={rec} settled={settled} saveFailed={saveFailed} chainMode={mode} words={words} onPaper={onPaper} onAgain={again} />;
  }

  return (
    <div className="desk">
      <h1 className="letter-title">{w.title}</h1>
      {INSIDE && <p className="told inside" role="note">{w.outside}</p>}
      <div className="to-row" role="radiogroup" aria-label={w.toLabel}>
        {TO.map((r) => <button key={r} type="button" role="radio" aria-checked={to === r} onClick={() => setTo(r)}>{w.to[r]}</button>)}
      </div>
      <div className="sheet" ref={paper} onClick={() => area.current?.focus()}>
        <p className="sheet-date">{today}</p>
        <textarea
          ref={area} className="sheet-text" aria-label={w.letter} placeholder={w.empty} value={text} rows={3} maxLength={20000} spellCheck={false}
          onChange={(e) => { setText(e.target.value); setNote(''); void myKeys().catch(() => { /* asked again when sealing */ }); }}
        />
      </div>
      <button type="button" className="seal-button" onClick={press} aria-describedby="seal-under">
        <Wax size={116} />
        <span>{w.seal}</span>
      </button>
      <p id="seal-under" className={`seal-under${note ? ' told' : ''}`} role={note ? 'alert' : undefined}>{note || w.under}</p>
    </div>
  );
}

/** The sheet as a picture of itself: the same paper with the text standing on it instead of the field. */
function frozen(node: HTMLElement, text: string): HTMLElement {
  const copy = node.cloneNode(true) as HTMLElement;
  const area = copy.querySelector('textarea');
  if (area) {
    const p = document.createElement('div');
    p.className = 'sheet-text';
    p.textContent = text;
    area.replaceWith(p);
  }
  return copy;
}
