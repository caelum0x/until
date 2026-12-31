// The office's side: who may seal for it.
import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n.tsx';
import { getChain } from '../lib/client.ts';
import { myKeys, nameOffice } from '../lib/keys.ts';
import { loadClerks } from '../lib/office-store.ts';
import { dismissClerk } from '../lib/until/chain-ops.ts';
import { keyHash } from '../lib/until/authority.ts';
import { AddClerk } from '../components/clerks/AddClerk.tsx';
import { ClerkList, type ClerkRow } from '../components/clerks/ClerkList.tsx';
import { NewKey } from '../components/clerks/NewKey.tsx';
import { CLERKS } from '../components/clerks/words.ts';

export function ClerksPage() {
  const { lang } = useI18n();
  const w = CLERKS[lang];
  const [view, setView] = useState<'list' | 'add' | 'key'>('list');
  const [signerId, setSignerId] = useState('');
  const [name, setName] = useState('');
  const [rows, setRows] = useState<ClerkRow[] | null>(null);
  const [note, setNote] = useState('');

  const read = useCallback(async () => {
    const { signer, stored } = await myKeys(), entries = await loadClerks();
    setSignerId(signer.signerId);
    setName((typed) => typed || stored.name); // somebody may already be typing
    const chain = await getChain(), office = await chain.signer(signer.signerId);
    setRows(await Promise.all(entries.map(async (c) => ({ ...c, state: await chain.clerk(signer.signerId, keyHash(c.pk)), epoch: office?.epoch ?? null }))));
  }, []);

  useEffect(() => { if (view === 'list') read().catch((e) => { console.error('clerks', e); setNote(w.failed); }); }, [view, read, w]);

  async function takeBack(c: ClerkRow) {
    setNote('');
    try {
      await dismissClerk(await getChain(), (await myKeys()).signer, c.pk);
      await read();
    } catch (e) {
      console.error('take back', e);
      setNote(w.failed);
    }
  }

  const done = () => { setView('list'); window.scrollTo({ top: 0 }); };
  const open = (v: 'add' | 'key') => { setNote(''); setView(v); window.scrollTo({ top: 0 }); };

  if (view === 'add') return <div className="desk"><AddClerk w={w} signerId={signerId} onDone={done} /></div>;
  if (view === 'key') return <div className="desk"><NewKey w={w} onDone={done} /></div>;
  return (
    <div className="desk">
      <h1 className="letter-title">{w.title}</h1>
      <input className="office-name" value={name} placeholder={w.officeName} aria-label={w.officeName} maxLength={80}
        onChange={(e) => setName(e.target.value)} onBlur={() => void nameOffice(name)} />
      {rows && (rows.length ? <ClerkList rows={rows} lang={lang} onTakeBack={(c) => void takeBack(c)} /> : <p className="words-lead">{w.none}</p>)}
      {note && <p className="seal-under told" role="alert">{note}</p>}
      <button type="button" className="main-button" disabled={!signerId} onClick={() => { void nameOffice(name); open('add'); }}>{w.add}</button>
      <button type="button" className="quiet" disabled={!signerId} onClick={() => open('key')}>{w.change}</button>
      <a className="quiet link" href="#/office/clerk">{w.beClerk}</a>
      <a className="quiet link" href="#/office">{w.back}</a>
    </div>
  );
}
