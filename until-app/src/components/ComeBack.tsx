// The way back: a kept file says who one was, the 24 words prove it.
import { useEffect, useState } from 'react';
import { comeBack, myKeys } from '../lib/keys.ts';
import type { Proof } from '../lib/until/proof.ts';
import type { Lang } from '../text.ts';

const SAY = {
  en: { mine: 'It is mine. I have the 24 words.', title: 'Come back with your 24 words.', why: 'This device signs for you from now on. The key of the old one stops. What was sealed stays sealed.', words: 'The 24 words', go: 'It is me', other: 'These are not the words that belong to this file.', failed: 'That did not work. Nothing changed, try again.', back: 'You are back.', not: 'Not now' },
  tr: { mine: 'Bu benim. 24 kelime bende.', title: '24 kelimenle geri dön.', why: 'Artık senin adına bu cihaz imzalar. Eskisinin anahtarı durur. Mühürlenenler mühürlü kalır.', words: '24 kelime', go: 'Bu benim', other: 'Bu kelimeler bu dosyanın değil.', failed: 'Olmadı. Hiçbir şey değişmedi, yeniden dene.', back: 'Geri döndün.', not: 'Şimdi değil' },
} as const;

/** Shown under a file that another device sealed. `open`: ask for the words at once. */
export function ComeBack({ proof, lang, open, onBack, onLeave }: { proof: Proof; lang: Lang; open?: boolean; onBack: () => Promise<void>; onLeave?: () => void }) {
  const w = SAY[lang];
  const [view, setView] = useState<'none' | 'offer' | 'ask' | 'back'>(open ? 'ask' : 'none');
  const [words, setWords] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const byClerk = proof.signer.because?.some((b) => b.is === 'appointed') ?? false;

  useEffect(() => { // whoever still has the key needs no way back
    if (open || byClerk) return;
    myKeys().then((k) => { if (k.signer.signerId.toLowerCase() !== proof.signer.id.toLowerCase()) setView('offer'); }, (e) => console.warn('keys', e));
  }, [proof, open, byClerk]);

  async function go() {
    setBusy(true); setNote('');
    try {
      if ((await comeBack(proof, words)) === 'back') { setWords(''); await onBack(); setView('back'); } else setNote(w.other);
    } catch (e) { console.error('come back', e); setNote(w.failed); } finally { setBusy(false); }
  }

  if (view === 'none') return null;
  if (view === 'offer') return <button type="button" className="quiet" onClick={() => setView('ask')}>{w.mine}</button>;
  if (view === 'back') return <p className="verdict" role="status">{w.back}</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h2 className="part">{w.title}</h2>
      <p className="words-lead">{w.why}</p>
      <div className="sheet form-sheet"><label>{w.words}<textarea value={words} onChange={(e) => setWords(e.target.value)} rows={5} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label></div>
      <button type="submit" className="main-button" disabled={busy || words.trim().split(/\s+/).length !== 24}>{w.go}</button>
      {note && <p className="seal-under told" role="alert">{note}</p>}
      <button type="button" className="quiet" onClick={() => (onLeave ? onLeave() : setView('offer'))}>{w.not}</button>
    </form>
  );
}
