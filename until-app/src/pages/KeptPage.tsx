import { useEffect, useState } from 'react';
import { useI18n, formatDate } from '../i18n.tsx';
import { listLetters, deleteLetter, newId, saveLetter, type LetterRecord } from '../lib/store/repo.ts';
import { letterBytes, letterFileJson, letterFileName, parseLetterFile, verifyLetter, firstLineOf, type LetterFile } from '../lib/until/letter.ts';
import { StillTheSame } from '../components/office/StillTheSame.tsx';
import { ComeBack } from '../components/ComeBack.tsx';
import { downloadText } from '../lib/share/download.ts';
import { Wax } from '../components/letter/Wax.tsx';
import { WORDS } from '../components/letter/words.ts';

const SAY = {
  en: { none: 'No letter yet.', write: 'Write the first one', open: 'Open', close: 'Fold it again', check: 'Is it still the same?', good: 'Every letter of it. The seal holds.', bad: 'This is not the letter that was sealed.', file: 'Keep a copy', remove: 'Throw away', sure: 'Throw it away for good? A copy you kept outside still holds.', yes: 'Throw away', no: 'Keep', years: (n: number) => (n === 1 ? 'one year to go' : `${n} years to go`), noPaper: 'words not on paper yet', bring: 'Open a letter that was kept elsewhere', notOne: 'This is not a letter or a proof we can read.' },
  tr: { none: 'Henüz mektup yok.', write: 'İlkini yaz', open: 'Aç', close: 'Yeniden katla', check: 'Hâlâ aynı mı?', good: 'Harfi harfine. Mühür tutuyor.', bad: 'Mühürlenen mektup bu değil.', file: 'Bir kopya sakla', remove: 'At', sure: 'Tamamen atılsın mı? Dışarıda sakladığın kopya geçerli kalır.', yes: 'At', no: 'Kalsın', years: (n: number) => `${n} yıl kaldı`, noPaper: 'kelimeler henüz kâğıtta değil', bring: 'Başka yerde saklanan bir mektubu aç', notOne: 'Bu, okuyabildiğimiz bir mektup ya da kanıt değil.' },
} as const;

export function KeptPage() {
  const { t, lang } = useI18n();
  const w = WORDS[lang], say = SAY[lang];
  const [letters, setLetters] = useState<LetterRecord[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [holds, setHolds] = useState<Record<string, boolean>>({});

  const [brought, setBrought] = useState<LetterFile & { bytes: Uint8Array | null } | null>(null);
  const [note, setNote] = useState('');

  async function bring(f: File | undefined) {
    if (!f) return;
    setNote('');
    try {
      if (f.size > 2_000_000) throw new Error('too large for a letter');
      const file = parseLetterFile(await f.text());
      setBrought({ ...file, bytes: file.letter && letterBytes(file.letter) });
      window.scrollTo({ top: 0 });
    } catch (e) { console.warn('file', e); setNote(say.notOne); }
  }
  /** Back on this device: the letter lies in the pile again. */
  async function cameBack({ proof, letter }: LetterFile) {
    if (letter && !(await listLetters()).some((l) => l.proof.seal.id === proof.seal.id && l.proof.signer.id === proof.signer.id)) {
      await saveLetter({ v: 1, id: newId(), createdAt: letter.writtenAt, to: letter.to, text: letter.text, salt: letter.salt, proof, paperBackedUp: true, onWall: false });
    }
    await refresh();
  }

  const refresh = () => listLetters().then(setLetters, (e) => { console.error('letters', e); setLetters([]); });
  useEffect(() => { void refresh(); }, []);
  const toggle = (id: string) => { setOpen(open === id ? null : id); setAsking(false); };
  async function remove(id: string) { await deleteLetter(id); setOpen(null); setAsking(false); await refresh(); }

  if (brought) {
    const { proof, letter, bytes } = brought, leave = () => { setBrought(null); window.scrollTo({ top: 0 }); };
    const back = <ComeBack proof={proof} lang={lang} open={!letter} onBack={() => cameBack(brought)} onLeave={letter ? undefined : leave} />;
    return letter && bytes ? <StillTheSame proof={proof} bytes={bytes} name={proof.document.name} text={letter.text} onNext={leave}>{back}</StillTheSame> : <div className="desk">{back}</div>;
  }

  const left = Math.max(0, 2050 - new Date().getFullYear());
  return (
    <div className="desk">
      <h1 className="letter-title">{w.letters}</h1>
      {letters && letters.length > 0 && <p className="words-lead">{say.years(left)}</p>}
      {letters?.length === 0 && (
        <div className="nothing">
          <p>{say.none}</p>
          <a className="main-button" href="#/">{say.write}</a>
        </div>
      )}
      <ul className="pile">
        {letters?.map((rec) => {
          const is = open === rec.id;
          return (
            <li key={rec.id} className={is ? 'open' : ''}>
              <button type="button" className="slip" aria-expanded={is} onClick={() => toggle(rec.id)}>
                <span className="slip-line">{firstLineOf(rec.text)}</span>
                <span className="slip-meta">{w.to[rec.to]} · {formatDate(rec.createdAt, lang)}{rec.paperBackedUp ? '' : ` · ${say.noPaper}`}</span>
                <Wax size={46} />
              </button>
              {is && (
                <div className="sheet read">
                  <p className="sheet-date">{formatDate(rec.createdAt, lang)}</p>
                  <div className="sheet-text">{rec.text}</div>
                  <div className="read-tools">
                    <button type="button" onClick={() => setHolds({ ...holds, [rec.id]: verifyLetter(rec).ok })}>{say.check}</button>
                    <button type="button" onClick={() => downloadText(letterFileJson(rec), letterFileName(rec))}>{say.file}</button>
                    <button type="button" onClick={() => setAsking(true)}>{say.remove}</button>
                  </div>
                  {rec.id in holds && <p className="answer" role="status">{holds[rec.id] ? say.good : say.bad}</p>}
                  {asking && (
                    <div className="answer" role="alertdialog" aria-label={say.sure}>
                      <p>{say.sure}</p>
                      <div className="read-tools"><button type="button" onClick={() => remove(rec.id)}>{say.yes}</button><button type="button" onClick={() => setAsking(false)}>{say.no}</button></div>
                    </div>
                  )}
                  <span className="sr-only">{t('common.sealId')} {rec.proof.seal.id}</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <label className="quiet file-way">
        {say.bring}
        <input type="file" className="sr-only" onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {note && <p className="seal-under told" role="alert">{note}</p>}
    </div>
  );
}
