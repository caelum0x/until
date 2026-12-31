import { useState } from 'react';
import { changeKey } from '../../lib/keys.ts';
import type { ClerkWords } from './words.ts';

export function NewKey({ w, onDone }: { w: ClerkWords; onDone: () => void }) {
  const [words, setWords] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  async function change() {
    setBusy(true);
    setNote('');
    try {
      if ((await changeKey(words)) === 'changed') { setWords(''); setChanged(true); }
      else setNote(w.otherWords);
    } catch (e) {
      console.error('change key', e);
      setNote(w.failed);
    } finally { setBusy(false); }
  }

  if (changed) return (
    <>
      <h1 className="letter-title" role="status">{w.changed}</h1>
      <p className="words-lead">{w.changedWhy}</p>
      <button type="button" className="main-button" onClick={onDone}>{w.finish}</button>
    </>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); void change(); }}>
      <h1 className="letter-title">{w.newKey}</h1>
      <p className="words-lead">{w.newKeyWhy}</p>
      <div className="sheet form-sheet">
        <label>{w.words}<textarea value={words} onChange={(e) => setWords(e.target.value)} rows={5} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
      </div>
      <button type="submit" className="main-button" disabled={busy || words.trim().split(/\s+/).length !== 24}>{w.change}</button>
      {note && <p className="seal-under told" role="alert">{note}</p>}
      <button type="button" className="quiet" onClick={onDone}>{w.back}</button>
    </form>
  );
}
